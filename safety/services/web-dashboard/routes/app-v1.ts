// ---------------------------------------------------------------------------
// PRIVATE App API v1 — /api/v1/app/*
//
// Dedicated backend for the BeSafe mobile/desktop application (besafe_app).
// Deliberately undocumented: not in the OpenAPI spec, not in APIDocs, not
// covered by the public v2 contract. Every route except /auth/login requires
// a dashboard account JWT — there is no anonymous surface at all.
//
// Design notes:
//   - Auth reuses the unified account system (Admin model, role user/mod/admin)
//   - Admin routes layer role checks on top — the app hides them client-side,
//     but authorization is enforced here, never in the UI
//   - VRChat linking is multi-account: primary id + vrchatAlts, completed
//     through the same bot-verified bio-code flow as the dashboard
// ---------------------------------------------------------------------------

import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cryptoNode from 'crypto';
import {
  Admin,
  User,
  Guild,
  SystemConfig,
  Report,
  Appeal,
  VerificationRequest,
  VRChatLinkRequest,
  BanCase,
  MaliciousDomain,
  Log,
  ApiKeyRequest,
  ApiKey,
  LinkCode,
  extractVRChatUserId,
  extractVRChatGroupId,
  parseVRChatAccountString,
  toHttpUrlOrEmpty,
} from '../../shared/models';
import { hashSecret } from '../../shared/crypto-utils';
import * as EmailTemplates from '../../../emailService';
import { serviceClient } from '../service-client';
import { findUserByQuery } from '../user-lookup';
import { getJwtSecret } from '../../shared/jwt-secret';
import { loginLimiter, submissionLimiter, verificationLimiter } from '../../shared/rate-limit';

const VRCHAT_LINK_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function generateLinkCode(len = 6): string {
  let out = '';
  for (let i = 0; i < len; i++) out += VRCHAT_LINK_CODE_ALPHABET[Math.floor(Math.random() * VRCHAT_LINK_CODE_ALPHABET.length)];
  return out;
}

function publicProfile(admin: any) {
  return {
    id: String(admin._id),
    username: admin.username,
    displayName: admin.displayName || '',
    email: admin.email || '',
    avatarUrl: admin.avatarUrl || '',
    role: admin.role || 'user',
    discordId: admin.discordId || null,
    discordUsername: admin.discordUsername || '',
    discordAlts: (admin.discordAlts || []).map((a: any) => ({
      discordId: a.discordId,
      discordUsername: a.discordUsername || '',
      linkedAt: a.linkedAt || null,
    })),
    isAgeVerified: !!admin.isAgeVerified,
    vrchatAgeVerified: !!admin.vrchatAgeVerified,
    ageVerifiedAt: admin.ageVerifiedAt || null,
    age: admin.dob ? Math.floor((Date.now() - new Date(admin.dob).getTime()) / (365.25 * 24 * 60 * 60 * 1000)) : null,
    vrchat: admin.vrchatUserId
      ? { vrchatUserId: admin.vrchatUserId, vrchatUsername: admin.vrchatUsername || '' }
      : null,
    vrchatAlts: (admin.vrchatAlts || []).map((a: any) => ({
      vrchatUserId: a.vrchatUserId,
      vrchatUsername: a.vrchatUsername || '',
      linkedAt: a.linkedAt || null,
    })),
    createdAt: admin.createdAt,
  };
}

function computeAge(dob: any): number | null {
  if (!dob) return null;
  const t = new Date(dob).getTime();
  if (!isFinite(t)) return null;
  return Math.floor((Date.now() - t) / (365.25 * 24 * 60 * 60 * 1000));
}

// Images ride inside messages as compressed base64 data URLs — same storage
// model as verification documents. Caps keep ticket documents far below the
// 16MB mongo ceiling: 4 images per message at ~3.5M chars each worst case.
const ATTACHMENT_MAX_COUNT = 4;
const ATTACHMENT_MAX_CHARS = 3_500_000;
function validateAttachments(input: any): { ok: boolean; list: string[]; error?: string } {
  if (input == null) return { ok: true, list: [] };
  if (!Array.isArray(input)) return { ok: false, list: [], error: 'attachments must be an array' };
  if (input.length > ATTACHMENT_MAX_COUNT) {
    return { ok: false, list: [], error: `Maximum ${ATTACHMENT_MAX_COUNT} images per message` };
  }
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string' || !/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(item)) {
      return { ok: false, list: [], error: 'Images must be base64 data URLs (png, jpeg, webp, or gif)' };
    }
    if (item.length > ATTACHMENT_MAX_CHARS) {
      return { ok: false, list: [], error: 'An image is too large — compress or crop it and try again' };
    }
    out.push(item);
  }
  return { ok: true, list: out };
}

function ticketMessages(ticket: any) {
  return (ticket.messages || []).map((m: any) => ({
    sender: m.sender,
    content: m.content,
    attachments: m.attachments || [],
    timestamp: m.timestamp,
  }));
}

