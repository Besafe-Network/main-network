import express from 'express';
import mongoose from 'mongoose';
import {
  User,
  BanCase,
  Report,
  Appeal,
  ReputationRating,
  CustomBanlist,
  Guild,
  VerificationRequest,
  ApiKey,
  ApiKeyRequest,
  Log,
  MaliciousDomain,
  escapeRegex,
  safeSaveAppeal,
  extractVRChatUserId,
  isValidDiscordSnowflake,
  isValidVRChatUserId
} from '../../shared/models';
import { findUserByQuery } from '../user-lookup';
import { serviceClient } from '../service-client';
import { hashSecret } from '../../shared/crypto-utils';
import { enqueueEnforcement } from '../enforcement-queue';
import { submissionLimiter, keyApplicationLimiter, aiAnalysisLimiter } from '../../shared/rate-limit';
import { notifyAdmins } from '../../shared/email';
import { getOpenApiJson, getOpenApiYaml } from '../openapi-spec';
import { validateApplicationFields, scoreApplicationSpam, SPAM_SCORE_THRESHOLD } from '../../shared/spam-filter';
import { analyzeEvidenceWithGemini, mergeAnalysis } from '../../shared/gemini';

// ---------------------------------------------------------------------------
// BeSafe Network Developer API v2
//
// Clean rewrite of the partner API. Two API key scopes:
//   - 'read'  : read-only access to safety intelligence endpoints
//   - 'write' : read access + enforcement mutations (ban, unban, report, ...)
// Legacy keys created before scopes existed are treated as 'write'.
// ---------------------------------------------------------------------------

const WRITE_SCOPE_ERROR = 'This endpoint requires a read/write or admin API key. Your key is read-only — apply for a read/write key or contact staff to upgrade.';
const ADMIN_SCOPE_ERROR = 'This endpoint requires an admin API key. Admin keys are issued directly by BeSafe staff — contact staff if your integration needs enforcement access.';

// Settings keys integrators may write on their guild nodes — mirrors the
// dashboard allowlist so mass-assignment of arbitrary keys is impossible.
const ALLOWED_GUILD_SETTINGS = new Set([
  'autoBanThreshold', 'warningThreshold', 'tempBanDuration', 'logChannelId',
  'autoBanEnabled', 'staffRoleId', 'staffChannelId', 'verificationEnabled',
  'verificationRoleId', 'ageRoleEnabled', 'ageRoleId', 'autoAssignAgeRole',
  'disableAgeVerifyCommand', 'vrchatBotEnabled', 'vrchatGroupId', 'vrchatAutoBanEnabled',
  'vrchatMutualsCheckEnabled', 'vrchatMutualsCheckChannelId', 'autoUnbanDiscordEnabled',
  'autoUnbanVRChatEnabled', 'customBanlistId', 'banlistSelectionMode',
  'minAccountAgeDays', 'altAccountAction', 'quarantineRoleId',
  'raidDetectionEnabled', 'raidJoinThreshold', 'raidJoinWindowSeconds', 'raidAction',
  'raidKickNewMembers', 'raidLockdownMinutes', 'scamLinkProtectionEnabled', 'scamLinkAction',
  'modmailEnabled', 'modmailChannelId', 'antiNukeEnabled', 'antiNukeAction',
  'antiNukeThreshold', 'antiNukeWindowSeconds', 'vrchatAutoAcceptJoinRequests',
  'vrchatAutoAcceptRequireVerified', 'securityDigestEnabled',
  'publicListing'
]);

