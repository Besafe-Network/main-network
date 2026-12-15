import { BanCase, Report, User, escapeRegex, extractVRChatUserId } from '../shared/models';

export async function findUserByQuery(query: string) {
  const rawTrimmed = (query || '').trim();
  const cleaned = extractVRChatUserId(rawTrimmed);
  if (!cleaned && !rawTrimmed) return { user: null, banCase: null, cleaned: '' };

  const targetQuery = cleaned || rawTrimmed;

  // Phase 1 — indexed exact-match lookups on both collections in parallel.
  // This is the overwhelming common case (API traffic is ID lookups) and every
  // branch here resolves through an index. Regex fallback only runs when the
  // exact pass misses entirely, because case-insensitive regexes cannot use
  // indexes and would force a collection scan on every single API call.
  const exactCaseOr: any[] = [
    { caseNumber: targetQuery.toUpperCase() },
    { 'discordAccounts.discordId': targetQuery },
    { 'vrchatAccounts.vrchatUserId': targetQuery },
  ];
  const exactUserOr: any[] = [
    { id: targetQuery },
    { vrchatUserId: targetQuery },
    { 'vrchatAlts.vrchatUserId': targetQuery },
  ];
  const [banCaseExact, userExact] = await Promise.all([
    BanCase.findOne({ $or: exactCaseOr }).lean(),
    User.findOne({ $or: exactUserOr }),
  ]);

  let banCase = banCaseExact;
  let user = userExact;

  // Phase 2 — case-insensitive username fallback (COLLSCANs, but only on
  // lookups the indexed pass could not resolve, e.g. human-typed usernames).
  if (!banCase) {
    banCase = await BanCase.findOne({
      $or: [
        { caseNumber: targetQuery },
        { 'discordAccounts.username': new RegExp(`^${escapeRegex(targetQuery)}$`, 'i') },
        { 'vrchatAccounts.vrchatUsername': new RegExp(`^${escapeRegex(targetQuery)}$`, 'i') },
      ],
    }).lean();
  }
  if (!user) {
    user = await User.findOne({
      vrchatUsername: new RegExp(`^${escapeRegex(targetQuery)}$`, 'i'),
    });
  }

  if (!user && banCase) {
    const firstDiscord = banCase.discordAccounts?.find((account: any) => account?.discordId);
    if (firstDiscord) user = await User.findOne({ id: firstDiscord.discordId });

    if (!user) {
      const primaryVRChat = banCase.vrchatAccounts?.[0];
      const primaryDiscord = banCase.discordAccounts?.[0];
      const fallbackId = primaryDiscord?.discordId || primaryVRChat?.vrchatUserId || targetQuery;

      user = new User({
        id: fallbackId,
        username: primaryDiscord?.username || primaryVRChat?.vrchatUsername || fallbackId,
        isBanned: banCase.status === 'active',
        banReason: banCase.reason,
        banType: banCase.severity === 'temporary' ? 'temporary' : 'permanent',
        bannedBy: banCase.bannedBy || 'Administrator',
        bannedAt: banCase.createdAt || new Date(),
        vrchatUserId: primaryVRChat?.vrchatUserId || '',
        vrchatUsername: primaryVRChat?.vrchatUsername || '',
        vrchatAlts: (banCase.vrchatAccounts || []).slice(1).map((account: any) => ({
          vrchatUserId: account.vrchatUserId || '',
          vrchatUsername: account.vrchatUsername || '',
        })),
      });
    }
  }

  if (!user && targetQuery.startsWith('usr_')) {
    const report = await Report.findOne({
      $or: [
        { vrchatAccount: targetQuery },
        { vrchatAccount: new RegExp(escapeRegex(targetQuery), 'i') },
      ],
    }).lean();
    if (report?.targetUserId) user = await User.findOne({ id: report.targetUserId });
  }

  return { user, banCase, cleaned: targetQuery };
}