export function registerAppV1Routes(app: express.Express, context: any) {
  const {
    authenticateToken,
    isAdmin,
    isModOrAdmin,
    checkAndAutoVerifyFromDiscord,
    notifyAdmins,
    sendMail,
    createOrUpdateBanCase,
    liftBanCase,
    recordUnbanAndUnbanUser,
  } = context;

  // -------------------------------------------------------------------------
  // AUTH — login is the single unauthenticated route in the namespace
  // -------------------------------------------------------------------------
  app.post('/api/v1/app/auth/login', loginLimiter, async (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (!username || !password) return res.status(400).json({ error: 'Username or email and password required' });

      const identifier = String(username).trim();
      const adminUser = await Admin.findOne(identifier.includes('@')
        ? { email: identifier.toLowerCase() }
        : { username: identifier });
      if (!adminUser) return res.status(401).json({ error: 'Invalid credentials' });

      const validPassword = await bcrypt.compare(password, adminUser.password);
      if (!validPassword) return res.status(401).json({ error: 'Invalid credentials' });

      if (adminUser.isBanned) {
        return res.status(403).json({
          error: `Your account has been blocked by an administrator.${adminUser.banReason ? ` Reason: ${adminUser.banReason}` : ''}`,
          isBanned: true,
        });
      }

      const token = jwt.sign({ id: adminUser._id, username: adminUser.username, role: adminUser.role }, getJwtSecret(), { expiresIn: '30d' });
      res.json({ token, user: publicProfile(adminUser) });
    } catch (e) {
      res.status(500).json({ error: 'Login failed' });
    }
  });

  // -------------------------------------------------------------------------
  // PROFILE
  // -------------------------------------------------------------------------
  app.get('/api/v1/app/me', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      // Age-verification status resolution mirrors the dashboard semantics
      let verificationStatus: 'none' | 'pending' | 'approved' | 'rejected' = 'none';
      let discordUserData: any = null;
      if (admin.discordId) {
        discordUserData = await User.findOne({ id: admin.discordId }).lean().catch(() => null);
      }
      if (admin.isAgeVerified || discordUserData?.isAgeVerified) {
        verificationStatus = 'approved';
      } else {
        const pendingReq = await VerificationRequest.findOne({
          $or: [
            { userId: admin._id.toString() },
            ...(admin.discordId ? [{ userId: admin.discordId }] : []),
            { username: admin.username },
          ],
          status: 'pending',
        }).lean().catch(() => null);
        if (pendingReq) {
          verificationStatus = 'pending';
        } else {
          const rejectedReq = await VerificationRequest.findOne({
            $or: [
              { userId: admin._id.toString() },
              ...(admin.discordId ? [{ userId: admin.discordId }] : []),
            ],
            status: 'rejected',
          }).sort({ updatedAt: -1 }).lean().catch(() => null);
          if (rejectedReq) verificationStatus = 'rejected';
        }
      }

      res.json({
        user: publicProfile(admin),
        verificationStatus,
        reputation: discordUserData?.reputation ?? 0,
        isBannedNetwork: !!discordUserData?.isBanned,
        banReason: discordUserData?.banReason || '',
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load profile' });
    }
  });

  // -------------------------------------------------------------------------
  // LOOKUP — the core network safety check, authenticated-only here
  // -------------------------------------------------------------------------
  app.get('/api/v1/app/lookup/:query', authenticateToken, async (req: any, res) => {
    try {
      const q = String(req.params.query || '').trim();
      if (!q) return res.status(400).json({ error: 'Query required' });

      const { user: foundUser, banCase } = await findUserByQuery(q).catch(() => ({ user: null, banCase: null } as any));

      if (!foundUser && !banCase) {
        // Unknown to the network — still resolve VRChat display names so the
        // app can show *something* for valid usr_ ids.
        let vrchatUsername: string | null = null;
        const extracted = extractVRChatUserId(q);
        if (extracted.startsWith('usr_')) {
          vrchatUsername = await serviceClient.fetchVRChatDisplayName(extracted).catch(() => null);
        }
        return res.json({
          found: false,
          query: q,
          vrchatUserId: extracted.startsWith('usr_') ? extracted : null,
          vrchatUsername,
        });
      }

      const evidence: string[] = [];
      if (banCase?.evidence) {
        for (const ev of banCase.evidence.slice(0, 20)) {
          if (ev?.url) evidence.push(ev.url);
          else if (typeof ev === 'string') evidence.push(ev);
        }
      }

      res.json({
        found: true,
        query: q,
        user: foundUser ? {
          discordId: foundUser.id,
          username: foundUser.username || '',
          displayName: foundUser.displayName || '',
          vrchatUserId: foundUser.vrchatUserId || '',
          vrchatUsername: foundUser.vrchatUsername || '',
          vrchatAlts: (foundUser.vrchatAlts || []).map((a: any) => ({ vrchatUserId: a.vrchatUserId, vrchatUsername: a.vrchatUsername || '' })),
          isBanned: !!foundUser.isBanned,
          banReason: foundUser.banReason || '',
          isDangerous: !!foundUser.isDangerous,
          isTrusted: !!foundUser.isTrusted,
          isAgeVerified: !!foundUser.isAgeVerified,
          // Exact ages are PII — public lookup exposes only the actionable
          // classification. Staff see the exact age in the admin user panel.
          ageGroup: (() => {
            const age = computeAge(foundUser.dob);
            if (age != null) return age >= 18 ? 'adult' : 'minor';
            return foundUser.isAgeVerified ? 'adult' : null;
          })(),
          reputation: foundUser.reputation ?? 0,
          trustIndex: foundUser.trustIndex ?? null,
        } : null,
        banCase: banCase ? {
          caseNumber: banCase.caseNumber,
          title: banCase.title || '',
          reason: banCase.reason || '',
          status: banCase.status,
          createdAt: banCase.createdAt,
          discordAccounts: (banCase.discordAccounts || []).map((a: any) => ({ discordId: a.discordId, username: a.username || '' })),
          vrchatAccounts: (banCase.vrchatAccounts || []).map((a: any) => ({ vrchatUserId: a.vrchatUserId, vrchatUsername: a.vrchatUsername || '' })),
          evidence,
        } : null,
      });
    } catch (e) {
      res.status(500).json({ error: 'Lookup failed' });
    }
  });

  // -------------------------------------------------------------------------
  // REPORTS — submit + track own, with staff message threading
  // -------------------------------------------------------------------------
  app.get('/api/v1/app/reports', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id).select('email discordId username').lean();
      const reports = await Report.find({
        $or: [
          { reporterEmail: admin?.email || '__none__' },
          ...(admin?.discordId ? [{ reporterUserId: admin.discordId }] : []),
          { reporterUserId: String(req.user.id) },
        ],
      }).sort({ createdAt: -1 }).limit(100).lean();
      res.json({
        reports: reports.map((r: any) => ({
          id: String(r._id),
          targetUserId: r.targetUserId,
          targetDisplayName: r.targetDisplayName || '',
          reason: r.reason,
          status: r.status,
          vrchatAccount: r.vrchatAccount || '',
          evidenceLinks: r.evidenceLinks || [],
          messageCount: (r.messages || []).length,
          createdAt: r.createdAt,
        })),
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load reports' });
    }
  });

  app.post('/api/v1/app/reports', authenticateToken, submissionLimiter, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const { targetUserId, targetDisplayName, reason, evidenceLinks, vrchatAccount } = req.body || {};
      if (!targetUserId || !reason) {
        return res.status(400).json({ error: 'targetUserId and reason are required' });
      }
      if (String(reason).trim().length < 10) {
        return res.status(400).json({ error: 'Please describe the incident in at least 10 characters.' });
      }

      const links = Array.isArray(evidenceLinks) ? evidenceLinks.filter((l: any) => typeof l === 'string' && l.startsWith('http')).slice(0, 10) : [];

      const report = new Report({
        targetUserId: String(targetUserId).trim(),
        targetDisplayName: String(targetDisplayName || '').trim(),
        reporterUserId: admin.discordId || String(admin._id),
        reporterEmail: admin.email || '',
        reason: String(reason).trim(),
        evidenceLinks: links,
        vrchatAccount: String(vrchatAccount || '').trim(),
        status: 'pending',
      });
      await report.save();

      void notifyAdmins('New Report (App)', `Report against ${report.targetUserId} submitted by ${admin.username} via the app.\n${report.reason.slice(0, 300)}`).catch(() => null);

      res.status(201).json({ success: true, id: String(report._id), status: report.status });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit report' });
    }
  });

  app.get('/api/v1/app/reports/:id', authenticateToken, async (req: any, res) => {
    try {
      const report = await Report.findById(req.params.id).lean();
      if (!report) return res.status(404).json({ error: 'Report not found' });
      const admin = await Admin.findById(req.user.id).select('email discordId role').lean();
      const isOwner = report.reporterEmail === admin?.email
        || (admin?.discordId && report.reporterUserId === admin.discordId)
        || report.reporterUserId === String(req.user.id);
      const isStaff = admin?.role === 'admin' || admin?.role === 'moderator';
      if (!isOwner && !isStaff) return res.status(403).json({ error: 'Not your report' });

      res.json({
        id: String(report._id),
        targetUserId: report.targetUserId,
        targetDisplayName: report.targetDisplayName || '',
        reason: report.reason,
        status: report.status,
        claimedBy: report.claimedBy || null,
        vrchatAccount: report.vrchatAccount || '',
        evidenceLinks: report.evidenceLinks || [],
        messages: ticketMessages(report),
        createdAt: report.createdAt,
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load report' });
    }
  });

  app.post('/api/v1/app/reports/:id/reply', authenticateToken, async (req: any, res) => {
    try {
      const { content, attachments } = req.body || {};
      const att = validateAttachments(attachments);
      if (!att.ok) return res.status(400).json({ error: att.error });
      if ((!content || !String(content).trim()) && att.list.length === 0) {
        return res.status(400).json({ error: 'Message content or an image required' });
      }

      const report = await Report.findById(req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found' });
      const admin = await Admin.findById(req.user.id).select('email discordId').lean();
      const isOwner = report.reporterEmail === admin?.email
        || (admin?.discordId && report.reporterUserId === admin.discordId)
        || report.reporterUserId === String(req.user.id);
      if (!isOwner) return res.status(403).json({ error: 'Not your report' });

      report.messages.push({ sender: 'user', content: String(content || '').trim().slice(0, 4000), attachments: att.list, timestamp: new Date() } as any);
      await report.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to send reply' });
    }
  });

  // -------------------------------------------------------------------------
  // APPEALS — same shape as reports
  // -------------------------------------------------------------------------
  app.get('/api/v1/app/appeals', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id).select('email discordId').lean();
      const appeals = await Appeal.find({
        $or: [
          { email: admin?.email || '__none__' },
          ...(admin?.discordId ? [{ userId: admin.discordId }] : []),
          { userId: String(req.user.id) },
        ],
      }).sort({ createdAt: -1 }).limit(100).lean();
      res.json({
        appeals: appeals.map((a: any) => ({
          id: String(a._id),
          userId: a.userId,
          reason: a.reason,
          status: a.status,
          adminNotes: a.adminNotes || '',
          vrchatAccount: a.vrchatAccount || '',
          messageCount: (a.messages || []).length,
          createdAt: a.createdAt,
        })),
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load appeals' });
    }
  });

  app.post('/api/v1/app/appeals', authenticateToken, submissionLimiter, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const { reason, vrchatAccount } = req.body || {};
      if (!reason || String(reason).trim().length < 10) {
        return res.status(400).json({ error: 'Please explain your appeal in at least 10 characters.' });
      }

      const userId = admin.discordId || String(admin._id);
      const existing = await Appeal.findOne({ userId, status: { $in: ['pending', 'claimed'] } }).lean();
      if (existing) {
        return res.status(409).json({ error: 'You already have an open appeal — reply to it instead of opening another.', id: String(existing._id) });
      }

      const appeal = new Appeal({
        userId,
        email: admin.email || '',
        reason: String(reason).trim(),
        vrchatAccount: String(vrchatAccount || '').trim(),
        status: 'pending',
      });
      await appeal.save();

      void notifyAdmins('New Appeal (App)', `Appeal from ${admin.username} (${userId}) via the app.\n${appeal.reason.slice(0, 300)}`).catch(() => null);

      res.status(201).json({ success: true, id: String(appeal._id), status: appeal.status });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit appeal' });
    }
  });

  app.get('/api/v1/app/appeals/:id', authenticateToken, async (req: any, res) => {
    try {
      const appeal = await Appeal.findById(req.params.id).lean();
      if (!appeal) return res.status(404).json({ error: 'Appeal not found' });
      const admin = await Admin.findById(req.user.id).select('email discordId role').lean();
      const isOwner = appeal.email === admin?.email
        || (admin?.discordId && appeal.userId === admin.discordId)
        || appeal.userId === String(req.user.id);
      const isStaff = admin?.role === 'admin' || admin?.role === 'moderator';
      if (!isOwner && !isStaff) return res.status(403).json({ error: 'Not your appeal' });

      res.json({
        id: String(appeal._id),
        userId: appeal.userId,
        reason: appeal.reason,
        status: appeal.status,
        claimedBy: appeal.claimedBy || null,
        adminNotes: appeal.adminNotes || '',
        vrchatAccount: appeal.vrchatAccount || '',
        messages: ticketMessages(appeal),
        createdAt: appeal.createdAt,
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load appeal' });
    }
  });

  app.post('/api/v1/app/appeals/:id/reply', authenticateToken, async (req: any, res) => {
    try {
      const { content, attachments } = req.body || {};
      const att = validateAttachments(attachments);
      if (!att.ok) return res.status(400).json({ error: att.error });
      if ((!content || !String(content).trim()) && att.list.length === 0) {
        return res.status(400).json({ error: 'Message content or an image required' });
      }

      const appeal = await Appeal.findById(req.params.id);
      if (!appeal) return res.status(404).json({ error: 'Appeal not found' });
      const admin = await Admin.findById(req.user.id).select('email discordId').lean();
      const isOwner = appeal.email === admin?.email
        || (admin?.discordId && appeal.userId === admin.discordId)
        || appeal.userId === String(req.user.id);
      if (!isOwner) return res.status(403).json({ error: 'Not your appeal' });

      appeal.messages.push({ sender: 'user', content: String(content || '').trim().slice(0, 4000), attachments: att.list, timestamp: new Date() } as any);
      await appeal.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to send reply' });
    }
  });

  // -------------------------------------------------------------------------
  // AGE VERIFICATION
  // -------------------------------------------------------------------------
  app.post('/api/v1/app/age-verify', authenticateToken, verificationLimiter, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const { idPhoto, facePhoto, dob } = req.body || {};

      // Auto-verify path — same email-match logic as the dashboard flow
      if (admin.email || admin.discordId) {
        const autoMatch = await checkAndAutoVerifyFromDiscord({
          email: admin.email || undefined,
          adminId: admin._id,
          discordId: admin.discordId || undefined,
        });
        if (autoMatch) {
          admin.isAgeVerified = true;
          admin.dob = autoMatch.dob;
          admin.ageVerifiedAt = autoMatch.ageVerifiedAt;
          if (autoMatch.discordId && !admin.discordId) admin.discordId = autoMatch.discordId;
          await admin.save();
          return res.json({ success: true, autoVerified: true, message: 'Instant verification — your account matches an already-verified Discord user.' });
        }
      }

      if (!idPhoto || !facePhoto || !dob) {
        return res.status(400).json({ error: 'ID document photo, face selfie, and date of birth are required.' });
      }

      const userId = admin.discordId || String(admin._id);
      const existing = await VerificationRequest.findOne({
        $or: [{ userId, status: 'pending' }, { username: admin.username, status: 'pending' }],
      }).lean();
      if (existing) {
        return res.status(409).json({ error: 'An age verification request is already pending review.' });
      }

      const request = new VerificationRequest({
        userId,
        username: admin.displayName || admin.username || '',
        email: (admin.email || '').toLowerCase(),
        source: 'app',
        idPhoto,
        facePhoto,
        dob: new Date(dob),
      });
      await request.save();

      void notifyAdmins('New Age Verification Request', `${admin.username} submitted verification documents via the app.`).catch(() => null);

      res.status(201).json({ success: true, message: 'Documents submitted — staff will review your request.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit verification' });
    }
  });

  app.get('/api/v1/app/age-verify/status', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id).select('discordId username isAgeVerified ageVerifiedAt').lean();
      if (!admin) return res.status(404).json({ error: 'User not found' });
      if (admin.isAgeVerified) {
        return res.json({ status: 'approved', ageVerifiedAt: admin.ageVerifiedAt || null });
      }
      const ids = [String(req.user.id), ...(admin.discordId ? [admin.discordId] : [])];
      const pending = await VerificationRequest.findOne({ userId: { $in: ids }, status: 'pending' }).lean();
      if (pending) return res.json({ status: 'pending', submittedAt: pending.createdAt });
      const rejected = await VerificationRequest.findOne({ userId: { $in: ids }, status: 'rejected' }).sort({ updatedAt: -1 }).lean();
      if (rejected) return res.json({ status: 'rejected', adminNotes: (rejected as any).adminNotes || '' });
      res.json({ status: 'none' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load status' });
    }
  });

  // -------------------------------------------------------------------------
  // ACCOUNT LINKING — multi-VRChat + discord
  // -------------------------------------------------------------------------
  app.post('/api/v1/app/accounts/vrchat/link', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const { vrchatUserId, vrchatUsername } = req.body || {};
      if (!vrchatUserId && !vrchatUsername) {
        return res.status(400).json({ error: 'VRChat username, user ID, or profile URL is required' });
      }

      // Resolve to a usr_ id — accepts profile links too
      let resolvedId = extractVRChatUserId(String(vrchatUserId || vrchatUsername || ''));
      let resolvedName = String(vrchatUsername || '').trim();
      if (!resolvedId.startsWith('usr_')) {
        const resolved = await serviceClient.resolveVRChatUserBySearch(resolvedId || resolvedName).catch(() => null);
        if (resolved?.vrchatUserId) {
          resolvedId = resolved.vrchatUserId;
          resolvedName = resolved.vrchatUsername || resolvedName;
        }
      }
      if (!resolvedId.startsWith('usr_')) {
        return res.status(404).json({ error: 'Could not find that VRChat user. Check the spelling or use their usr_... ID.' });
      }

      // Already linked as primary or alt?
      const alreadyPrimary = admin.vrchatUserId === resolvedId;
      const alreadyAlt = (admin.vrchatAlts || []).some((a: any) => a?.vrchatUserId === resolvedId);
      if (alreadyPrimary || alreadyAlt) {
        return res.status(409).json({ error: 'That VRChat account is already linked to your account.' });
      }

      // Owned by someone else? (checked across both stores, primary + alts)
      const claim = await Admin.findOne({
        $or: [{ vrchatUserId: resolvedId }, { 'vrchatAlts.vrchatUserId': resolvedId }],
        _id: { $ne: admin._id },
      }).select('username').lean();
      if (claim) {
        return res.status(409).json({ error: 'That VRChat account is already linked to a different BeSafe account.' });
      }

      // One active request at a time — supersede any stale pending one
      await VRChatLinkRequest.updateMany(
        { status: 'pending', adminId: String(admin._id) },
        { $set: { status: 'cancelled', updatedAt: new Date() } },
      ).catch(() => null);

      const linkReq = await VRChatLinkRequest.create({
        discordUserId: String(admin.discordId || '').trim(),
        adminId: String(admin._id),
        vrchatUserId: resolvedId,
        vrchatUsername: resolvedName,
        code: generateLinkCode(),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      });

      const fr = await serviceClient.sendVRChatFriendRequest(resolvedId).catch(() => null);

      res.status(201).json({
        success: true,
        requestId: String(linkReq._id),
        code: linkReq.code,
        vrchatUserId: resolvedId,
        vrchatUsername: resolvedName || linkReq.vrchatUsername,
        friendRequestSent: fr?.sent === true || fr?.alreadyRequested === true || fr?.alreadyFriends === true,
        expiresAt: linkReq.expiresAt,
        message: 'Accept the BeSafe bot friend request in VRChat, add the code to your bio, then tap verify.',
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to start VRChat link' });
    }
  });

  app.post('/api/v1/app/accounts/vrchat/verify', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const { requestId } = req.body || {};
      const result = await serviceClient.completeVRChatLink({
        requestId: requestId || undefined,
        adminId: String(admin._id),
        discordUserId: String(admin.discordId || '') || undefined,
      });

      if (result?.success) {
        const updated = await Admin.findById(req.user.id);
        return res.json({
          success: true,
          user: publicProfile(updated),
          ageVerified: result.ageVerified === true,
          message: result.message || 'VRChat account linked!',
        });
      }
      res.status(400).json({
        success: false,
        reason: result?.reason,
        error: result?.message || 'Verification failed',
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to verify VRChat link' });
    }
  });

  app.delete('/api/v1/app/accounts/vrchat/:vrchatUserId', authenticateToken, async (req: any, res) => {
    try {
      const target = extractVRChatUserId(String(req.params.vrchatUserId || ''));
      if (!target.startsWith('usr_')) return res.status(400).json({ error: 'Invalid VRChat user id' });

      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const isPrimary = admin.vrchatUserId === target;
      const isAlt = (admin.vrchatAlts || []).some((a: any) => a?.vrchatUserId === target);
      if (!isPrimary && !isAlt) return res.status(404).json({ error: 'That account is not linked to you' });

      if (isPrimary) {
        // Promote the newest alt to primary so the account never ends up
        // vrchat-less-but-with-alts — a state nothing else in the system expects.
        const alts = [...(admin.vrchatAlts || [])];
        const promoted: any = alts.pop() || null;
        admin.vrchatUserId = promoted?.vrchatUserId || '';
        admin.vrchatUsername = promoted?.vrchatUsername || '';
        admin.vrchatAlts = alts as any;
        if (!promoted) admin.vrchatAgeVerified = false;
      } else {
        admin.vrchatAlts = (admin.vrchatAlts || []).filter((a: any) => a?.vrchatUserId !== target) as any;
      }
      await admin.save();

      // Mirror onto the discord user record — best effort
      if (admin.discordId) {
        if (isPrimary) {
          await User.findOneAndUpdate(
            { id: admin.discordId },
            {
              $set: {
                vrchatUserId: admin.vrchatUserId || '',
                vrchatUsername: admin.vrchatUsername || '',
                vrchatAlts: admin.vrchatAlts || [],
                updatedAt: new Date(),
              },
            },
          ).catch(() => null);
        } else {
          await User.findOneAndUpdate(
            { id: admin.discordId },
            { $pull: { vrchatAlts: { vrchatUserId: target } }, $set: { updatedAt: new Date() } },
          ).catch(() => null);
        }
      }

      res.json({ success: true, user: publicProfile(admin) });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unlink VRChat account' });
    }
  });

  app.post('/api/v1/app/accounts/discord/code', authenticateToken, async (req: any, res) => {
    try {
      const code = generateLinkCode(8);
      await LinkCode.findOneAndUpdate(
        { adminId: String(req.user.id) },
        { $set: { code, adminId: String(req.user.id), createdAt: new Date() } },
        { upsert: true },
      );
      res.json({ success: true, code, expiresInSeconds: 600, instructions: 'Run /link <code> with the BeSafe Discord bot within 10 minutes.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to generate link code' });
    }
  });

  async function unlinkDiscordAccount(adminId: string, discordId: string | null) {
    const admin = await Admin.findById(adminId).select('discordId discordAlts').catch(() => null);
    if (!admin) return { ok: false as const, status: 404, error: 'User not found' };

    const primary = String((admin as any).discordId || '');
    const target = discordId ? String(discordId) : primary;
    if (!target) return { ok: false as const, status: 400, error: 'No Discord account linked' };

    if (target === primary) {
      // Promote the oldest alt so the account keeps a primary discord identity
      const alts = Array.isArray((admin as any).discordAlts) ? (admin as any).discordAlts : [];
      const next = alts[0];
      if (next?.discordId) {
        await Admin.findByIdAndUpdate(adminId, {
          $set: { discordId: String(next.discordId), discordUsername: next.discordUsername || '', updatedAt: new Date() },
          $pull: { discordAlts: { discordId: String(next.discordId) } } as any,
        }).catch(() => null);
      } else {
        await Admin.findByIdAndUpdate(adminId, {
          $unset: { discordId: 1, discordUsername: 1 },
          $set: { updatedAt: new Date() },
        }).catch(() => null);
      }
      return { ok: true as const, removed: target, promoted: next?.discordId ? String(next.discordId) : null };
    }

    const before = (Array.isArray((admin as any).discordAlts) ? (admin as any).discordAlts : []).length;
    await Admin.findByIdAndUpdate(adminId, {
      $pull: { discordAlts: { discordId: target } } as any,
      $set: { updatedAt: new Date() },
    }).catch(() => null);
    const after = await Admin.findById(adminId).select('discordAlts').lean().catch(() => null);
    const remaining = Array.isArray((after as any)?.discordAlts) ? (after as any).discordAlts.length : before;
    if (remaining === before) return { ok: false as const, status: 404, error: 'That Discord account is not linked' };
    return { ok: true as const, removed: target, promoted: null };
  }

  app.delete('/api/v1/app/accounts/discord', authenticateToken, async (req: any, res) => {
    try {
      const result = await unlinkDiscordAccount(String(req.user.id), null);
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ success: true, user: publicProfile(await Admin.findById(req.user.id)) });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unlink Discord' });
    }
  });

  app.delete('/api/v1/app/accounts/discord/:discordId', authenticateToken, async (req: any, res) => {
    try {
      const result = await unlinkDiscordAccount(String(req.user.id), String(req.params.discordId || ''));
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ success: true, user: publicProfile(await Admin.findById(req.user.id)) });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unlink Discord' });
    }
  });

  // -------------------------------------------------------------------------
  // SCAM LINKS — authed users submit + check (mirrors v2 partner semantics)
  // -------------------------------------------------------------------------
  app.post('/api/v1/app/scam/submit', authenticateToken, submissionLimiter, async (req: any, res) => {
    try {
      const { domains, reason } = req.body || {};
      if (!Array.isArray(domains) || domains.length === 0) {
        return res.status(400).json({ error: 'domains array required' });
      }
      if (domains.length > 50) return res.status(400).json({ error: 'Maximum 50 domains per submission' });
      if (!reason || String(reason).trim().length < 3) {
        return res.status(400).json({ error: 'A reason is required — it ships with the blocklist entry' });
      }

      const results = { submitted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ input: string; error: string }> };
      for (const raw of domains.slice(0, 50)) {
        try {
          let host = String(raw || '').trim().toLowerCase();
          host = host.replace(/^https?:\/\//, '').split(/[/?#]/)[0].split(':')[0];
          host = host.replace(/[​‌‍⁠﻿]/g, '');
          if (!/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || host.length > 253) {
            results.rejected.push({ input: String(raw).slice(0, 100), error: 'Not a valid domain' });
            continue;
          }
          const existing = await MaliciousDomain.findOne({ domain: host }).select('_id').lean();
          if (existing) {
            results.duplicates.push(host);
            continue;
          }
          await new MaliciousDomain({
            domain: host,
            reason: String(reason).trim().slice(0, 500),
            addedBy: (req as any).user?.username || 'app-user',
          }).save();
          results.submitted.push(host);
        } catch (e: any) {
          if (e?.code === 11000) results.duplicates.push(String(raw));
          else results.rejected.push({ input: String(raw).slice(0, 100), error: 'Submission failed' });
        }
      }

      if (results.submitted.length > 0) {
        await new Log({
          action: 'APP_SCAM_DOMAINS_ADDED',
          adminId: (req as any).user?.username || 'app-user',
          targetId: results.submitted.join(',').slice(0, 200),
          details: `App submission of ${results.submitted.length} scam domain(s): ${String(reason).slice(0, 200)}`,
        }).save().catch(() => null);
      }

      res.status(results.submitted.length > 0 ? 201 : 200).json({ success: true, ...results });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit scam domains' });
    }
  });

  app.post('/api/v1/app/scam/check', authenticateToken, async (req: any, res) => {
    try {
      const { links, text } = req.body || {};
      if (!Array.isArray(links) && typeof text !== 'string') {
        return res.status(400).json({ error: 'Provide links array or text string' });
      }

      const rows = await MaliciousDomain.find().select('domain reason createdAt').lean();
      const verdict = (host: string) => {
        const h = host.toLowerCase();
        for (const row of rows) {
          const d = (row as any).domain.toLowerCase();
          if (h === d) return { blocked: true, matchedDomain: (row as any).domain, matchType: 'exact', reason: (row as any).reason || '' };
          if (h.endsWith('.' + d)) return { blocked: true, matchedDomain: (row as any).domain, matchType: 'subdomain', reason: (row as any).reason || '' };
        }
        return { blocked: false };
      };
      const extractHost = (input: string): string | null => {
        let h = input.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#\s]/)[0].split(':')[0];
        h = h.replace(/[​‌‍⁠﻿]/g, '');
        return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
      };

      if (Array.isArray(links)) {
        if (links.length > 100) return res.status(400).json({ error: 'Maximum 100 links per check' });
        const results = links.slice(0, 100).map((raw: any) => {
          const host = extractHost(String(raw || ''));
          if (!host) return { input: String(raw).slice(0, 200), isBlocked: false, error: 'unparseable' };
          const v = verdict(host);
          return { input: String(raw).slice(0, 200), host, isBlocked: v.blocked, matchedDomain: v.matchedDomain, matchType: v.matchType, reason: v.reason };
        });
        return res.json({ results, blockedCount: results.filter((r: any) => r.isBlocked).length });
      }

      // text mode — extract every host-like token
      const hosts = new Set<string>();
      const tokenRe = /(?:https?:\/\/)?([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+)/gi;
      const cleaned = String(text).replace(/[​‌‍⁠﻿]/g, '');
      let m: RegExpExecArray | null;
      while ((m = tokenRe.exec(cleaned)) !== null) {
        const h = extractHost(m[1]);
        if (h) hosts.add(h);
        if (hosts.size >= 100) break;
      }
      const matches = [...hosts].map((h) => ({ host: h, ...verdict(h) })).filter((r) => r.blocked);
      res.json({ isBlocked: matches.length > 0, hostsScanned: hosts.size, matches });
    } catch (e) {
      res.status(500).json({ error: 'Failed to check links' });
    }
  });

  // =========================================================================
  // ADMIN — everything below requires mod/admin role, enforced server-side
  // =========================================================================

  // -------------------------------------------------------------------------
  // GUILDS — server owners manage their own guild settings.
  // Mirrors the dashboard routes in integrations.ts — same ownership rule
  // (ownerId match, admin role sees all), same allowlist, same side effects.
  // Keep the two implementations in sync when the allowlist changes.
  // -------------------------------------------------------------------------
  const GUILD_SETTINGS_ALLOWLIST = new Set([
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
  ]);

  function guildSummary(g: any) {
    return {
      id: g.id,
      name: g.name || '',
      ownerId: g.ownerId || '',
      settings: g.settings || {},
      updatedAt: g.updatedAt || null,
    };
  }

  app.get('/api/v1/app/guilds', authenticateToken, async (req: any, res) => {
    try {
      const adminUser = await Admin.findById(req.user.id).select('discordId discordAlts role').lean();
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const ownerIds = [
        (adminUser as any).discordId,
        ...(((adminUser as any).discordAlts || []) as any[]).map(a => a?.discordId)
      ].filter(Boolean).map(String);

      let guilds: any[] = [];
      if (adminUser.role === 'admin') {
        guilds = await Guild.find().lean();
      } else if (ownerIds.length > 0) {
        guilds = await Guild.find({ ownerId: { $in: ownerIds } }).lean();
      }
      res.json({ guilds: guilds.map(guildSummary) });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load servers' });
    }
  });

  app.post('/api/v1/app/guilds/:guildId/settings', authenticateToken, async (req: any, res) => {
    try {
      const { settings } = req.body || {};
      const adminUser = await Admin.findById(req.user.id).select('discordId discordAlts role').lean();
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: String(req.params.guildId) });
      if (!guild) return res.status(404).json({ error: 'Server not found' });
      const ownerIds = [
        (adminUser as any).discordId,
        ...(((adminUser as any).discordAlts || []) as any[]).map(a => a?.discordId)
      ].filter(Boolean).map(String);
      if (adminUser.role !== 'admin' && !ownerIds.includes(String(guild.ownerId))) {
        return res.status(403).json({ error: 'Only the server owner can change these settings' });
      }

      const oldGroupId = (guild.settings as any)?.vrchatGroupId;
      const oldBotEnabled = (guild.settings as any)?.vrchatBotEnabled;

      const cleanedSettings: any = {};
      if (settings && typeof settings === 'object') {
        for (const key of Object.keys(settings)) {
          if (GUILD_SETTINGS_ALLOWLIST.has(key)) cleanedSettings[key] = settings[key];
        }
      }
      if (Object.keys(cleanedSettings).length === 0) {
        return res.status(400).json({ error: 'No valid settings keys supplied' });
      }
      if (cleanedSettings.vrchatGroupId) {
        cleanedSettings.vrchatGroupId = extractVRChatGroupId(cleanedSettings.vrchatGroupId);
      }

      guild.settings = { ...(guild.settings as any), ...cleanedSettings };
      guild.updatedAt = new Date();
      await guild.save();

      // Side effects identical to the dashboard route — bot assignment when a
      // group is newly linked/enabled, orphan cleanup, custom-bot sync.
      const config = await SystemConfig.findOne({ id: 'main' }).lean();
      if (config && (config as any).vrchatBotEnabled) {
        const gs: any = guild.settings;
        if (gs?.vrchatBotEnabled && gs?.vrchatGroupId && gs.vrchatGroupId.trim()) {
          const newGroupId = gs.vrchatGroupId.trim();
          if (newGroupId !== oldGroupId || !oldBotEnabled) {
            try {
              await serviceClient.assignVRChatGroup(newGroupId);
            } catch (allocErr: any) {
              console.error('[VRChat Bot Settings] Failed to allocate bot for group:', allocErr?.message);
            }
          }
        }
        if (oldGroupId && oldGroupId.trim() && oldGroupId.trim() !== gs?.vrchatGroupId?.trim()) {
          await serviceClient.leaveVRChatGroupIfOrphaned(oldGroupId).catch(() => null);
        }
      }
      await serviceClient.syncDiscordCustomBot(guild).catch(() => null);

      res.json({ success: true, guild: guildSummary(guild.toObject ? guild.toObject() : guild) });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update settings' });
    }
  });

  app.get('/api/v1/app/admin/stats', authenticateToken, isModOrAdmin, async (_req, res) => {
    try {
      const [users, banned, banCases, pendingReports, pendingAppeals, pendingVerifications, scamDomains, keys] = await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ isBanned: true }),
        BanCase.countDocuments({ status: 'active' }),
        Report.countDocuments({ status: { $in: ['pending', 'claimed'] } }),
        Appeal.countDocuments({ status: { $in: ['pending', 'claimed'] } }),
        VerificationRequest.countDocuments({ status: 'pending' }),
        MaliciousDomain.countDocuments({}),
        ApiKey.countDocuments({ isRevoked: { $ne: true } }),
      ]);
      res.json({ users, banned, activeBanCases: banCases, openReports: pendingReports, openAppeals: pendingAppeals, pendingVerifications, scamDomains, activeApiKeys: keys });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load stats' });
    }
  });

  // --- Reports queue ---
  app.get('/api/v1/app/admin/reports', authenticateToken, isModOrAdmin, async (req, res) => {
    try {
      const status = ['pending', 'claimed', 'reviewed', 'dismissed'].includes(String(req.query.status)) ? String(req.query.status) : null;
      const query: any = status ? { status } : { status: { $in: ['pending', 'claimed'] } };
      const reports = await Report.find(query).sort({ createdAt: -1 }).limit(200).lean();
      res.json({
        reports: reports.map((r: any) => ({
          id: String(r._id),
          targetUserId: r.targetUserId,
          targetDisplayName: r.targetDisplayName || '',
          reporterUserId: r.reporterUserId,
          reason: r.reason,
          status: r.status,
          claimedBy: r.claimedBy || null,
          vrchatAccount: r.vrchatAccount || '',
          evidenceLinks: r.evidenceLinks || [],
          messageCount: (r.messages || []).length,
          createdAt: r.createdAt,
        })),
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load reports' });
    }
  });

  app.post('/api/v1/app/admin/reports/:id/claim', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const report = await Report.findById(req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found' });
      if (report.claimedBy && report.claimedBy !== req.user.username) {
        return res.status(409).json({ error: `Already claimed by ${report.claimedBy}` });
      }
      report.claimedBy = req.user.username;
      report.claimedAt = new Date();
      if (report.status === 'pending') report.status = 'claimed';
      await report.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to claim report' });
    }
  });

  // Unclaim — the claimer releases their own claim; admin role can release anyone's.
  app.post('/api/v1/app/admin/reports/:id/unclaim', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const report = await Report.findById(req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found' });
      if (!report.claimedBy) return res.status(400).json({ error: 'Report is not claimed' });
      const isClaimer = report.claimedBy === req.user.username;
      if (!isClaimer && req.user.role !== 'admin') {
        return res.status(403).json({ error: `Only the claimer (${report.claimedBy}) or an admin can unclaim this report` });
      }
      report.claimedBy = null;
      report.claimedAt = undefined;
      if (report.status === 'claimed') report.status = 'pending';
      await report.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unclaim report' });
    }
  });

  app.post('/api/v1/app/admin/reports/:id/message', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const { content, attachments } = req.body || {};
      const att = validateAttachments(attachments);
      if (!att.ok) return res.status(400).json({ error: att.error });
      if ((!content || !String(content).trim()) && att.list.length === 0) {
        return res.status(400).json({ error: 'Message content or an image required' });
      }
      const report = await Report.findById(req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found' });
      report.messages.push({ sender: 'admin', content: String(content || '').trim().slice(0, 4000), attachments: att.list, timestamp: new Date() } as any);
      await report.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to send message' });
    }
  });

  // Approve → the report becomes a real network ban through the case system.
  // Faithful compact port of the dashboard action — same helpers, same effects.
  app.post('/api/v1/app/admin/reports/:id/action', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const { status, adminNotes } = req.body || {};
      if (!['reviewed', 'dismissed'].includes(status)) {
        return res.status(400).json({ error: 'status must be reviewed or dismissed' });
      }
      const report = await Report.findById(req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found' });

      // This endpoint MUST mirror the web dashboard workflow in public.ts —
      // same evidence aggregation, same VRChat resolution, same reporter
      // notifications. The two surfaces act on the same queues, so divergence
      // means enforcement silently half-fires depending on which screen the
      // moderator happened to use.
      if (status === 'reviewed') {
        // 1. Aggregate evidence across every report filed against this subject
        const allReports = await Report.find({ targetUserId: report.targetUserId });
        const aggregatedEvidence = allReports
          .flatMap((r) => r.evidenceLinks || [])
          .filter((e) => e?.startsWith('http'));

        // 2. Parse linked VRChat accounts across all reports, then RESOLVE
        // username-only entries to usr_ ids — without this the ban case helper
        // drops them and VRChat enforcement silently never happens.
        const vrchatAccountsToBan: Array<{ vrchatUserId: string; vrchatUsername: string }> = [];
        for (const r of allReports) {
          const raw = (r as any).vrchatAccount;
          if (raw && typeof raw === 'string' && raw.trim()) {
            for (const item of parseVRChatAccountString(raw)) {
              if (item.vrchatUserId || item.vrchatUsername) vrchatAccountsToBan.push(item);
            }
          }
        }

        const discordAccounts: any[] = [];
        if (report.targetUserId && !report.targetUserId.startsWith('usr_')) {
          discordAccounts.push({
            discordId: report.targetUserId,
            username: report.targetDisplayName || report.targetUserId,
            displayName: report.targetDisplayName || report.targetUserId,
          });
        }

        const processedVRC: any[] = [];
        for (const item of vrchatAccountsToBan) {
          let vId = item.vrchatUserId;
          let vName = item.vrchatUsername;

          if (!vId && vName) {
            const resolved = await serviceClient.resolveVRChatUserBySearch(vName).catch(() => null);
            if (resolved && resolved.vrchatUserId) {
              vId = resolved.vrchatUserId;
              if (resolved.vrchatUsername) vName = resolved.vrchatUsername;
            }
          } else if (vId && !vName) {
            const fetchedName = await serviceClient.fetchVRChatDisplayName(vId).catch(() => null);
            if (fetchedName) vName = fetchedName;
          }

          if (vId && vId.startsWith('usr_') && !processedVRC.some((x) => x.vrchatUserId === vId)) {
            processedVRC.push({
              vrchatUserId: vId,
              vrchatUsername: vName || vId,
              isPrimary: processedVRC.length === 0,
            });
          }
        }

        // The report target itself can be a VRChat user id
        if (report.targetUserId.startsWith('usr_') && !processedVRC.some((x) => x.vrchatUserId === report.targetUserId)) {
          processedVRC.push({
            vrchatUserId: report.targetUserId,
            vrchatUsername: report.targetDisplayName || report.targetUserId,
            isPrimary: processedVRC.length === 0,
          });
        }

        // 3. Case creation queues cross-platform enforcement (discord-ban with
        // target DM, vrchat-ban, group scan trigger) — that machinery lives in
        // the shared helper, so correct params are the whole game here.
        const banCase = await createOrUpdateBanCase({
          title: `Reported: ${report.targetDisplayName || report.targetUserId}`,
          reason: report.reason,
          severity: 'permanent',
          discordAccounts,
          vrchatAccounts: processedVRC,
          evidenceLinks: Array.from(new Set(aggregatedEvidence)),
          notes: adminNotes ? `Admin review notes: ${adminNotes}` : `Created from approved safety report #${report._id}`,
        }, req.user?.username || report.claimedBy || 'Moderator');

        console.log(`[AppV1 Report Action] Created/Updated Ban Case #${banCase.caseNumber} for reported subject ${report.targetUserId}`);

        await Report.updateMany(
          { targetUserId: report.targetUserId, status: { $in: ['pending', 'claimed'] } },
          { $set: { status: 'reviewed' } },
        );
      } else {
        report.status = 'dismissed';
        await report.save();
      }

      // 4. Reporter outcome notification — Discord DM when the reporter id
      // resolves to a snowflake, email when a real address is on file.
      // Fire-and-forget so the review action returns fast. Same copy as web.
      const discordIdMatch = report.reporterUserId ? report.reporterUserId.match(/(\d{17,20})/) : null;
      const rawDiscordUserId = discordIdMatch
        ? discordIdMatch[1]
        : (report.reporterUserId && /^\d{17,20}$/.test(report.reporterUserId) ? report.reporterUserId : null);

      if (rawDiscordUserId) {
        const outcomeMessage = status === 'reviewed'
          ? `🛡️ **BeSafe Network: Safety Report Outcome**\n\nThank you for submitting a report. Your intelligence submission regarding Subject **${report.targetUserId}** has been processed.\n\n**OUTCOME:** ENFORCEMENT ACTION TAKEN\n\nBased on your evidence, our administrative team has issued a global ban case for this subject. Your contribution helps keep the ecosystem safe.`
          : `🛡️ **BeSafe Network: Safety Report Outcome**\n\nThank you for submitting a report. Your intelligence submission regarding Subject **${report.targetUserId}** has been processed.\n\n**OUTCOME:** NO ACTION TAKEN (DISMISSED)\n\nAfter careful review, our administrative team has determined that the provided evidence was insufficient for global enforcement action. This report has been archived.`;
        void serviceClient.sendDiscordDM(rawDiscordUserId, outcomeMessage)
          .catch((e: any) => console.error(`Failed to DM report outcome to Discord reporter ${report.reporterUserId}:`, e));
      }

      if (report.reporterEmail && report.reporterEmail.includes('@') && !report.reporterEmail.endsWith('@discord.user') && !report.reporterEmail.endsWith('@besafe.network')) {
        const reporterEmail = report.reporterEmail;
        void Promise.resolve()
          .then(async () => {
            const emailData = EmailTemplates.getReportOutcomeEmail(report.targetUserId, status);
            await sendMail(reporterEmail, emailData.subject, emailData.text, emailData.html);
          })
          .catch((e) => console.error('Failed to send report outcome email:', e));
      }

      await new Log({
        action: status === 'reviewed' ? 'REPORT_APPROVED' : 'REPORT_DISMISSED',
        adminId: req.user.username,
        targetId: report.targetUserId,
        details: status === 'reviewed'
          ? `Report approved via app — ban case created/updated, enforcement queued, reporter notified.`
          : `Report dismissed via app — reporter notified.${adminNotes ? ` Notes: ${String(adminNotes).slice(0, 200)}` : ''}`,
      }).save().catch(() => null);

      res.json({ success: true, status });
    } catch (e: any) {
      console.error('[AppV1] report action failed:', e);
      res.status(500).json({ error: 'Failed to process report action' });
    }
  });

  // --- Appeals queue ---
  app.get('/api/v1/app/admin/appeals', authenticateToken, isModOrAdmin, async (req, res) => {
    try {
      const status = ['pending', 'claimed', 'approved', 'denied'].includes(String(req.query.status)) ? String(req.query.status) : null;
      const query: any = status ? { status } : { status: { $in: ['pending', 'claimed'] } };
      const appeals = await Appeal.find(query).sort({ createdAt: -1 }).limit(200).lean();
      res.json({
        appeals: appeals.map((a: any) => ({
          id: String(a._id),
          userId: a.userId,
          email: a.email || '',
          reason: a.reason,
          status: a.status,
          claimedBy: a.claimedBy || null,
          vrchatAccount: a.vrchatAccount || '',
          messageCount: (a.messages || []).length,
          createdAt: a.createdAt,
        })),
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load appeals' });
    }
  });

  app.post('/api/v1/app/admin/appeals/:id/claim', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const appeal = await Appeal.findById(req.params.id);
      if (!appeal) return res.status(404).json({ error: 'Appeal not found' });
      if (appeal.claimedBy && appeal.claimedBy !== req.user.username) {
        return res.status(409).json({ error: `Already claimed by ${appeal.claimedBy}` });
      }
      appeal.claimedBy = req.user.username;
      appeal.claimedAt = new Date();
      if (appeal.status === 'pending') appeal.status = 'claimed';
      await appeal.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to claim appeal' });
    }
  });

  app.post('/api/v1/app/admin/appeals/:id/unclaim', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const appeal = await Appeal.findById(req.params.id);
      if (!appeal) return res.status(404).json({ error: 'Appeal not found' });
      if (!appeal.claimedBy) return res.status(400).json({ error: 'Appeal is not claimed' });
      const isClaimer = appeal.claimedBy === req.user.username;
      if (!isClaimer && req.user.role !== 'admin') {
        return res.status(403).json({ error: `Only the claimer (${appeal.claimedBy}) or an admin can unclaim this appeal` });
      }
      appeal.claimedBy = null;
      appeal.claimedAt = undefined;
      if (appeal.status === 'claimed') appeal.status = 'pending';
      await appeal.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unclaim appeal' });
    }
  });

  app.post('/api/v1/app/admin/appeals/:id/message', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const { content, attachments } = req.body || {};
      const att = validateAttachments(attachments);
      if (!att.ok) return res.status(400).json({ error: att.error });
      if ((!content || !String(content).trim()) && att.list.length === 0) {
        return res.status(400).json({ error: 'Message content or an image required' });
      }
      const appeal = await Appeal.findById(req.params.id);
      if (!appeal) return res.status(404).json({ error: 'Appeal not found' });
      appeal.messages.push({ sender: 'admin', content: String(content || '').trim().slice(0, 4000), attachments: att.list, timestamp: new Date() } as any);
      await appeal.save();
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to send message' });
    }
  });

  app.post('/api/v1/app/admin/appeals/:id/action', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const { status, adminNotes } = req.body || {};
      if (!['approved', 'denied'].includes(status)) {
        return res.status(400).json({ error: 'status must be approved or denied' });
      }
      const appeal = await Appeal.findById(req.params.id);
      if (!appeal) return res.status(404).json({ error: 'Appeal not found' });

      if (status === 'approved') {
        const linkedCase = await BanCase.findOne({
          $or: [
            { caseNumber: appeal.userId.toUpperCase() },
            { caseNumber: appeal.userId },
            { 'discordAccounts.discordId': appeal.userId },
            { 'vrchatAccounts.vrchatUserId': appeal.userId },
          ],
          status: 'active',
        });

        if (linkedCase) {
          await liftBanCase(
            linkedCase._id.toString(),
            req.user.username || 'System',
            `Appeal #${appeal._id} Approved: ${adminNotes || appeal.reason || 'Pardoned by Staff'}`,
          );
        } else {
          await recordUnbanAndUnbanUser(
            appeal.userId,
            req.user.username || 'System',
            `Appeal #${appeal._id} Approved: ${adminNotes || 'Pardoned by Staff'}`,
          );
        }
      } else {
        // Denied — the upheld ban must exist as a formal ban case so it is
        // enforced network-wide. Mirrors the web dashboard exactly: without
        // this, denying an appeal for a legacy ban leaves the subject enforced
        // nowhere except whatever guild originally banned them.
        const existingCase = await BanCase.findOne({
          $or: [
            { caseNumber: appeal.userId.toUpperCase() },
            { caseNumber: appeal.userId },
            { 'discordAccounts.discordId': appeal.userId },
            { 'vrchatAccounts.vrchatUserId': appeal.userId },
          ],
        });

        if (!existingCase) {
          const discordAccounts: any[] = [];
          if (appeal.userId && !appeal.userId.startsWith('usr_')) {
            discordAccounts.push({
              discordId: appeal.userId,
              username: appeal.userId,
              displayName: appeal.userId,
            });
          }
          const vrchatAccounts: any[] = [];
          const rawVrc = String((appeal as any).vrchatAccount || '').trim();
          const extractedVrc = rawVrc ? extractVRChatUserId(rawVrc) : '';
          if (extractedVrc && extractedVrc.startsWith('usr_')) {
            vrchatAccounts.push({
              vrchatUserId: extractedVrc,
              vrchatUsername: extractedVrc,
              isPrimary: true,
            });
          } else if (appeal.userId.startsWith('usr_')) {
            vrchatAccounts.push({
              vrchatUserId: appeal.userId,
              vrchatUsername: appeal.userId,
              isPrimary: true,
            });
          }

          await createOrUpdateBanCase({
            title: `Upheld Ban: ${appeal.userId}`,
            reason: appeal.reason ? `Ban Appeal Denied: ${appeal.reason}` : 'Violations of Community Safety Standards (Appeal Denied)',
            severity: 'permanent',
            discordAccounts,
            vrchatAccounts,
            notes: adminNotes ? `Admin notes on appeal denial: ${adminNotes}` : `Appeal #${appeal._id} denied by ${req.user?.username || 'Moderator'}`,
          }, req.user?.username || 'Staff').catch((err: any) => console.error('Failed to create BanCase on appeal denial:', err));
        }
      }

      appeal.status = status;
      appeal.adminNotes = adminNotes || '';
      await appeal.save();

      try {
        const embed = {
          title: `Appeal ${status === 'approved' ? 'Approved' : 'Denied'}`,
          description: status === 'approved'
            ? 'Your appeal has been approved — your ban has been lifted across the network.'
            : `Your appeal was denied.${adminNotes ? `\n\n**Reason:** ${adminNotes}` : ''}`,
          color: status === 'approved' ? 0x2ecc71 : 0xe74c3c,
          timestamp: new Date().toISOString(),
        };
        await serviceClient.sendDiscordDM(appeal.userId, { embeds: [embed] }).catch(() => null);
      } catch {}

      // Appellants who filed with a real email get the outcome there too —
      // same as the web dashboard flow.
      if ((appeal as any).email && String((appeal as any).email).includes('@')) {
        void Promise.resolve()
          .then(async () => {
            const emailData = EmailTemplates.getAppealOutcomeEmail(appeal.userId, status, adminNotes);
            await sendMail((appeal as any).email, emailData.subject, emailData.text, emailData.html);
          })
          .catch((e) => console.error('Failed to send appeal outcome email:', e));
      }

      await new Log({
        action: status === 'approved' ? 'APPEAL_APPROVED' : 'APPEAL_DENIED',
        adminId: req.user.username,
        targetId: appeal.userId,
        details: `Appeal #${appeal._id} ${status} via app.${adminNotes ? ` Notes: ${String(adminNotes).slice(0, 200)}` : ''}`,
      }).save().catch(() => null);

      res.json({ success: true, status });
    } catch (e) {
      res.status(500).json({ error: 'Failed to process appeal action' });
    }
  });

  // --- Age verification review queue ---
  app.get('/api/v1/app/admin/verifications', authenticateToken, isModOrAdmin, async (_req, res) => {
    try {
      const requests = await VerificationRequest.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(200).lean();
      res.json({
        verifications: requests.map((r: any) => ({
          id: String(r._id),
          userId: r.userId,
          username: r.username || '',
          email: r.email || '',
          dob: r.dob,
          source: r.source || 'web',
          idPhoto: r.idPhoto,
          facePhoto: r.facePhoto,
          createdAt: r.createdAt,
        })),
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load verifications' });
    }
  });

  app.post('/api/v1/app/admin/verifications/:id/action', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const { status, adminNotes } = req.body || {};
      if (!['approved', 'rejected'].includes(status)) {
        return res.status(400).json({ error: 'status must be approved or rejected' });
      }
      // Photos are purged at review time in every implementation of this flow —
      // sensitive identity documents must not outlive the decision.
      const request = await VerificationRequest.findByIdAndUpdate(req.params.id, {
        $set: { status, adminNotes, updatedAt: new Date() },
        $unset: { idPhoto: 1, facePhoto: 1 },
      }, { returnDocument: 'after' });
      if (!request) return res.status(404).json({ error: 'Verification request not found' });

      if (status === 'approved') {
        await User.findOneAndUpdate(
          { id: request.userId },
          { $set: { isAgeVerified: true, dob: request.dob, ageVerifiedAt: new Date() } },
          { upsert: true },
        );
        try {
          const adminConditions: any[] = [{ discordId: request.userId }];
          if (mongoose.isValidObjectId(request.userId)) adminConditions.push({ _id: request.userId });
          if (request.username) adminConditions.push({ username: request.username });
          await Admin.updateMany(
            { $or: adminConditions },
            { $set: { isAgeVerified: true, dob: request.dob, ageVerifiedAt: new Date() } },
          );
        } catch {}

        await new Log({
          action: 'AGE_VERIFIED',
          adminId: req.user.username,
          targetId: request.userId,
          details: `Age verification approved via app (${request.source || 'web'})`,
        }).save().catch(() => null);
      }

      try {
        const embed = {
          title: `Age Verification ${status === 'approved' ? 'Approved' : 'Rejected'}`,
          description: status === 'approved'
            ? 'Your age verification has been approved! You now have access to age-restricted features in participating servers.'
            : `Your age verification was rejected.${adminNotes ? `\n\n**Reason:** ${adminNotes}` : ''}`,
          color: status === 'approved' ? 0x2ecc71 : 0xe74c3c,
          timestamp: new Date().toISOString(),
        };
        await serviceClient.sendDiscordDM(request.userId, { embeds: [embed] }).catch(() => null);
      } catch {}

      res.json({ success: true, status });
    } catch (e) {
      res.status(500).json({ error: 'Failed to process verification' });
    }
  });

  // --- User inspection + direct ban/unban ---
  app.get('/api/v1/app/admin/users/:query', authenticateToken, isModOrAdmin, async (req, res) => {
    try {
      const q = String(req.params.query || '').trim();
      const { user: foundUser, banCase } = await findUserByQuery(q).catch(() => ({ user: null, banCase: null } as any));
      if (!foundUser && !banCase) return res.status(404).json({ error: 'User not found in the network' });

      const reports = foundUser ? await Report.countDocuments({ targetUserId: foundUser.id }) : 0;
      res.json({
        user: foundUser ? {
          discordId: foundUser.id,
          username: foundUser.username || '',
          displayName: foundUser.displayName || '',
          vrchatUserId: foundUser.vrchatUserId || '',
          vrchatUsername: foundUser.vrchatUsername || '',
          vrchatAlts: (foundUser.vrchatAlts || []).map((a: any) => ({ vrchatUserId: a.vrchatUserId, vrchatUsername: a.vrchatUsername || '' })),
          isBanned: !!foundUser.isBanned,
          banReason: foundUser.banReason || '',
          isDangerous: !!foundUser.isDangerous,
          isTrusted: !!foundUser.isTrusted,
          isAgeVerified: !!foundUser.isAgeVerified,
          age: computeAge(foundUser.dob),
          reputation: foundUser.reputation ?? 0,
          reportCount: reports,
        } : null,
        banCase: banCase ? {
          id: String(banCase._id),
          caseNumber: banCase.caseNumber,
          status: banCase.status,
          reason: banCase.reason || '',
          createdAt: banCase.createdAt,
        } : null,
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load user' });
    }
  });

  app.post('/api/v1/app/admin/users/:id/ban', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const { reason, vrchatAccounts } = req.body || {};
      if (!reason || String(reason).trim().length < 5) {
        return res.status(400).json({ error: 'A ban reason of at least 5 characters is required' });
      }
      const targetId = String(req.params.id).trim();

      const discordAccounts: any[] = [];
      if (!targetId.startsWith('usr_')) {
        discordAccounts.push({ discordId: targetId, username: targetId, displayName: targetId });
      }
      const vAccounts: any[] = [];
      if (targetId.startsWith('usr_')) vAccounts.push({ vrchatUserId: targetId, vrchatUsername: '', isPrimary: true });
      if (Array.isArray(vrchatAccounts)) {
        for (const raw of vrchatAccounts.slice(0, 10)) {
          for (const item of parseVRChatAccountString(String(raw))) {
            // Resolve username-only entries — without a usr_ id the case
            // helper drops the account and VRChat enforcement never fires.
            let vId = item.vrchatUserId;
            let vName = item.vrchatUsername;
            if (!vId && vName) {
              const resolved = await serviceClient.resolveVRChatUserBySearch(vName).catch(() => null);
              if (resolved?.vrchatUserId) {
                vId = resolved.vrchatUserId;
                if (resolved.vrchatUsername) vName = resolved.vrchatUsername;
              }
            }
            if (vId && vId.startsWith('usr_') && !vAccounts.some((x) => x.vrchatUserId === vId)) {
              vAccounts.push({ vrchatUserId: vId, vrchatUsername: vName || vId, isPrimary: vAccounts.length === 0 });
            }
          }
        }
      }
      if (discordAccounts.length === 0 && vAccounts.length === 0) {
        return res.status(400).json({ error: 'No valid account to ban' });
      }

      await createOrUpdateBanCase({
        title: `Direct ban: ${targetId}`,
        discordAccounts,
        vrchatAccounts: vAccounts,
        reason: String(reason).trim(),
        severity: 'permanent',
        evidenceLinks: [],
        notes: `Direct ban issued by ${req.user.username} via app`,
      }, req.user.username);

      await new Log({
        action: 'USER_BANNED_APP',
        adminId: req.user.username,
        targetId,
        details: `Direct ban via app: ${String(reason).slice(0, 200)}`,
      }).save().catch(() => null);

      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to ban user' });
    }
  });

  app.post('/api/v1/app/admin/users/:id/unban', authenticateToken, isModOrAdmin, async (req: any, res) => {
    try {
      const targetId = String(req.params.id).trim();
      const linkedCase = await BanCase.findOne({
        $or: [
          { 'discordAccounts.discordId': targetId },
          { 'vrchatAccounts.vrchatUserId': targetId },
        ],
        status: 'active',
      });
      if (linkedCase) {
        await liftBanCase(linkedCase._id.toString(), req.user.username || 'System', 'Unbanned via app');
      } else {
        await recordUnbanAndUnbanUser(targetId, req.user.username || 'System', 'Unbanned via app');
      }
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unban user' });
    }
  });

  // --- API key requests (admin only, mirrors the dashboard queue) ---
  app.get('/api/v1/app/admin/key-requests', authenticateToken, isAdmin, async (_req, res) => {
    try {
      const requests = await ApiKeyRequest.find({ status: 'pending' }).sort({ createdAt: -1 }).limit(100).lean();
      res.json({
        requests: requests.map((r: any) => ({
          id: String(r._id),
          botName: r.botName,
          botId: r.botId || '',
          serverCount: r.serverCount,
          developerEmail: r.developerEmail,
          purpose: r.purpose,
          requestedScope: r.requestedScope || 'write',
          status: r.status,
          createdAt: r.createdAt,
        })),
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load key requests' });
    }
  });

  app.post('/api/v1/app/admin/key-requests/reject-all', authenticateToken, isAdmin, async (req: any, res) => {
    try {
      const result = await ApiKeyRequest.updateMany({ status: 'pending' }, { $set: { status: 'rejected' } });
      await new Log({
        action: 'API_KEY_REQUESTS_REJECT_ALL',
        adminId: req.user.username,
        targetId: 'bulk',
        details: `Bulk-rejected ${result.modifiedCount} pending API key request(s) via app`,
      }).save().catch(() => null);
      res.json({ success: true, rejected: result.modifiedCount });
    } catch (e) {
      res.status(500).json({ error: 'Failed to bulk-reject' });
    }
  });

  app.post('/api/v1/app/admin/key-requests/:id/action', authenticateToken, isAdmin, async (req: any, res) => {
    try {
      const { status } = req.body || {};
      if (!['approved', 'rejected'].includes(status)) {
        return res.status(400).json({ error: 'status must be approved or rejected' });
      }
      const keyReq = await ApiKeyRequest.findById(req.params.id);
      if (!keyReq) return res.status(404).json({ error: 'Request not found' });

      let apiKey: string | undefined;
      if (status === 'approved') {
        apiKey = `bs_${cryptoNode.randomBytes(24).toString('hex')}`;
        // Plaintext never persists — hash + display prefix only, exactly like
        // the dashboard approval flow.
        await new ApiKey({
          keyHash: hashSecret(apiKey),
          keyPrefix: apiKey.slice(0, 12),
          botName: keyReq.botName,
          botId: keyReq.botId,
          ownerEmail: keyReq.developerEmail,
          scope: (keyReq as any).requestedScope === 'read' ? 'read' : 'write',
        }).save();

        if (keyReq.developerEmail) {
          try {
            const emailData = EmailTemplates.getApiKeyApprovedEmail(
              keyReq.botName,
              apiKey,
              process.env.APP_URL || 'http://localhost:3000',
            );
            void sendMail(keyReq.developerEmail, emailData.subject, emailData.text, emailData.html).catch(() => null);
          } catch {}
        }
      }

      keyReq.status = status;
      await keyReq.save();

      await new Log({
        action: status === 'approved' ? 'API_KEY_APPROVED' : 'API_KEY_REJECTED',
        adminId: req.user.username,
        targetId: String(keyReq._id),
        details: `Key request for ${keyReq.botName} ${status} via app`,
      }).save().catch(() => null);

      res.json({ success: true, status, apiKey: status === 'approved' ? apiKey : undefined });
    } catch (e) {
      res.status(500).json({ error: 'Failed to process key request' });
    }
  });
}