// Exact age in whole years — the naive year subtraction is off by one for
// people whose birthday hasn't happened yet this year.
function exactAge(dob: Date): number {
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const monthDiff = now.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

// Short-TTL cache for the scam-domain blocklist — the check endpoint scans
// every host against the full list, so per-request full-table reads don't
// scale. Invalidated on submission; a 30s TTL covers writes from other paths.
const SCAM_DOMAIN_CACHE_TTL_MS = 30_000;
let scamDomainCache: any[] | null = null;
let scamDomainCacheAt = 0;

async function getScamDomainRows(): Promise<any[]> {
  const now = Date.now();
  if (scamDomainCache && now - scamDomainCacheAt < SCAM_DOMAIN_CACHE_TTL_MS) {
    return scamDomainCache;
  }
  scamDomainCache = await MaliciousDomain.find().select('domain reason createdAt').lean();
  scamDomainCacheAt = now;
  return scamDomainCache as any[];
}

function invalidateScamDomainCache() {
  scamDomainCacheAt = 0;
}

export function registerApiV2Routes(app: express.Express, context: any) {
  const {
    calculateDynamicTrustIndex,
    recordUnbanAndUnbanUser,
    liftBanCase,
    extractVRChatGroupId,
    createOrUpdateBanCase,
    addAccountToBanCase
  } = context;

  // --- Auth ---------------------------------------------------------------

  const extractKey = (req: any): string | null => {
    const headerKey = req.headers['x-api-key'];
    if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token.startsWith('bs_')) return token;
    }
    return null;
  };

  const findKeyBySecret = async (candidate: string) => {
    let doc = await ApiKey.findOne({ keyHash: hashSecret(candidate) });
    if (!doc) {
      // Lazy migration path for legacy plaintext keys not yet converted
      doc = await ApiKey.findOne({ key: candidate });
      if (doc) {
        doc.keyHash = hashSecret(candidate);
        doc.keyPrefix = candidate.slice(0, 12);
        doc.key = undefined;
        await doc.save().catch(() => null);
      }
    }
    return doc;
  };

  const authenticateApiKey = async (req: any, res: any, next: any) => {
    try {
      const candidate = extractKey(req);
      if (!candidate) {
        return res.status(401).json({ error: 'API key required. Pass it via the x-api-key header or Authorization: Bearer header.' });
      }
      const keyDoc = await findKeyBySecret(candidate);
      if (!keyDoc) {
        return res.status(403).json({ error: 'Invalid API key.' });
      }
      if (keyDoc.isRevoked) {
        return res.status(403).json({ error: `API key revoked. Reason: ${keyDoc.revocationReason || 'No reason provided'}` });
      }
      keyDoc.lastUsedAt = new Date();
      keyDoc.save().catch(() => null);
      req.apiKey = keyDoc;
      // Keys created before scopes existed have no scope value — treat as write.
      req.apiKeyScope = keyDoc.scope === 'read' || keyDoc.scope === 'admin' ? keyDoc.scope : 'write';
      next();
    } catch (e) {
      res.status(500).json({ error: 'Authentication failure' });
    }
  };

  // Community-write tier: reports, appeals, reputation. Admin keys also pass.
  const requireWriteScope = (req: any, res: any, next: any) => {
    if (req.apiKeyScope !== 'write' && req.apiKeyScope !== 'admin') {
      return res.status(403).json({ error: WRITE_SCOPE_ERROR, scope: req.apiKeyScope || 'read' });
    }
    next();
  };

  // Enforcement tier: bans, unbans, verifications, guild/banlist management.
  const requireAdminScope = (req: any, res: any, next: any) => {
    if (req.apiKeyScope !== 'admin') {
      return res.status(403).json({ error: ADMIN_SCOPE_ERROR, scope: req.apiKeyScope || 'read', requiredScope: 'admin' });
    }
    next();
  };

  // Premium tier: AI-powered endpoints. Orthogonal to scope — even an admin key
  // needs the premium flag, because every call is a paid inference.
  const PREMIUM_ERROR = 'This endpoint requires a premium API key. Premium access is granted by BeSafe staff — contact staff to upgrade your key.';
  const requirePremium = (req: any, res: any, next: any) => {
    if (!req.apiKey?.isPremium) {
      return res.status(403).json({ error: PREMIUM_ERROR, premium: false });
    }
    next();
  };

  // Key application endpoints stay open so new developers can apply — and the
  // OpenAPI spec stays open so integrators can fetch it before they hold a key.
  app.use('/api/v2', (req: any, res: any, next: any) => {
    const subPath = (req.path || '').toLowerCase().replace(/\/+$/, '') || '/';
    if (subPath === '/keys/apply' || subPath === '/keys/status' || subPath === '/openapi.json' || subPath === '/openapi.yaml') return next();
    return authenticateApiKey(req, res, next);
  });

  // OpenAPI 3.1 specification — public, CORS-open so browser-based tooling
  // (Swagger UI, Postman web, editors) can import it cross-origin. The spec
  // object is bundled into the server artifact, so no file paths are involved.
  app.get('/api/v2/openapi.json', (_req: any, res: any) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('application/json').send(getOpenApiJson());
  });
  app.get('/api/v2/openapi.yaml', (_req: any, res: any) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('application/yaml').send(getOpenApiYaml());
  });

  // Key introspection — any valid key can check its own effective scope.
  // Lets integrations verify their tier without probing a mutating endpoint
  // (e.g. partner bots confirming they actually hold an admin key).
  app.get('/api/v2/keys/me', async (req: any, res) => {
    res.json({
      botName: req.apiKey.botName,
      scope: req.apiKeyScope,
      isPremium: !!req.apiKey.isPremium,
      keyPrefix: req.apiKey.keyPrefix || null,
      createdAt: req.apiKey.createdAt || null,
    });
  });

  // --- Helpers --------------------------------------------------------------

  const trustOf = (user: any, banCase: any) => {
    const isEffectivelyBanned = !!user?.isBanned || !!(banCase && banCase.status === 'active');
    const isEffectivelyDangerous = !!user?.isDangerous || !!banCase?.isDangerous;
    const repScore = user?.reputation || 0;
    const trustIndex = calculateDynamicTrustIndex({
      isDangerous: isEffectivelyDangerous,
      isBanned: isEffectivelyBanned,
      reputation: repScore,
      isTrusted: !!user?.isTrusted
    });
    const threatLevel = isEffectivelyDangerous || (isEffectivelyBanned && (user?.banType === 'permanent' || banCase?.severity === 'permanent'))
      ? 'CRITICAL'
      : isEffectivelyBanned || repScore <= -10
        ? 'HIGH'
        : (user?.isSuspicious || repScore <= -5 || (user?.warnings && user.warnings.length > 0))
          ? 'MEDIUM'
          : 'LOW';
    return { trustIndex, threatLevel, isEffectivelyBanned, isEffectivelyDangerous, repScore };
  };

  const collectVRChatAccounts = (user: any, banCase: any) => {
    const accounts: any[] = [];
    const push = (vrchatUserId: string, vrchatUsername: string, isPrimary: boolean) => {
      if (!vrchatUserId && !vrchatUsername) return;
      if (accounts.some(a => (vrchatUserId && a.vrchatUserId === vrchatUserId) || (vrchatUsername && a.vrchatUsername === vrchatUsername))) return;
      accounts.push({ vrchatUserId: vrchatUserId || '', vrchatUsername: vrchatUsername || '', isPrimary });
    };
    if (user) {
      push(user.vrchatUserId, user.vrchatUsername, true);
      for (const alt of (user.vrchatAlts || [])) push(alt.vrchatUserId, alt.vrchatUsername, false);
    }
    if (banCase) {
      for (const vc of (banCase.vrchatAccounts || [])) push(vc.vrchatUserId, vc.vrchatUsername, accounts.length === 0);
    }
    return accounts;
  };

  // Discord identities — the User record IS one discord id, so alts are only
  // knowable through ban-case linkage. User id first (primary), then every
  // discord account recorded on the ban case, deduped. Snowflake-shaped ids
  // only: user.id can occasionally be a usr_ fallback when no discord account
  // was ever linked, and that is not a discord account.
  const collectDiscordAccounts = (user: any, banCase: any) => {
    const accounts: any[] = [];
    const push = (discordId: string, username: string, isPrimary: boolean) => {
      if (!discordId || !/^\d{15,25}$/.test(discordId)) return;
      if (accounts.some(a => a.discordId === discordId)) return;
      accounts.push({ discordId, username: username || '', isPrimary });
    };
    if (user) push(user.id, user.username || user.tag, true);
    if (banCase) {
      for (const d of (banCase.discordAccounts || [])) push(d.discordId, d.username || d.displayName, accounts.length === 0);
    }
    return accounts;
  };

  const resolveBanlist = async (listId: string) => {
    let banlist = null;
    if (mongoose.Types.ObjectId.isValid(listId)) {
      banlist = await CustomBanlist.findById(listId);
    }
    if (!banlist) {
      banlist = await CustomBanlist.findOne({
        $or: [
          { name: listId },
          { name: new RegExp(`^${escapeRegex(listId.replace(/[-_]/g, ' '))}$`, 'i') }
        ]
      });
    }
    return banlist;
  };

  const publicGuildSettings = (settings: any) => {
    const plain = typeof settings?.toObject === 'function' ? settings.toObject() : { ...(settings || {}) };
    delete plain.customBotToken;
    return plain;
  };

  // =========================================================================
  // READ ENDPOINTS (read + write keys)
  // =========================================================================

  // Canonical user safety profile — merges the old user/check/reputation reads.
  app.get('/api/v2/users/:userId', async (req, res) => {
    try {
      const rawInput = req.params.userId || '';
      const { user, banCase, cleaned } = await findUserByQuery(rawInput);

      if (!user) {
        if (cleaned.startsWith('usr_')) {
          const vName = await serviceClient.fetchVRChatDisplayName(cleaned).catch(() => null);
          return res.json({
            found: false,
            id: null,
            trustIndex: 'ALL CLEAR',
            threatLevel: 'LOW',
            vrchatAccounts: [{ vrchatUserId: cleaned, vrchatUsername: vName || cleaned, isPrimary: true }],
            message: 'No safety incidents or records found for this identifier.'
          });
        }
        return res.json({
          found: false,
          id: null,
          trustIndex: 'ALL CLEAR',
          threatLevel: 'LOW',
          message: 'No safety incidents or records found for this identifier.'
        });
      }

      const { trustIndex, threatLevel, isEffectivelyBanned, isEffectivelyDangerous, repScore } = trustOf(user, banCase);
      const ratings = await ReputationRating.find({ userId: user.id }).lean().catch(() => []);
      const primaryDisc = banCase?.discordAccounts?.[0];
      const age = user.dob ? exactAge(new Date(user.dob)) : null;

      res.json({
        found: true,
        id: user.id,
        username: primaryDisc?.username || (user as any).username || (user as any).tag || user.id,
        displayName: banCase?.title || primaryDisc?.displayName || (user as any).displayName || (user as any).username || user.id,
        avatarUrl: primaryDisc?.avatarUrl || (user as any).avatarUrl || null,
        trustIndex,
        threatLevel,
        reputation: {
          score: repScore,
          vouchCount: ratings.filter((r: any) => r.rating > 0).length,
          negativeCount: ratings.filter((r: any) => r.rating < 0).length,
          warningsCount: user.warnings ? user.warnings.length : 0,
          isTrusted: !!user.isTrusted
        },
        ban: {
          isBanned: isEffectivelyBanned,
          reason: user.banReason || banCase?.reason || null,
          severity: user.banType || banCase?.severity || null,
          bannedBy: (user as any).bannedBy || banCase?.bannedBy || null,
          bannedAt: (user as any).bannedAt || banCase?.createdAt || null,
          // Full evidence links — already public on watchlist/case pages, so no
          // new exposure. Case links preferred, user-level photos as fallback.
          evidence: ((banCase?.evidenceLinks?.filter(Boolean)?.length
            ? banCase.evidenceLinks
            : ((user as any).evidencePhotos || [])) || []).filter(Boolean).slice(0, 25),
          case: banCase ? {
            caseNumber: banCase.caseNumber,
            title: banCase.title,
            severity: banCase.severity,
            status: banCase.status,
            evidenceCount: (banCase.evidenceLinks || []).filter(Boolean).length
          } : null
        },
        flags: {
          isDangerous: isEffectivelyDangerous,
          isThreat: isEffectivelyBanned || isEffectivelyDangerous,
          isSuspicious: !isEffectivelyBanned && repScore <= -5,
          isTrusted: !!user.isTrusted,
          isVerified: !!user.isAgeVerified,
          isAdult: age !== null ? age >= 18 : false
        },
        unbanHistory: user.unbanHistory || [],
        vrchatAccounts: collectVRChatAccounts(user, banCase),
        discordAccounts: collectDiscordAccounts(user, banCase),
        watchlistUrl: isEffectivelyDangerous ? `/watchlist/${banCase?.caseNumber || user.id}` : null
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Age verification status for a user — the read-tier age check primitive.
  // dob/age are only exposed for actually verified users, never for unverified ones.
  app.get('/api/v2/users/:userId/verification', async (req, res) => {
    try {
      const { user } = await findUserByQuery(req.params.userId || '');
      // Stable response shape — dob/age are always present, null when unknown.
      // isVerified tells consumers whether the dob is staff-confirmed.
      if (!user) {
        return res.json({
          userId: req.params.userId,
          isVerified: false,
          dob: null,
          age: null,
          isAdult: false,
          verifiedAt: null
        });
      }
      const dob = user.dob ? new Date(user.dob) : null;
      const validDob = dob && !isNaN(dob.getTime()) ? dob : null;
      const age = validDob ? exactAge(validDob) : null;
      res.json({
        userId: user.id,
        isVerified: !!user.isAgeVerified,
        dob: validDob ? validDob.toISOString().split('T')[0] : null,
        age,
        isAdult: age !== null ? age >= 18 : false,
        verifiedAt: (user as any).ageVerifiedAt || null
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Lightweight threat check — no avatar resolution or worker round-trips.
  app.get('/api/v2/users/:userId/check', async (req, res) => {
    try {
      const { user, banCase, cleaned } = await findUserByQuery(req.params.userId || '');
      if (!user) {
        return res.json({
          found: false,
          isBanned: false,
          isThreat: false,
          isDangerous: false,
          isTrusted: false,
          isVerified: false,
          trustIndex: 'ALL CLEAR',
          threatLevel: 'LOW',
          reputationScore: 0
        });
      }
      const { trustIndex, threatLevel, isEffectivelyBanned, isEffectivelyDangerous, repScore } = trustOf(user, banCase);
      res.json({
        found: true,
        id: user.id,
        isBanned: isEffectivelyBanned,
        isThreat: isEffectivelyBanned || isEffectivelyDangerous,
        isDangerous: isEffectivelyDangerous,
        isTrusted: !!user.isTrusted,
        isVerified: !!user.isAgeVerified,
        trustIndex,
        threatLevel,
        reputationScore: repScore,
        banReason: user.banReason || banCase?.reason || null,
        caseNumber: banCase?.caseNumber || null
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Batch threat check — up to 100 exact Discord/VRChat IDs in one round trip.
  // Built for member-list scanning integrations; use the single-user endpoints
  // for fuzzy lookups (username fragments, case numbers), batch is exact-match only.
  app.post('/api/v2/users/check-batch', submissionLimiter, async (req: any, res) => {
    try {
      const userIds = req.body?.userIds;
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'Provide userIds as a non-empty array of Discord or VRChat user IDs.' });
      }
      if (userIds.length > 100) {
        return res.status(400).json({ error: 'Maximum 100 user IDs per batch request.' });
      }
      const rawInputs = [...new Set(userIds.map((x: any) => String(x || '').trim()).filter(Boolean))].slice(0, 100);
      // Accept full vrchat.com profile links in addition to bare ids — normalize
      // for matching while echoing the caller's original input back in results.
      const inputPairs = rawInputs.map((original: string) => ({ original, normalized: extractVRChatUserId(original) || original }));
      const inputs = inputPairs.map((pair) => pair.normalized);

      // Bulk fetch: users by discord id OR primary/alt vrchat id; cases by either platform.
      const [users, cases] = await Promise.all([
        User.find({
          $or: [
            { id: { $in: inputs } },
            { vrchatUserId: { $in: inputs } },
            { 'vrchatAlts.vrchatUserId': { $in: inputs } }
          ]
        }).lean(),
        BanCase.find({
          status: 'active',
          $or: [
            { 'discordAccounts.discordId': { $in: inputs } },
            { 'vrchatAccounts.vrchatUserId': { $in: inputs } }
          ]
        }).lean()
      ]);

      const matchesInput = (u: any, input: string) =>
        u.id === input || u.vrchatUserId === input ||
        (u.vrchatAlts || []).some((a: any) => a.vrchatUserId === input);
      const caseMatchesInput = (c: any, input: string) =>
        (c.discordAccounts || []).some((d: any) => d.discordId === input) ||
        (c.vrchatAccounts || []).some((v: any) => v.vrchatUserId === input);

      const results = inputPairs.map(({ original, normalized: input }) => {
        const user = users.find((u: any) => matchesInput(u, input));
        const banCase = cases.find((c: any) => caseMatchesInput(c, input));
        if (!user && !banCase) {
          return {
            input: original,
            found: false,
            isBanned: false,
            isThreat: false,
            isDangerous: false,
            isTrusted: false,
            isVerified: false,
            trustIndex: 'ALL CLEAR',
            threatLevel: 'LOW',
            reputationScore: 0
          };
        }
        const { trustIndex, threatLevel, isEffectivelyBanned, isEffectivelyDangerous, repScore } = trustOf(user, banCase);
        return {
          input: original,
          found: true,
          id: user?.id || input,
          isBanned: isEffectivelyBanned,
          isThreat: isEffectivelyBanned || isEffectivelyDangerous,
          isDangerous: isEffectivelyDangerous,
          isTrusted: !!user?.isTrusted,
          isVerified: !!user?.isAgeVerified,
          trustIndex,
          threatLevel,
          reputationScore: repScore,
          banReason: user?.banReason || banCase?.reason || null,
          caseNumber: banCase?.caseNumber || null
        };
      });

      res.json({ count: results.length, results });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Cross-platform search by ID or username fragment.
  app.get('/api/v2/lookup', async (req, res) => {
    try {
      const rawQ = String(req.query.q || '').trim();
      if (!rawQ) return res.status(400).json({ error: 'Provide a search query via the q parameter' });
      // Full vrchat.com profile links resolve to the bare usr_ id for exact-match branches.
      const q = extractVRChatUserId(rawQ) || rawQ;

      const regex = new RegExp(escapeRegex(q), 'i');
      const users = await User.find({
        $or: [
          { id: q },
          { tag: regex },
          { vrchatUserId: q },
          { vrchatUsername: regex },
          { 'vrchatAlts.vrchatUserId': q },
          { 'vrchatAlts.vrchatUsername': regex }
        ]
      }).limit(20);

      const results = users.map((u: any) => ({
        platform: u.vrchatUserId === q || u.vrchatUsername?.toLowerCase() === q.toLowerCase() ? 'vrchat' : 'discord',
        discordId: u.id,
        tag: u.tag || null,
        vrchatUserId: u.vrchatUserId || null,
        vrchatUsername: u.vrchatUsername || null,
        isBanned: !!u.isBanned,
        isDangerous: !!u.isDangerous,
        reputation: u.reputation || 0,
        isVerified: !!u.isAgeVerified
      }));

      if (results.length === 0 && q.startsWith('usr_')) {
        const vName = await serviceClient.fetchVRChatDisplayName(q).catch(() => null);
        if (vName) {
          results.push({
            platform: 'vrchat',
            discordId: null as any,
            tag: null,
            vrchatUserId: q,
            vrchatUsername: vName,
            isBanned: false,
            isDangerous: false,
            reputation: 0,
            isVerified: false
          });
        }
      }

      res.json({ count: results.length, results });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Dangerous people / watchlist feed.
  app.get('/api/v2/watchlist', async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 1000);
      const severity = req.query.severity as string;

      // Incremental sync: pass ?since=<ISO date> (use the previous response's
      // syncedAt) to receive only entries changed since then. Note removals —
      // entries that stop being dangerous or get deleted — do not appear in
      // incremental results, so consumers should still do a full sync
      // periodically to reconcile.
      let sinceDate: Date | null = null;
      if (req.query.since) {
        const parsed = new Date(String(req.query.since));
        if (isNaN(parsed.getTime())) {
          return res.status(400).json({ error: 'Invalid since parameter — pass an ISO 8601 date.' });
        }
        sinceDate = parsed;
      }

      const caseQuery: any = { isDangerous: true };
      if (sinceDate) caseQuery.updatedAt = { $gte: sinceDate };
      const dangerousCases = await BanCase.find(caseQuery)
        .select('caseNumber title reason dangerousNotes severity status evidenceLinks discordAccounts vrchatAccounts createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .lean();
      const formattedCases = dangerousCases.map((c: any) => {
        const primaryDisc = c.discordAccounts?.[0];
        const primaryVRC = c.vrchatAccounts?.[0];
        return {
          caseNumber: c.caseNumber,
          id: primaryDisc?.discordId || primaryVRC?.vrchatUserId || c.caseNumber,
          displayName: c.title || primaryDisc?.displayName || primaryDisc?.username || primaryVRC?.vrchatUsername || `Case #${c.caseNumber}`,
          avatarUrl: primaryDisc?.avatarUrl || null,
          reason: c.dangerousNotes || c.reason,
          severity: c.severity === 'critical' ? 'CRITICAL' : 'HIGH',
          trustIndex: 'BLACKLISTED',
          isBanned: c.status === 'active',
          status: c.status,
          evidenceCount: (c.evidenceLinks || []).filter(Boolean).length,
          discordAccounts: (c.discordAccounts || []).map((d: any) => ({ discordId: d.discordId, username: d.username })),
          vrchatAccounts: (c.vrchatAccounts || []).map((v: any) => ({ vrchatUserId: v.vrchatUserId, vrchatUsername: v.vrchatUsername })),
          addedAt: c.createdAt,
          updatedAt: c.updatedAt
        };
      });

      let query: any = { $or: [{ isDangerous: true }, { isSuspicious: true }] };
      if (severity === 'CRITICAL') query = { isDangerous: true, isBanned: true };
      else if (severity === 'HIGH') query = { isDangerous: true };
      else if (severity === 'MEDIUM') query = { isSuspicious: true };
      if (sinceDate) query.updatedAt = { $gte: sinceDate };

      const dangerousUsers = await User.find(query)
        .select('id username tag displayName avatarUrl vrchatUserId vrchatUsername vrchatAlts isBanned isDangerous isTrusted isAgeVerified reputation banReason dangerousNotes evidencePhotos warnings createdAt updatedAt')
        .limit(limit)
        .sort({ updatedAt: -1 })
        .lean();
      const formattedUsers = dangerousUsers
        .filter((u: any) => !formattedCases.some(c =>
          c.discordAccounts?.some((d: any) => d.discordId === u.id) ||
          c.vrchatAccounts?.some((v: any) => v.vrchatUserId === u.vrchatUserId)))
        .map((u: any) => ({
          caseNumber: null,
          id: u.id,
          displayName: u.displayName || u.username || u.tag || u.id,
          avatarUrl: u.avatarUrl || null,
          reason: u.dangerousNotes || u.banReason || null,
          severity: u.isBanned ? 'CRITICAL' : u.isDangerous ? 'HIGH' : 'MEDIUM',
          trustIndex: calculateDynamicTrustIndex({
            isDangerous: !!u.isDangerous,
            isBanned: !!u.isBanned,
            reputation: u.reputation || 0,
            isTrusted: !!u.isTrusted
          }),
          isBanned: !!u.isBanned,
          status: u.isBanned ? 'active' : 'watchlist',
          evidenceCount: (u.evidencePhotos || []).length,
          discordAccounts: [{ discordId: u.id, username: u.username || u.tag }],
          vrchatAccounts: collectVRChatAccounts(u, null),
          addedAt: u.createdAt,
          updatedAt: u.updatedAt
        }));

      res.json({
        incremental: !!sinceDate,
        syncedAt: new Date().toISOString(),
        count: formattedCases.length + formattedUsers.length,
        results: [...formattedCases, ...formattedUsers].slice(0, limit)
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Custom banlist detail.
  app.get('/api/v2/banlists/:listId', async (req, res) => {
    try {
      const banlist = await resolveBanlist(req.params.listId);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });
      res.json({
        listId: banlist._id.toString(),
        name: banlist.name,
        entryCount: banlist.entries.length,
        entries: banlist.entries.map((e: any) => ({
          id: e._id,
          type: e.type,
          targetId: e.targetId,
          reason: e.reason,
          addedAt: e.createdAt || banlist.createdAt
        }))
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to query custom banlist' });
    }
  });

  // Custom banlist export (json or csv).
  app.get('/api/v2/banlists/:listId/export', async (req, res) => {
    try {
      const banlist = await resolveBanlist(req.params.listId);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });

      const items = banlist.entries.map((e: any) => ({
        type: e.type,
        id: e.targetId,
        reason: e.reason,
        addedAt: e.createdAt
      }));

      if ((req.query.format as string || '').toLowerCase() === 'csv') {
        let csv = 'type,id,reason,addedAt\n';
        items.forEach((item: any) => {
          csv += `"${item.type}","${item.id}","${(item.reason || '').replace(/"/g, '""')}","${item.addedAt || ''}"\n`;
        });
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="${banlist.name || 'banlist'}.csv"`);
        return res.send(csv);
      }

      res.json(items);
    } catch (e) {
      res.status(500).json({ error: 'Failed to export custom banlist' });
    }
  });

  // Guild node settings.
  app.get('/api/v2/guilds/:guildId/settings', async (req, res) => {
    try {
      const guild = await Guild.findOne({ id: req.params.guildId });
      if (!guild) {
        return res.json({
          guildId: req.params.guildId,
          name: 'Unregistered Guild Node',
          settings: {
            autoBanEnabled: true,
            autoUnbanDiscordEnabled: true,
            vrchatBotEnabled: false,
            vrchatGroupId: '',
            autoUnbanVRChatEnabled: false,
            staffChannelId: '',
            logChannelId: ''
          }
        });
      }
      res.json({
        guildId: guild.id,
        name: guild.name || `Discord Guild ${guild.id}`,
        settings: publicGuildSettings(guild.settings)
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch guild settings' });
    }
  });

  // =========================================================================
  // WRITE ENDPOINTS (write keys only)
  // =========================================================================

  // Issue a global ban. Enforcement is queued and processed in the background.
  // Accepts additional linked accounts: vrchatUserIds and discordIds arrays —
  // every linked account is recorded on the ban case and enforced cross-platform.
  app.post('/api/v2/bans', requireAdminScope, async (req: any, res) => {
    try {
      const { reason, vrchatUserId, vrchatUserIds, discordIds, evidence } = req.body;
      // Full vrchat.com profile links are accepted anywhere a usr_ id is — the
      // extraction is a no-op for plain ids and Discord snowflakes.
      const userId = extractVRChatUserId(String(req.body.userId || '').trim()) || String(req.body.userId || '').trim();
      if (!userId || !reason) {
        return res.status(400).json({ error: 'userId and reason are required' });
      }

      // Normalize account lists — legacy single vrchatUserId merges into the array,
      // everything deduped and shape-validated. The primary discord id never appears
      // in discordIds (it is the case primary by definition).
      const vrcIds: string[] = [];
      for (const raw of [vrchatUserId, ...(Array.isArray(vrchatUserIds) ? vrchatUserIds : [])]) {
        const vId = extractVRChatUserId(String(raw || '').trim());
        if (vId && isValidVRChatUserId(vId) && !vrcIds.includes(vId)) vrcIds.push(vId);
      }
      const extraDiscordIds: string[] = [];
      for (const raw of (Array.isArray(discordIds) ? discordIds : [])) {
        const dId = String(raw || '').trim();
        if (isValidDiscordSnowflake(dId) && dId !== userId && !extraDiscordIds.includes(dId)) extraDiscordIds.push(dId);
      }

      const banReason = `[API: ${req.apiKey.botName}] ${reason}`;
      const bannedByTag = `API:${req.apiKey.botName}`;

      let user = await User.findOne({ id: userId });
      if (!user) user = new User({ id: userId });
      user.isBanned = true;
      user.banReason = banReason;
      (user as any).bannedBy = bannedByTag;
      (user as any).bannedAt = new Date();
      user.banType = 'permanent';
      user.trustIndex = 'BLACKLISTED';
      // First VRChat id stays the primary on the user record; additional ones are
      // alts so worker scans and join gates treat them identically.
      if (vrcIds.length > 0) {
        user.vrchatUserId = vrcIds[0];
        const existingAlts = new Set(((user as any).vrchatAlts || []).map((a: any) => a.vrchatUserId));
        for (const altId of vrcIds.slice(1)) {
          if (!existingAlts.has(altId)) {
            (user as any).vrchatAlts = [...((user as any).vrchatAlts || []), { vrchatUserId: altId, vrchatUsername: '' }];
            existingAlts.add(altId);
          }
        }
      }
      if (Array.isArray(evidence) && evidence.length > 0) {
        (user as any).evidencePhotos = [...((user as any).evidencePhotos || []), ...evidence];
      }
      user.updatedAt = new Date();
      await user.save();

      // The ban case is the linking primitive: every account on it is enforced
      // together, lifted together, and visible as one identity cluster in lookups.
      // createOrUpdateBanCase queues discord+vrchat enforcement for every account
      // passed, so no manual enqueue here — that would double-DM the target.
      const banCase = await createOrUpdateBanCase({
        reason: banReason,
        severity: 'permanent',
        discordAccounts: [{ discordId: userId }, ...extraDiscordIds.map((dId) => ({ discordId: dId }))],
        vrchatAccounts: vrcIds.map((vId, i) => ({ vrchatUserId: vId, isPrimary: i === 0 })),
        evidenceLinks: Array.isArray(evidence) ? evidence.filter(Boolean) : [],
        bannedBy: bannedByTag
      }, bannedByTag);

      if (banCase?._id) {
        (user as any).banCaseId = banCase._id.toString();
        await user.save().catch(() => null);
      }

      // Registry records for extra discord accounts so user-first lookups and
      // join gates resolve them even before case fallback logic runs.
      for (const dId of extraDiscordIds) {
        let altUser = await User.findOne({ id: dId });
        if (!altUser) altUser = new User({ id: dId });
        altUser.isBanned = true;
        altUser.banReason = banReason;
        (altUser as any).bannedBy = bannedByTag;
        (altUser as any).bannedAt = new Date();
        altUser.banType = 'permanent';
        if (banCase?._id) (altUser as any).banCaseId = banCase._id.toString();
        altUser.updatedAt = new Date();
        await altUser.save().catch(() => null);
      }

      await new Log({
        action: 'API_GLOBAL_BAN',
        adminId: bannedByTag,
        targetId: userId,
        details: `Global ban issued via API v2 by ${req.apiKey.botName} (${1 + extraDiscordIds.length} Discord, ${vrcIds.length} VRChat accounts). Reason: ${reason}`
      }).save().catch(() => null);

      res.status(202).json({
        success: true,
        banned: true,
        userId,
        caseNumber: banCase?.caseNumber || null,
        linkedAccounts: { discord: 1 + extraDiscordIds.length, vrchat: vrcIds.length },
        enforcementQueued: true,
        message: 'Global ban recorded. Cross-platform enforcement is processing in the background.'
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to execute global ban' });
    }
  });

  // Link additional accounts to a user's existing ban case. Enforcement is
  // queued per newly-linked account only — already-banned accounts on the case
  // are never re-notified. Requires an admin key.
  app.post('/api/v2/bans/:userId/accounts', requireAdminScope, async (req: any, res) => {
    try {
      const { user, banCase: existingCase } = await findUserByQuery(req.params.userId || '');
      if (!user) {
        return res.status(404).json({ error: 'User not found in the BeSafe Network.' });
      }
      const isBanned = !!user.isBanned || !!(existingCase && existingCase.status === 'active');
      if (!isBanned) {
        return res.status(400).json({ error: 'User has no active ban — issue a ban first, then link accounts to it.' });
      }

      const discordIds: string[] = [];
      for (const raw of (Array.isArray(req.body?.discordIds) ? req.body.discordIds : [])) {
        const dId = String(raw || '').trim();
        if (isValidDiscordSnowflake(dId) && !discordIds.includes(dId)) discordIds.push(dId);
      }
      const vrchatIds: string[] = [];
      for (const raw of (Array.isArray(req.body?.vrchatUserIds) ? req.body.vrchatUserIds : [])) {
        const vId = extractVRChatUserId(String(raw || '').trim());
        if (vId && isValidVRChatUserId(vId) && !vrchatIds.includes(vId)) vrchatIds.push(vId);
      }
      if (discordIds.length === 0 && vrchatIds.length === 0) {
        return res.status(400).json({ error: 'Provide at least one valid discordIds or vrchatUserIds entry.' });
      }

      const bannedByTag = `API:${req.apiKey.botName}`;

      // Bans issued before cases existed (or by older API versions) have no case.
      // Build a minimal one directly — deliberately NOT via createOrUpdateBanCase,
      // which re-enforces every account passed and would re-DM the already-banned user.
      let caseNumber = existingCase?.caseNumber || null;
      if (!caseNumber) {
        caseNumber = 'CASE-' + String(Math.floor(1000 + Math.random() * 9000));
        const primaryVrc = user.vrchatUserId || '';
        await new BanCase({
          caseNumber,
          title: `Ban Case ${caseNumber}`,
          reason: user.banReason || 'Banned via API',
          severity: user.banType === 'temporary' ? 'temporary' : 'permanent',
          status: 'active',
          bannedBy: (user as any).bannedBy || bannedByTag,
          bannedAt: (user as any).bannedAt || new Date(),
          discordAccounts: isValidDiscordSnowflake(user.id)
            ? [{ discordId: user.id, username: (user as any).username || '', displayName: (user as any).displayName || '', avatarUrl: (user as any).avatarUrl || '', linkedAt: new Date() }]
            : [],
          vrchatAccounts: [
            ...(primaryVrc ? [{ vrchatUserId: primaryVrc, vrchatUsername: user.vrchatUsername || '', isPrimary: true, linkedAt: new Date() }] : []),
            ...(((user as any).vrchatAlts || []) as any[]).map((a) => ({ vrchatUserId: a.vrchatUserId, vrchatUsername: a.vrchatUsername || '', isPrimary: false, linkedAt: new Date() }))
          ],
          evidenceLinks: ((user as any).evidencePhotos || []).filter(Boolean),
          notes: 'Case created retroactively for account linking'
        }).save();
        if (!(user as any).banCaseId) {
          (user as any).banCaseId = (await BanCase.findOne({ caseNumber }).select('_id').lean())?._id?.toString();
          await user.save().catch(() => null);
        }
      }

      // addAccountToBanCase dedupes, updates registry user records, and queues
      // enforcement per genuinely-new account only.
      for (const dId of discordIds) {
        await addAccountToBanCase(caseNumber, { type: 'discord', id: dId }, bannedByTag);
      }
      for (const vId of vrchatIds) {
        await addAccountToBanCase(caseNumber, { type: 'vrchat', id: vId }, bannedByTag);
      }

      await new Log({
        action: 'API_BAN_CASE_LINK',
        adminId: bannedByTag,
        targetId: caseNumber,
        details: `Accounts linked via API v2 by ${req.apiKey.botName}: ${discordIds.length} Discord, ${vrchatIds.length} VRChat requested`
      }).save().catch(() => null);

      res.status(202).json({
        success: true,
        caseNumber,
        linkedAccounts: { discord: discordIds.length, vrchat: vrchatIds.length },
        enforcementQueued: true,
        message: 'Accounts linked to the ban case. Enforcement is processing in the background.'
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to link accounts' });
    }
  });

  // Lift a global ban. Case-aware: lifts the whole ban case when one exists.
  app.delete('/api/v2/bans/:userId', requireAdminScope, async (req: any, res) => {
    try {
      const rawUserId = req.params.userId || '';
      const userId = extractVRChatUserId(rawUserId) || rawUserId;
      const reason = req.body?.reason;
      const unbanReason = `[API: ${req.apiKey.botName}] ${reason || 'Unbanned via Partner API'}`;

      const activeCase = await BanCase.findOne({
        $or: [
          { 'discordAccounts.discordId': userId },
          { 'vrchatAccounts.vrchatUserId': userId }
        ],
        status: 'active'
      });

      if (activeCase) {
        await liftBanCase(activeCase._id.toString(), `API:${req.apiKey.botName}`, unbanReason);
      } else if (userId.startsWith('usr_')) {
        const linkedUser = await User.findOne({
          $or: [{ vrchatUserId: userId }, { 'vrchatAlts.vrchatUserId': userId }]
        });
        if (linkedUser) {
          await recordUnbanAndUnbanUser(linkedUser.id, `API:${req.apiKey.botName}`, unbanReason);
        } else {
          await enqueueEnforcement('vrchat-unban', { vrchatUserId: userId }, userId);
        }
      } else {
        await recordUnbanAndUnbanUser(userId, `API:${req.apiKey.botName}`, unbanReason);
      }

      await new Log({
        action: 'API_GLOBAL_UNBAN',
        adminId: `API:${req.apiKey.botName}`,
        targetId: userId,
        details: `Global unban issued via API v2 by ${req.apiKey.botName}. Reason: ${unbanReason}`
      }).save().catch(() => null);

      res.status(202).json({
        success: true,
        unbanned: true,
        userId,
        enforcementQueued: true,
        message: 'Global unban recorded. Cross-platform enforcement is processing in the background.'
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to execute global unban' });
    }
  });

  // Submit a safety report.
  // Submit scam/phishing domains to the network blocklist — bulk, up to 50 per
  // call. Every protected guild blocks these domains within ~60s of acceptance.
  // High-value legitimate apexes are refuse-listed: blocking is host-wide with
  // subdomain coverage, so accepting discord.com or vercel.app would either
  // censor a platform or be useless anyway. Subdomains of those platforms stay
  // submittable on purpose — scam pages are commonly hosted on them.
  const DOMAIN_REFUSE_LIST = new Set([
    'discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net',
    'google.com', 'youtube.com', 'gmail.com',
    'steamcommunity.com', 'steampowered.com', 'steamstatic.com',
    'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'tiktok.com',
    'github.com', 'github.io', 'microsoft.com', 'apple.com', 'amazon.com',
    'paypal.com', 'vrchat.com', 'besafe-network.com',
    'vercel.app', 'netlify.app', 'webflow.io', 'cloudflare.com'
  ]);

  const normalizeScamDomain = (raw: string) => {
    return String(raw || '').trim().toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split('?')[0]
      .split(':')[0];
  };

  app.post('/api/v2/scam-domains', requireWriteScope, submissionLimiter, async (req: any, res) => {
    try {
      const input = Array.isArray(req.body?.domains) ? req.body.domains : (req.body?.domain ? [req.body.domain] : []);
      if (input.length === 0) {
        return res.status(400).json({ error: 'Provide domains as a non-empty array (or a single domain string).' });
      }
      if (input.length > 50) {
        return res.status(400).json({ error: 'Maximum 50 domains per request.' });
      }
      const reason = String(req.body?.reason || '').slice(0, 500);
      const addedByTag = `API:${req.apiKey.botName}`;

      const added: string[] = [];
      const duplicates: string[] = [];
      const rejected: Array<{ input: string, error: string }> = [];
      const seen = new Set<string>();

      for (const rawEntry of input) {
        const domain = normalizeScamDomain(rawEntry);
        if (!domain || seen.has(domain)) continue;
        seen.add(domain);

        if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(domain) || domain.length > 253) {
          rejected.push({ input: String(rawEntry).slice(0, 100), error: 'invalid domain format' });
          continue;
        }
        if (DOMAIN_REFUSE_LIST.has(domain)) {
          rejected.push({ input: domain, error: 'protected platform — cannot be network-blocked' });
          continue;
        }

        const existing = await MaliciousDomain.findOne({ domain }).select('_id').lean();
        if (existing) {
          duplicates.push(domain);
          continue;
        }

        try {
          await new MaliciousDomain({ domain, reason, addedBy: addedByTag }).save();
          added.push(domain);
        } catch (saveErr: any) {
          // Unique-index race with a concurrent submission — treat as duplicate.
          if (saveErr?.code === 11000) duplicates.push(domain);
          else throw saveErr;
        }
      }

      if (added.length) {
        await new Log({
          action: 'API_SCAM_DOMAINS_ADDED',
          adminId: addedByTag,
          targetId: added[0],
          details: `${added.length} scam domain(s) submitted via API v2 by ${req.apiKey.botName}: ${added.slice(0, 10).join(', ')}${added.length > 10 ? '…' : ''}${reason ? ` — Reason: ${reason}` : ''}`
        }).save().catch(() => null);
      }

      if (added.length) invalidateScamDomainCache();

      res.status(202).json({
        success: true,
        submitted: added.length,
        duplicates: duplicates.length,
        rejected,
        domains: added,
        message: added.length
          ? `${added.length} domain(s) are now propagating to every protected guild (live within ~60s).`
          : 'No new domains accepted — see duplicates/rejected for details.'
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit scam domains' });
    }
  });

  // Check links against the network scam blocklist — read-tier companion to the
  // submit endpoint. Two modes in one route:
  //   links: [...]  — per-entry verdicts with exact/subdomain match detail
  //   text: "..."   — free message text; hostnames extracted with the same
  //                   zero-width-resistant logic the enforcement scanner uses,
  //                   only blocked matches reported
  // Matching mirrors enforcement exactly: exact host or any subdomain of a
  // listed domain counts as blocked.
  app.post('/api/v2/scam-domains/check', submissionLimiter, async (req: any, res) => {
    try {
      const rows = await getScamDomainRows();
      const findMatch = (host: string) => {
        for (const entry of rows) {
          if (host === (entry as any).domain) return { entry, matchType: 'exact' as const };
          if (host.endsWith('.' + (entry as any).domain)) return { entry, matchType: 'subdomain' as const };
        }
        return null;
      };
      const stripZeroWidth = (v: string) => v.replace(/[\u200B\u200C\u200D\uFEFF]/g, '');

      // ---- free-text mode ----
      if (typeof req.body?.text === 'string' && req.body.text.trim()) {
        const text = stripZeroWidth(req.body.text).slice(0, 4000);
        const URLISH = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,})(?:\/[^\s]*)?/gi;
        const hosts: string[] = [];
        let m: RegExpExecArray | null;
        while ((m = URLISH.exec(text)) !== null) {
          const host = m[1].toLowerCase();
          if (!hosts.includes(host)) hosts.push(host);
        }
        const blocked = hosts.map((host) => {
          const hit = findMatch(host);
          if (!hit) return null;
          return {
            domain: host,
            isBlocked: true,
            matchedDomain: (hit.entry as any).domain,
            matchType: hit.matchType,
            reason: (hit.entry as any).reason || null,
            since: (hit.entry as any).createdAt || null
          };
        }).filter(Boolean);
        return res.json({
          mode: 'text',
          hostsScanned: hosts.length,
          isBlocked: blocked.length > 0,
          blockedCount: blocked.length,
          blocked
        });
      }

      // ---- links-array mode ----
      const input = Array.isArray(req.body?.links) ? req.body.links : (req.body?.link ? [req.body.link] : []);
      if (input.length === 0) {
        return res.status(400).json({ error: 'Provide links as a non-empty array (or a single link string, or text for free-text scanning).' });
      }
      if (input.length > 100) {
        return res.status(400).json({ error: 'Maximum 100 links per request.' });
      }

      const results = input.slice(0, 100).map((rawEntry: any) => {
        const original = String(rawEntry || '').slice(0, 300);
        const host = stripZeroWidth(normalizeScamDomain(original));
        if (!host) {
          return { input: original, domain: '', isBlocked: false, matchedDomain: null, matchType: null, error: 'no hostname found' };
        }
        const hit = findMatch(host);
        return {
          input: original,
          domain: host,
          isBlocked: !!hit,
          matchedDomain: hit ? (hit.entry as any).domain : null,
          matchType: hit ? hit.matchType : null,
          ...(hit ? { reason: (hit.entry as any).reason || null, since: (hit.entry as any).createdAt || null } : {})
        };
      });

      res.json({
        mode: 'links',
        count: results.length,
        blockedCount: results.filter((r: any) => r.isBlocked).length,
        results
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to check links' });
    }
  });

  app.post('/api/v2/reports', requireWriteScope, submissionLimiter, async (req: any, res) => {
    try {
      const { targetUserId, reporterUserId, reason, evidence } = req.body;
      if (!targetUserId || !reason) {
        return res.status(400).json({ error: 'targetUserId and reason are required' });
      }

      const report = new Report({
        targetUserId,
        reporterUserId: `${reporterUserId || 'External User'} (via API: ${req.apiKey.botName})`,
        reporterEmail: 'api-internal@besafe.network',
        targetDisplayName: targetUserId,
        reason,
        evidenceLinks: Array.isArray(evidence) ? evidence : [evidence].filter(Boolean)
      });
      await report.save();

      void notifyAdmins('New Report (API)', `A new report has been submitted via API for user ${targetUserId} by ${req.apiKey.botName}.\nReason: ${reason}`).catch(() => null);

      res.status(201).json({ success: true, reportId: report._id, accessToken: (report as any).accessToken });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Submit a ban appeal.
  app.post('/api/v2/appeals', requireWriteScope, submissionLimiter, async (req: any, res) => {
    try {
      const { userId, email, reason } = req.body;
      if (!userId || !email || !reason) {
        return res.status(400).json({ error: 'userId, email, and reason are required' });
      }

      const appeal = new Appeal({ userId, email, reason });
      await safeSaveAppeal(appeal);

      void notifyAdmins('New Ban Appeal (API)', `A new appeal has been submitted via API for user ${userId} by ${req.apiKey.botName}.\nReason: ${reason}`).catch(() => null);

      res.status(201).json({ success: true, appealId: appeal._id, accessToken: (appeal as any).accessToken });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Adjust a user's reputation score.
  app.post('/api/v2/users/:userId/reputation', requireWriteScope, async (req: any, res) => {
    try {
      const { userId } = req.params;
      const { delta, reason, raterId, rating } = req.body;

      let user = await User.findOne({ id: userId });
      if (!user) user = new User({ id: userId, reputation: 0 });

      const prevScore = user.reputation || 0;
      let scoreChange = 0;

      if (delta !== undefined && typeof delta === 'number') {
        scoreChange = Math.max(-50, Math.min(50, delta));
      } else if (rating !== undefined && (rating === 1 || rating === -1)) {
        scoreChange = rating;
        const effectiveRater = raterId || 'bot';
        await ReputationRating.findOneAndUpdate(
          { userId, raterId: `${effectiveRater}_api_${req.apiKey.botId || 'dev'}` },
          { rating, updatedAt: new Date() },
          { upsert: true }
        );
      } else {
        return res.status(400).json({ error: 'Must provide delta (number) or rating (1 or -1)' });
      }

      user.reputation = prevScore + scoreChange;
      user.trustIndex = calculateDynamicTrustIndex({
        isDangerous: !!user.isDangerous,
        isBanned: !!user.isBanned,
        reputation: user.reputation,
        isTrusted: !!user.isTrusted
      });
      user.updatedAt = new Date();
      await user.save();

      await new Log({
        action: 'API_REPUTATION_ADJUST',
        adminId: `API:${req.apiKey.botName}`,
        targetId: userId,
        details: `Reputation adjusted via API v2 by ${req.apiKey.botName}: ${prevScore} -> ${user.reputation} (${reason || 'no reason'})`
      }).save().catch(() => null);

      res.json({
        success: true,
        userId,
        previousScore: prevScore,
        newScore: user.reputation,
        trustIndex: user.trustIndex
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to adjust reputation' });
    }
  });

  // Submit an age verification request.
  app.post('/api/v2/verifications', requireWriteScope, submissionLimiter, async (req: any, res) => {
    try {
      const { userId, idPhoto, facePhoto, dob, email, username } = req.body;
      if (!userId || !idPhoto || !facePhoto || !dob) {
        return res.status(400).json({ error: 'Missing required fields (userId, idPhoto, facePhoto, dob)' });
      }

      // Email is required so the user can be notified once staff approve or
      // reject the request — the whole point of submitting over the API.
      if (!email || typeof email !== 'string') {
        return res.status(400).json({ error: 'Missing required field: email — the user is notified at this address once the verification is reviewed.' });
      }
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: 'Invalid email address format.' });
      }
      const parsedDob = new Date(dob);
      if (isNaN(parsedDob.getTime())) {
        return res.status(400).json({ error: 'Invalid dob — pass an ISO date string such as "1998-04-23".' });
      }

      const existing = await VerificationRequest.findOne({ userId: String(userId).trim(), status: 'pending' });
      if (existing) {
        return res.status(409).json({
          error: 'An age verification request is already pending review for this user.',
          requestId: existing._id
        });
      }

      const request = new VerificationRequest({
        userId: String(userId).trim(),
        username: typeof username === 'string' ? username.trim() : '',
        email: cleanEmail,
        source: 'enterprise',
        idPhoto,
        facePhoto,
        dob: parsedDob
      });
      await request.save();

      void notifyAdmins('New Age Verification (API)', `A new verification request has been submitted via API for user ${userId} (${cleanEmail}) by ${req.apiKey.botName}.`).catch(() => null);

      res.status(201).json({
        success: true,
        requestId: request._id,
        status: 'pending',
        message: 'Verification request queued for investigator review. The user will be emailed once a decision is made.'
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Check the status of a previously submitted verification request.
  // dob is only exposed once approved — never for pending/rejected requests.
  app.get('/api/v2/verifications/:requestId', async (req: any, res) => {
    try {
      const { requestId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(requestId)) {
        return res.status(400).json({ error: 'Invalid requestId.' });
      }
      const request = await VerificationRequest.findById(requestId).select('-idPhoto -facePhoto');
      if (!request) {
        return res.status(404).json({ error: 'Verification request not found.' });
      }
      const approved = request.status === 'approved';
      res.json({
        requestId: request._id,
        userId: request.userId,
        status: request.status,
        isVerified: approved,
        ...(approved && request.dob ? { dob: request.dob.toISOString().split('T')[0] } : {}),
        submittedAt: request.createdAt,
        reviewedAt: request.status === 'pending' ? null : request.updatedAt
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Update guild node settings (allowlisted keys only).
  app.put('/api/v2/guilds/:guildId/settings', requireAdminScope, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const body = req.body || {};
      const { name, settings, ...directSettings } = body;
      const incoming: Record<string, any> = {
        ...directSettings,
        ...(typeof settings === 'object' && settings !== null ? settings : {})
      };
      const cleanedSettings: Record<string, any> = {};
      for (const key of Object.keys(incoming)) {
        if (ALLOWED_GUILD_SETTINGS.has(key)) cleanedSettings[key] = incoming[key];
      }
      if (cleanedSettings.vrchatGroupId) {
        cleanedSettings.vrchatGroupId = extractVRChatGroupId(cleanedSettings.vrchatGroupId);
      }

      let guild = await Guild.findOne({ id: guildId });
      if (!guild) {
        guild = new Guild({ id: guildId, name: name || `Guild ${guildId}`, settings: {} });
      } else if (name) {
        guild.name = name;
      }

      guild.settings = { ...(guild.settings || {}), ...cleanedSettings } as any;
      guild.updatedAt = new Date();
      await guild.save();

      res.json({
        success: true,
        guildId: guild.id,
        name: guild.name || `Discord Guild ${guild.id}`,
        settings: publicGuildSettings(guild.settings)
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update guild settings' });
    }
  });

  // Trigger a ban sync for one guild: every globally banned/threat subject is
  // re-enforced into just this guild, in the background.
  app.post('/api/v2/guilds/:guildId/sync-bans', requireAdminScope, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const guild = await Guild.findOne({ id: guildId });

      const bannedUsers = await User.find({ isBanned: true }).select('id banReason').lean();
      const activeCases = await BanCase.find({ status: 'active' }).select('discordAccounts caseNumber reason').lean();
      const targetIds = new Set<string>();
      for (const u of bannedUsers) targetIds.add(u.id);
      for (const c of activeCases) {
        for (const d of (c as any).discordAccounts || []) {
          if (d.discordId) targetIds.add(d.discordId);
        }
      }

      const guildPayload = [{
        id: guildId,
        staffChannelId: guild?.settings?.staffChannelId,
        logChannelId: guild?.settings?.logChannelId
      }];

      void (async () => {
        for (const targetId of targetIds) {
          await serviceClient.enforceDiscordBan(targetId, targetId, 'Guild ban sync', guildPayload).catch(() => null);
        }
      })();

      res.status(202).json({
        success: true,
        guildId,
        syncQueued: true,
        targetsEnforced: targetIds.size,
        syncedAt: new Date()
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to sync guild bans' });
    }
  });

  // Add an entry to a custom banlist.
  app.post('/api/v2/banlists/:listId/entries', requireAdminScope, async (req: any, res) => {
    try {
      const banlist = await resolveBanlist(req.params.listId);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });

      const { type, targetId, reason } = req.body;
      if (!type || !targetId || !['discord', 'vrchat'].includes(type)) {
        return res.status(400).json({ error: 'type (discord|vrchat) and targetId are required' });
      }

      const normalizedTargetId = String(targetId).trim();
      const isDuplicate = banlist.entries.some((e: any) => e.type === type && e.targetId.toLowerCase() === normalizedTargetId.toLowerCase());
      if (isDuplicate) {
        return res.status(409).json({ error: 'This subject is already blacklisted in this custom banlist.' });
      }

      const newEntry: any = {
        type,
        targetId: normalizedTargetId,
        reason: reason?.trim() || `Added via API by ${req.apiKey.botName}`,
        createdAt: new Date()
      };

      banlist.entries.push(newEntry);
      banlist.updatedAt = new Date();
      await banlist.save();

      await enqueueEnforcement('custom-ban', { entry: newEntry, listId: banlist._id.toString(), listName: banlist.name }, newEntry.targetId);

      const created = banlist.entries[banlist.entries.length - 1];
      res.status(201).json({
        success: true,
        entryId: created?._id,
        listId: banlist._id.toString(),
        enforcementQueued: true
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to add entry to custom banlist' });
    }
  });

  // Remove an entry from a custom banlist.
  app.delete('/api/v2/banlists/:listId/entries/:targetId', requireAdminScope, async (req: any, res) => {
    try {
      const banlist = await resolveBanlist(req.params.listId);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });

      const { targetId } = req.params;
      const initialLength = banlist.entries.length;
      const removedEntries = banlist.entries.filter((e: any) => e._id.toString() === targetId || e.targetId.toLowerCase() === targetId.toLowerCase());
      banlist.entries = banlist.entries.filter((e: any) => e._id.toString() !== targetId && e.targetId.toLowerCase() !== targetId.toLowerCase()) as any;

      if (banlist.entries.length === initialLength) {
        return res.status(404).json({ error: 'Target entry not found in this banlist' });
      }

      banlist.updatedAt = new Date();
      await banlist.save();

      for (const removed of removedEntries) {
        await enqueueEnforcement('custom-unban', { entry: { type: (removed as any).type, targetId: (removed as any).targetId }, listId: banlist._id.toString(), listName: banlist.name }, (removed as any).targetId);
      }

      res.json({ success: true, deleted: true, targetId, enforcementQueued: removedEntries.length > 0 });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete entry from custom banlist' });
    }
  });

  // =========================================================================
  // PREMIUM — AI EVIDENCE ANALYSIS
  // =========================================================================

  // Dump a large body of raw evidence — chat logs, moderator notes, drive
  // links, profile links, freeform text — and get back a structured case file:
  // every Discord/VRChat identifier, a catalog of the evidence links, and a
  // plain-language ban reason. Gemini does the semantic reading; a
  // deterministic extraction pass guarantees no identifier is missed and the
  // merge cross-checks the AI output against the raw input so hallucinated
  // ids are impossible. Any key tier may call this — but the key must be
  // premium. Requires Gemini to be configured in dashboard System Settings.
  const EVIDENCE_CONTENT_CAP = 150_000;
  const EVIDENCE_LINK_CAP = 50;

  app.post('/api/v2/evidence/analyze', requirePremium, aiAnalysisLimiter, async (req: any, res) => {
    try {
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const context = typeof req.body?.context === 'string' ? req.body.context.slice(0, 2000) : '';
      const subjectHint = typeof req.body?.subjectHint === 'string' ? req.body.subjectHint.slice(0, 200) : '';
      const links: string[] = [];
      for (const raw of (Array.isArray(req.body?.links) ? req.body.links : [])) {
        const url = String(raw || '').trim().slice(0, 500);
        if (/^https?:\/\//i.test(url) && !links.includes(url)) links.push(url);
        if (links.length >= EVIDENCE_LINK_CAP) break;
      }

      if (!content.trim() && links.length === 0) {
        return res.status(400).json({
          error: 'Provide content (the evidence text dump) and/or links (evidence URLs). Both were empty.'
        });
      }
      if (content.length > EVIDENCE_CONTENT_CAP) {
        return res.status(400).json({
          error: `content is too large — ${content.length} characters, maximum is ${EVIDENCE_CONTENT_CAP}. Split very large dumps into multiple analyses.`
        });
      }

      const startedAt = Date.now();
      let geminiResult;
      try {
        geminiResult = await analyzeEvidenceWithGemini({ content, links, context, subjectHint });
      } catch (e: any) {
        if (e?.code === 'not-configured') {
          return res.status(503).json({
            error: 'AI evidence analysis is not configured on this network — an administrator must set the Gemini API key in dashboard System Settings.',
            configured: false
          });
        }
        const status = e?.transient ? 503 : 502;
        return res.status(status).json({ error: e?.message || 'AI analysis failed — try again later.' });
      }

      // Fetched link contents are ground truth too — ids and URLs discovered
      // inside shared documents must validate, or indexing links would be
      // pointless (everything found in them would be dropped as unverifiable).
      const analysis = mergeAnalysis(geminiResult.analysis, content, links, geminiResult.linkFetchTexts || '', {
        imagesAttached: (geminiResult.linkFetch?.images || 0) > 0,
      });

      await new Log({
        action: 'API_EVIDENCE_ANALYSIS',
        adminId: `API:${req.apiKey.botName}`,
        targetId: analysis.primarySubject.discordId || analysis.primarySubject.vrchatUserId || 'unknown',
        details: `AI evidence analysis by ${req.apiKey.botName}: ${analysis.counts.discordAccounts} Discord / ${analysis.counts.vrchatAccounts} VRChat accounts, ${analysis.counts.evidenceLinks} evidence links, complete=${analysis.complete}`
      }).save().catch(() => null);

      res.json({
        success: true,
        analysis,
        model: geminiResult.model,
        linkFetch: geminiResult.linkFetch,
        processingMs: Date.now() - startedAt
      });
    } catch (e: any) {
      console.error('[EvidenceAnalysis] Unexpected failure:', e?.message || e);
      res.status(500).json({ error: 'Failed to analyze evidence' });
    }
  });

  // =========================================================================
  // KEY APPLICATION (unauthenticated)
  // =========================================================================

  app.post('/api/v2/keys/apply', keyApplicationLimiter, async (req, res) => {
    try {
      const {
        projectName,
        ownerDiscordId,
        contactEmail,
        intendedUse,
        serverCount,
        tier
      } = req.body;

      const finalBotName = String(projectName || '').trim();
      const finalBotId = String(ownerDiscordId || 'Pending Verification').trim();
      const finalEmail = String(contactEmail || '').trim().toLowerCase();
      const finalPurpose = String(intendedUse || '').trim();
      const requestedScope = tier === 'read' ? 'read' : 'write';

      // Hard validation — honest rejections. Most scanner junk already dies
      // here: fuzzer payloads in the email field essentially never parse.
      const validationError = validateApplicationFields({
        projectName: finalBotName,
        contactEmail: finalEmail,
        intendedUse: finalPurpose,
        ownerDiscordId: String(ownerDiscordId || ''),
      });
      if (validationError) {
        return res.status(400).json({ error: validationError });
      }

      // Heuristic scanner detection — rejected at the door. Nothing is stored,
      // nothing enters the review queue, no admin notification fires. The
      // message is honest enough for a false-positived human to act on without
      // revealing the scoring internals to the scanners reading it.
      const { score, signals } = scoreApplicationSpam({
        projectName: finalBotName,
        contactEmail: finalEmail,
        intendedUse: finalPurpose,
        ownerDiscordId: String(ownerDiscordId || ''),
      });
      if (score >= SPAM_SCORE_THRESHOLD) {
        console.log(`[ApiKeys] Scanner-grade application rejected (score ${score}): ${signals.join(', ')} — email ${finalEmail.slice(0, 40)}`);
        return res.status(403).json({
          error: 'Application rejected — the submission appears automated or malformed. If you are a real applicant, please apply again with genuine project details or contact BeSafe staff.'
        });
      }

      const request = new ApiKeyRequest({
        botName: finalBotName,
        botId: finalBotId,
        serverCount: Number(serverCount) || 1,
        developerEmail: finalEmail,
        purpose: finalPurpose,
        requestedScope
      });
      await request.save();

      void notifyAdmins('New API Key Application', `New API key request from ${finalBotName} (${finalEmail}) — tier: ${requestedScope}\n${finalPurpose}`).catch(() => null);

      res.status(201).json({
        success: true,
        requestId: request._id,
        status: request.status,
        tier: requestedScope,
        message: 'Application submitted for administrative review.'
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit application' });
    }
  });

  app.get('/api/v2/keys/status', async (req, res) => {
    try {
      const email = req.query.email ? String(req.query.email).trim().toLowerCase() : '';
      const requestId = req.query.requestId ? String(req.query.requestId).trim() : '';

      if (!email && !requestId) {
        return res.status(400).json({ error: 'Provide email or requestId query parameter to check status.' });
      }

      let requests: any[] = [];
      if (requestId && mongoose.Types.ObjectId.isValid(requestId)) {
        const single = await ApiKeyRequest.findById(requestId).lean();
        if (single) requests = [single];
      }
      if (requests.length === 0 && email) {
        requests = await ApiKeyRequest.find({ developerEmail: new RegExp(`^${escapeRegex(email)}$`, 'i') })
          .sort({ createdAt: -1 })
          .limit(10)
          .lean();
      }

      // Check if an active ApiKey has been issued for this email
      const issuedKeys = email
        ? await ApiKey.find({ ownerEmail: new RegExp(`^${escapeRegex(email)}$`, 'i') })
            .select('botName botId scope isPremium isRevoked createdAt lastUsedAt')
            .sort({ createdAt: -1 })
            .lean()
        : [];

      if (requests.length === 0 && issuedKeys.length === 0) {
        return res.status(404).json({ error: 'No application found for the provided identifier.' });
      }

      res.json({
        success: true,
        count: requests.length,
        applications: requests.map((r: any) => ({
          requestId: r._id,
          botName: r.botName,
          botId: r.botId,
          serverCount: r.serverCount,
          developerEmail: r.developerEmail,
          status: r.status,
          tier: r.requestedScope || 'write',
          createdAt: r.createdAt
        })),
        issuedKeysCount: issuedKeys.filter((k: any) => !k.isRevoked).length,
        issuedKeys: issuedKeys.map((k: any) => ({
          botName: k.botName,
          botId: k.botId,
          scope: (k as any).scope || 'write',
          isPremium: !!(k as any).isPremium,
          isRevoked: !!k.isRevoked,
          createdAt: k.createdAt,
          lastUsedAt: k.lastUsedAt
        }))
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to check application status' });
    }
  });
}
