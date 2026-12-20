import express from 'express';
import { applyDiscordLink, escapeRegex, toHttpUrlOrEmpty } from '../../shared/models';
import { invalidateCustomBanlistCache } from '../../shared/custom-banlist-cache';
import { generateCodeFromAlphabet, hashSecret } from '../../shared/crypto-utils';
import { getJwtSecret } from '../../shared/jwt-secret';
import { serviceClient } from '../service-client';
import path from 'path';
import fs from 'fs';
import { PassThrough } from 'stream';
import { Client, GatewayIntentBits, Partials, Events, REST, Routes, SlashCommandBuilder, PermissionFlagsBits, ActivityType, ContextMenuCommandBuilder, ApplicationCommandType, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ChannelType, EmbedBuilder } from 'discord.js';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cryptoNode from 'crypto';
import axios from 'axios';
import { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType, NoSubscriberBehavior, getVoiceConnection, VoiceConnectionStatus, entersState } from '@discordjs/voice';
import * as EmailTemplates from '../../../emailService';
import geoip from 'geoip-lite';
import { sendEnterpriseAgeVerifyCallback, getWebhookUrlError } from '../enterprise-utils';
import { restoreGuildBackup } from '../backup-restore';

export function registerIntegrationsRoutes(app: express.Express, context: any) {
  const {
  Admin,
  ApiBot,
  ApiKey,
  ApiKeyRequest,
  Appeal,
  BanCase,
  CustomBanlist,
  EnterpriseEndpoint,
  EnterpriseVerificationLog,
  GeoRule,
  Guild,
  LinkCode,
  Log,
  Report,
  ReputationRating,
  ServerBackup,
  SystemConfig,
  TrustedCompany,
  User,
  UserVRChatGroup,
  VerificationRequest,
  VRChatAlertTracker,
  VRChatAnnouncementHistory,
  VRChatLinkRequest,
  cleanupSavedWatchlistAvatars,
  createGuildBackup,
  extractVRChatGroupId,
  extractVRChatUserId,
  getAllVRChatAccounts,
  getWatchlistAvatar,
  parseVRChatAccountString,
  resolveDiscordUser,
  safeSaveAppeal,
  safeSaveReport,
  getBaseUrl,
  authenticateToken,
  optionalAuth,
  isAdmin,
  isModOrAdmin,
  checkAndAutoVerifyFromDiscord,
  syncAllVRChatBots,
  syncDiscordCommandsRef,
  getBotForGroup,
  getVRChatAuthHeadersForBot,
  getVRChatAuthHeaders,
  enforceGlobalBan,
  enqueueEnforcement,
  enforceGlobalUnban,
  enforceCustomBanlistEntry,
  unbanCustomBanlistEntry,
  pruneStaleDiscordGuilds,
  banUserFromVRChatGroup,
  unbanUserFromVRChatGroup,
  getGuildDiscordClient,
  leaveVRChatGroupIfOrphaned,
  fetchVRChatDisplayName,
  resolveVRChatUserBySearch,
  createOrUpdateBanCase,
  liftBanCase,
  recordUnbanAndUnbanUser,
  rebanBanCase,
  addAccountToBanCase,
  removeAccountFromBanCase,
  migrateLegacyBansToBanCases,
  cleanupUserDatabaseForTrustedOnly,
  syncAllBansAcrossPlatforms,
  calculateDynamicTrustIndex,
  notifyAdmins,
  sendMail,
  serviceName,
  PORT,
  client,
  workerSocketHub,
  __dirname,
  __filename
  } = context;

// --- External API Authentication Middleware ---
  // Partner Bot API rate limits are UNLIMITED (no throttling or requests/min caps)

  // Keys are stored as SHA-256 hashes. Look up by hash; if a legacy plaintext
  // key matches, migrate it to hashed storage on the spot.
  const migrateLegacyKeyDoc = (doc: any, candidate: string, field: 'key' | 'apiKey') => {
    doc.keyHash = hashSecret(candidate);
    doc.keyPrefix = candidate.slice(0, 12);
    doc[field] = undefined;
    return doc.save().catch(() => null);
  };

  const findApiKeyBySecret = async (candidate: string) => {
    let doc = await ApiKey.findOne({ keyHash: hashSecret(candidate) });
    if (doc) return doc;
    doc = await ApiKey.findOne({ key: candidate });
    if (doc) await migrateLegacyKeyDoc(doc, candidate, 'key');
    return doc;
  };

  const findEndpointBySecret = async (candidate: string) => {
    let doc = await EnterpriseEndpoint.findOne({ keyHash: hashSecret(candidate) });
    if (doc) return doc;
    doc = await EnterpriseEndpoint.findOne({ apiKey: candidate });
    if (doc) await migrateLegacyKeyDoc(doc, candidate, 'apiKey');
    return doc;
  };

  // Strip secret material from key/endpoint documents before sending them to clients.
  const maskKeyDoc = (doc: any) => {
    const obj = typeof doc?.toObject === 'function' ? doc.toObject() : { ...(doc || {}) };
    const prefix = obj.keyPrefix
      || (typeof obj.key === 'string' ? obj.key.slice(0, 12) : '')
      || (typeof obj.apiKey === 'string' ? obj.apiKey.slice(0, 12) : '');
    delete obj.key;
    delete obj.apiKey;
    delete obj.keyHash;
    obj.keyPrefix = prefix;
    return obj;
  };


  // Enforce API key requirement on all /api/v1/* endpoints except Geo Compliance and API Key Application routes

  // --- Enterprise Age Verification API & Developer Webhooks ---
  const authenticateEnterpriseToken = async (req: any, res: any, next: any) => {
    let apiToken = req.headers['x-api-key'] || req.headers['x-enterprise-token'];
    if (!apiToken && req.headers['authorization']) {
      const authHeader = req.headers['authorization'];
      if (authHeader.startsWith('Bearer ')) {
        apiToken = authHeader.substring(7).trim();
      }
    }
    if (!apiToken && (req.body?.token || req.query?.token || req.query?.apiKey)) {
      apiToken = req.body?.token || req.query?.token || req.query?.apiKey;
    }

    if (typeof apiToken !== 'string' || !apiToken.trim()) {
      return res.status(401).json({
        error: 'API token required. Provide via x-api-key header or Authorization: Bearer <token>'
      });
    }

    // Check EnterpriseEndpoint first
    const endpoint = await findEndpointBySecret(apiToken);
    if (endpoint) {
      if (!endpoint.isActive) {
        return res.status(403).json({ error: 'Enterprise API token is inactive or revoked.' });
      }
      req.enterpriseEndpoint = endpoint;
      req.apiToken = apiToken;
      return next();
    }

    // Fallback: Check general ApiKey collection
    const keyDoc = await findApiKeyBySecret(apiToken);
    if (keyDoc) {
      if (keyDoc.isRevoked) {
        return res.status(403).json({ error: `API token revoked. Reason: ${keyDoc.revocationReason || 'No reason provided'}` });
      }
      req.apiKey = keyDoc;
      req.apiToken = apiToken;
      return next();
    }

    return res.status(403).json({ error: 'Invalid or unregistered API token.' });
  };

  // Enterprise Age Verify API Endpoint
  // Supports: POST /api/v1/enterprise/age-verify, POST /api/v1/enterprise/verify, POST /api/enterprise/verify
  app.post(['/api/v1/enterprise/age-verify', '/api/v1/enterprise/verify', '/api/enterprise/verify'], authenticateEnterpriseToken, async (req: any, res: any) => {
    try {
      const rawEmail = req.body?.mail || req.body?.email || req.query?.mail || req.query?.email;
      const rawUserId = req.body?.userid || req.body?.userId || req.query?.userid || req.query?.userId || null;
      const endpoint = req.enterpriseEndpoint;
      const callbackUrl = req.body?.callbackUrl || req.query?.callbackUrl || endpoint?.webhookUrl;

      if (!rawEmail || typeof rawEmail !== 'string') {
        return res.status(400).json({ error: 'Missing required field: email (or mail)' });
      }

      const email = rawEmail.trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({ error: 'Invalid email address format' });
      }

      const userid = rawUserId ? String(rawUserId).trim() : null;

      // 1. Check Admin / registered users
      const admin = await Admin.findOne({ email });
      // 2. Check User records
      const user = await User.findOne({ email });
      // 3. Check approved VerificationRequest
      const approvedReq = await VerificationRequest.findOne({
        email,
        status: 'approved'
      }).sort({ updatedAt: -1 });

      let isVerified = false;
      let dobDate: Date | null = null;

      if (admin && admin.isAgeVerified) {
        isVerified = true;
        dobDate = admin.dob || null;
      } else if (user && user.isAgeVerified) {
        isVerified = true;
        dobDate = user.dob || null;
      } else if (approvedReq) {
        isVerified = true;
        dobDate = approvedReq.dob || null;
      }

      // Check if email matches an already verified Discord user and auto-verify
      if (!isVerified) {
        const autoMatch = await checkAndAutoVerifyFromDiscord({ email });
        if (autoMatch) {
          isVerified = true;
          dobDate = autoMatch.dob || null;
        }
      }

      let callbackPayload: {
        mail: string;
        userid: string | null;
        dob?: string | null;
        status: 'approved' | 'denied';
      };

      if (isVerified) {
        const dobFormatted = dobDate ? dobDate.toISOString().split('T')[0] : null;
        callbackPayload = {
          mail: email,
          userid,
          dob: dobFormatted,
          status: 'approved'
        };
      } else {
        callbackPayload = {
          mail: email,
          userid,
          status: 'denied'
        };
      }

      let deliveryResult: any = { success: false, statusCode: 0, error: callbackUrl ? null : 'No callbackUrl configured' };
      if (callbackUrl) {
        deliveryResult = await sendEnterpriseAgeVerifyCallback(
          callbackUrl,
          callbackPayload,
          endpoint?.secretKey
        );

        if (endpoint) {
          endpoint.deliveriesCount = (endpoint.deliveriesCount || 0) + 1;
          endpoint.lastDeliveryStatus = deliveryResult.success ? 'success' : 'failed';
          endpoint.lastDeliveryAt = new Date();
          endpoint.lastPayloadSent = callbackPayload;
          endpoint.lastResponseCode = deliveryResult.statusCode;
          endpoint.lastErrorMessage = deliveryResult.error || '';
          await endpoint.save().catch(() => null);
        }

        await new EnterpriseVerificationLog({
          endpointId: endpoint?._id?.toString() || 'custom',
          apiKey: String(req.apiToken || '').slice(0, 12),
          email,
          userId: userid,
          status: callbackPayload.status,
          dob: callbackPayload.status === 'approved' ? (callbackPayload as any).dob : null,
          callbackUrl,
          payloadSent: callbackPayload,
          deliverySuccess: deliveryResult.success,
          httpStatus: deliveryResult.statusCode,
          errorMessage: deliveryResult.error || null
        }).save().catch(() => null);
      }

      await new Log({
        action: 'ENTERPRISE_AGE_CHECK',
        adminId: endpoint?.name || req.apiKey?.botName || 'Enterprise API',
        targetId: email,
        details: `Checked age verification for ${email} (${userid ? 'UserID: ' + userid : 'No UserID'}). Result: ${callbackPayload.status}. Callback delivered: ${deliveryResult.success} to ${callbackUrl || 'none'}`
      }).save().catch(() => null);

      return res.json({
        success: true,
        status: callbackPayload.status,
        mail: email,
        userid,
        dob: callbackPayload.status === 'approved' ? (callbackPayload as any).dob : undefined,
        callbackUrl: callbackUrl || null,
        callbackDelivered: deliveryResult.success,
        callbackHttpStatus: deliveryResult.statusCode || null,
        callbackError: deliveryResult.error || null,
        message: callbackPayload.status === 'approved'
          ? 'Age verification verified: user is confirmed 18+'
          : 'User is not verified or age verification was denied'
      });
    } catch (e: any) {
      console.error('Enterprise age verify API error:', e);
      return res.status(500).json({ error: 'Internal server error processing age verification check' });
    }
  });

  // Also support GET for convenient developer browser checks
  app.get('/api/v1/enterprise/age-verify', authenticateEnterpriseToken, async (req: any, res: any) => {
    try {
      const email = req.query?.mail || req.query?.email;
      const userid = req.query?.userid || req.query?.userId || null;
      if (!email) return res.status(400).json({ error: 'email query parameter is required' });

      const admin = await Admin.findOne({ email: String(email).trim().toLowerCase() });
      const user = await User.findOne({ email: String(email).trim().toLowerCase() });
      const approvedReq = await VerificationRequest.findOne({
        email: String(email).trim().toLowerCase(),
        status: 'approved'
      }).sort({ updatedAt: -1 });

      let isVerified = Boolean((admin && admin.isAgeVerified) || (user && user.isAgeVerified) || approvedReq);
      let dobDate = admin?.dob || user?.dob || approvedReq?.dob || null;

      if (!isVerified) {
        const autoMatch = await checkAndAutoVerifyFromDiscord({ email: String(email).trim().toLowerCase() });
        if (autoMatch) {
          isVerified = true;
          dobDate = autoMatch.dob || null;
        }
      }

      res.json({
        success: true,
        status: isVerified ? 'approved' : 'denied',
        mail: String(email).trim().toLowerCase(),
        userid: userid ? String(userid) : null,
        dob: isVerified && dobDate ? dobDate.toISOString().split('T')[0] : undefined
      });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Developer Portal Management Endpoints ---
  // Signed-in users manage endpoints registered to their account email; admins/moderators manage all.
  const resolveEnterpriseOwner = async (req: any, res: any, next: any) => {
    try {
      const adminUser: any = await Admin.findById(req.user?.id).select('role email').lean();
      if (!adminUser) return res.status(401).json({ error: 'Please sign in to manage enterprise endpoints.' });
      req.enterpriseOwner = {
        isStaff: adminUser.role === 'admin' || adminUser.role === 'moderator',
        email: String(adminUser.email || '').trim().toLowerCase(),
      };
      next();
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  const findOwnedEnterpriseEndpoint = async (req: any) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
    const endpoint = await EnterpriseEndpoint.findById(req.params.id);
    if (!endpoint) return null;
    const { isStaff, email } = req.enterpriseOwner;
    if (isStaff || (email && endpoint.developerEmail === email)) return endpoint;
    return null;
  };

  app.get('/api/v1/enterprise/endpoints', authenticateToken, resolveEnterpriseOwner, async (req: any, res: any) => {
    try {
      const { isStaff, email } = req.enterpriseOwner;
      const requestedEmail = req.query?.email ? String(req.query.email).trim().toLowerCase() : '';

      let query: any;
      if (isStaff) {
        query = requestedEmail ? { developerEmail: requestedEmail } : {};
      } else {
        if (!email) return res.json([]);
        query = { developerEmail: email };
      }

      const endpoints = await EnterpriseEndpoint.find(query).sort({ createdAt: -1 });
      res.json(endpoints.map(maskKeyDoc));
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to fetch enterprise endpoints' });
    }
  });

  app.post('/api/v1/enterprise/endpoints', authenticateToken, resolveEnterpriseOwner, async (req: any, res: any) => {
    try {
      const { name, webhookUrl, description, secretKey } = req.body;
      const { isStaff, email } = req.enterpriseOwner;
      const developerEmail = isStaff ? (req.body.developerEmail || email) : email;
      if (!isStaff && !email) {
        return res.status(400).json({ error: 'Add an email address to your account before registering an enterprise endpoint.' });
      }
      if (!name || !webhookUrl || !developerEmail) {
        return res.status(400).json({ error: 'name, webhookUrl, and developerEmail are required' });
      }

      const cleanEmail = String(developerEmail).trim().toLowerCase();
      const cleanUrl = String(webhookUrl).trim();
      const webhookUrlError = getWebhookUrlError(cleanUrl);
      if (webhookUrlError) {
        return res.status(400).json({ error: webhookUrlError });
      }

      const randomHex = cryptoNode.randomBytes(24).toString('hex');
      const apiKey = `ent_live_${randomHex}`;

      const endpoint = new EnterpriseEndpoint({
        name: String(name).trim(),
        keyHash: hashSecret(apiKey),
        keyPrefix: apiKey.slice(0, 12),
        webhookUrl: cleanUrl,
        developerEmail: cleanEmail,
        description: description ? String(description).trim() : '',
        secretKey: secretKey ? String(secretKey).trim() : '',
        isActive: true
      });
      await endpoint.save();

      await new Log({
        action: 'ENTERPRISE_ENDPOINT_CREATED',
        adminId: cleanEmail,
        targetId: endpoint._id.toString(),
        details: `Created enterprise endpoint "${endpoint.name}" with webhook: ${cleanUrl}`
      }).save().catch(() => null);

      // The plaintext API key is only ever returned here, at creation time.
      const endpointResponse: any = maskKeyDoc(endpoint);
      endpointResponse.apiKey = apiKey;
      res.status(201).json({ success: true, endpoint: endpointResponse });
    } catch (e: any) {
      console.error('Error creating enterprise endpoint:', e);
      res.status(500).json({ error: 'Failed to create enterprise endpoint' });
    }
  });

  app.put('/api/v1/enterprise/endpoints/:id', authenticateToken, resolveEnterpriseOwner, async (req: any, res: any) => {
    try {
      const owned = await findOwnedEnterpriseEndpoint(req);
      if (!owned) return res.status(404).json({ error: 'Endpoint not found' });

      const { name, webhookUrl, developerEmail, description, secretKey, isActive } = req.body;
      const updateData: any = { updatedAt: new Date() };
      if (name) updateData.name = String(name).trim();
      if (webhookUrl) {
        const cleanUrl = String(webhookUrl).trim();
        const webhookUrlError = getWebhookUrlError(cleanUrl);
        if (webhookUrlError) {
          return res.status(400).json({ error: webhookUrlError });
        }
        updateData.webhookUrl = cleanUrl;
      }
      if (developerEmail && req.enterpriseOwner.isStaff) updateData.developerEmail = String(developerEmail).trim().toLowerCase();
      if (description !== undefined) updateData.description = String(description).trim();
      if (secretKey !== undefined) updateData.secretKey = String(secretKey).trim();
      if (isActive !== undefined) updateData.isActive = Boolean(isActive);

      const endpoint = await EnterpriseEndpoint.findByIdAndUpdate(owned._id, { $set: updateData }, { returnDocument: 'after' });
      if (!endpoint) return res.status(404).json({ error: 'Endpoint not found' });
      res.json({ success: true, endpoint: maskKeyDoc(endpoint) });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to update enterprise endpoint' });
    }
  });

  app.delete('/api/v1/enterprise/endpoints/:id', authenticateToken, resolveEnterpriseOwner, async (req: any, res: any) => {
    try {
      const owned = await findOwnedEnterpriseEndpoint(req);
      if (!owned) return res.status(404).json({ error: 'Endpoint not found' });
      await EnterpriseEndpoint.deleteOne({ _id: owned._id });
      res.json({ success: true, message: 'Endpoint removed' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to delete enterprise endpoint' });
    }
  });

  // Webhook Test Ping
  app.post('/api/v1/enterprise/endpoints/:id/test', authenticateToken, resolveEnterpriseOwner, async (req: any, res: any) => {
    try {
      const endpoint = await findOwnedEnterpriseEndpoint(req);
      if (!endpoint) return res.status(404).json({ error: 'Endpoint not found' });

      const testPayload = {
        event: 'test_ping',
        mail: 'developer.test@besafe.network',
        userid: 'test_user_enterprise_99',
        dob: '2001-05-15',
        status: 'approved' as const,
        message: 'This is a test POST webhook delivery from BeSafe Enterprise Age Verification.'
      };

      const startTime = Date.now();
      const result = await sendEnterpriseAgeVerifyCallback(endpoint.webhookUrl, testPayload as any, endpoint.secretKey);
      const latencyMs = Date.now() - startTime;

      endpoint.deliveriesCount = (endpoint.deliveriesCount || 0) + 1;
      endpoint.lastDeliveryStatus = result.success ? 'success' : 'failed';
      endpoint.lastDeliveryAt = new Date();
      endpoint.lastPayloadSent = testPayload;
      endpoint.lastResponseCode = result.statusCode;
      endpoint.lastErrorMessage = result.error || '';
      await endpoint.save().catch(() => null);

      await new EnterpriseVerificationLog({
        endpointId: endpoint._id.toString(),
        apiKey: endpoint.keyPrefix || '',
        email: testPayload.mail,
        userId: testPayload.userid,
        status: 'approved',
        dob: testPayload.dob,
        callbackUrl: endpoint.webhookUrl,
        payloadSent: testPayload,
        deliverySuccess: result.success,
        httpStatus: result.statusCode,
        errorMessage: result.error || null
      }).save().catch(() => null);

      res.json({
        success: result.success,
        statusCode: result.statusCode,
        latencyMs,
        responseSnippet: result.data || null,
        error: result.error || null,
        message: result.success ? 'Test payload successfully received by your webhook endpoint!' : 'Webhook delivery failed or endpoint returned non-2xx status.'
      });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to test endpoint' });
    }
  });

  // Delivery logs
  app.get('/api/v1/enterprise/endpoints/:id/logs', authenticateToken, resolveEnterpriseOwner, async (req: any, res: any) => {
    try {
      const endpoint = await findOwnedEnterpriseEndpoint(req);
      if (!endpoint) return res.status(404).json({ error: 'Endpoint not found' });
      const logs = await EnterpriseVerificationLog.find({ endpointId: endpoint._id.toString() })
        .sort({ timestamp: -1 })
        .limit(50);
      res.json(logs);
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to fetch delivery logs' });
    }
  });

  // --- Custom Banlists API Endpoints ---

  app.get('/api/admin/api-key-requests', authenticateToken, isAdmin, async (req, res) => {
    try {
      const requests = await ApiKeyRequest.find({ status: 'pending' }).sort({ createdAt: -1 });
      res.json(requests);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch' });
    }
  });

  // Bulk-reject every pending application — the cleanup answer to scanner
  // floods. Returns the count so the UI can report what it did.
  app.post('/api/admin/api-key-requests/reject-all', authenticateToken, isAdmin, async (req: any, res) => {
    try {
      const result = await ApiKeyRequest.updateMany({ status: 'pending' }, { $set: { status: 'rejected' } });
      await new Log({
        action: 'API_KEY_REQUESTS_REJECT_ALL',
        adminId: req.user.username,
        targetId: 'bulk',
        details: `Bulk-rejected ${result.modifiedCount} pending API key request(s)`
      }).save().catch(() => null);
      res.json({ success: true, rejected: result.modifiedCount });
    } catch (e) {
      res.status(500).json({ error: 'Failed to bulk-reject requests' });
    }
  });

  app.post('/api/admin/api-key-requests/:id/action', authenticateToken, isAdmin, async (req: any, res) => {
    try {
      const { status } = req.body;
      const request = await ApiKeyRequest.findByIdAndUpdate(req.params.id, { status }, { returnDocument: 'after' });
      
      if (request && status === 'approved') {
        const key = `bs_${cryptoNode.randomBytes(24).toString('hex')}`;
        await new ApiKey({
          keyHash: hashSecret(key),
          keyPrefix: key.slice(0, 12),
          botName: request.botName,
          botId: request.botId,
          ownerEmail: request.developerEmail,
          scope: (request as any).requestedScope === 'read' ? 'read' : 'write'
        }).save();

        await new Log({
          action: 'API_KEY_APPROVED',
          adminId: req.user.username,
          targetId: request.botId,
          details: `Approved API key for ${request.botName} (${request.developerEmail})`
        }).save();
        
        // The key and status are already persisted — a mail transport failure
        // must not fail the action or the admin sees a spurious error for an
        // approval that actually went through.
        try {
          const emailData = EmailTemplates.getApiKeyApprovedEmail(
            request.botName,
            key,
            process.env.APP_URL || 'http://localhost:3000'
          );
          await sendMail(request.developerEmail, emailData.subject, emailData.text, emailData.html);
        } catch (mailErr) {
          console.error('Failed to send API key approval email:', mailErr);
        }
      }

      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  // Guild Management Routes
  // Every discord identity linked to the account — ownership checks must be
  // alt-aware now that users link multiple discord accounts.
  function linkedDiscordIds(adminUser: any): string[] {
    return [
      adminUser?.discordId,
      ...((adminUser?.discordAlts || []) as any[]).map(a => a?.discordId)
    ].filter(Boolean).map(String);
  }

  app.get('/api/user/guilds', authenticateToken, async (req: any, res) => {
    try {
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const ownerIds = linkedDiscordIds(adminUser);

      let guilds;
      if (adminUser.role === 'admin') {
        guilds = await Guild.find();
      } else if (ownerIds.length > 0) {
        guilds = await Guild.find({ ownerId: { $in: ownerIds } });
      } else {
        guilds = [];
      }

      // Live sync names and real-time shard IDs from connected bot clients
      const syncedGuilds = await Promise.all(guilds.map(async (g: any) => {
        let resolvedShardId = serviceClient.discordShardForGuild(g.id);
        try {
          const discordGuild = await serviceClient.fetchDiscordGuildData(g.id);
          if (typeof discordGuild?.shardId === 'number') {
            resolvedShardId = discordGuild.shardId;
          }
          if (discordGuild?.guildName && discordGuild.guildName !== g.name) {
            console.log(`[Guild Sync] Name mismatch for ${g.id}: DB="${g.name}" vs Discord="${discordGuild.guildName}". Updating.`);
            g.name = discordGuild.guildName;
            await Guild.updateOne({ id: g.id }, { $set: { name: discordGuild.guildName, updatedAt: new Date() } }).catch(() => null);
          }
        } catch (e) {
          // Ignore lookup errors and fallback to calculated shardId
        }
        const guildObj = typeof g.toObject === 'function' ? g.toObject() : { ...g };
        return {
          ...guildObj,
          shardId: resolvedShardId,
          botStatus: 'Keeping you safe with love ❤️',
        };
      }));

      res.json(syncedGuilds);
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch guilds' });
    }
  });

  app.post('/api/admin/discord/prune-stale-servers', authenticateToken, isAdmin, async (req: any, res) => {
    try {
      const result = await pruneStaleDiscordGuilds();
      await new Log({
        action: 'MANUAL_PRUNE_STALE_DISCORD_GUILDS',
        adminId: req.user?.username || req.user?.id || 'Administrator',
        details: `Manually pruned ${result.prunedCount} stale Discord server record(s).`,
      }).save().catch(() => null);
      res.json(result);
    } catch (error: any) {
      res.status(503).json({ error: error?.message || 'Could not verify all Discord workers. No server records were pruned.' });
    }
  });

  app.post('/api/user/guilds/:guildId/settings', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const { settings } = req.body;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      if (adminUser.role !== 'admin' && !linkedDiscordIds(adminUser).includes(String(guild.ownerId))) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const oldGroupId = guild.settings?.vrchatGroupId;
      const oldBotEnabled = guild.settings?.vrchatBotEnabled;

      // Only schema-defined settings keys may be written — never merge the raw client object.
      const ALLOWED_GUILD_SETTINGS = new Set([
        'autoBanThreshold', 'warningThreshold', 'tempBanDuration', 'logChannelId',
        'autoBanEnabled', 'staffRoleId', 'staffChannelId', 'verificationEnabled',
        'verificationRoleId', 'ageRoleEnabled', 'ageRoleId', 'autoAssignAgeRole',
        'disableAgeVerifyCommand', 'vrchatBotEnabled', 'vrchatGroupId', 'vrchatAutoBanEnabled',
        'vrchatMutualsCheckEnabled', 'vrchatMutualsCheckChannelId', 'autoUnbanDiscordEnabled',
        'autoUnbanVRChatEnabled', 'customBanlistId', 'banlistSelectionMode', 'customBotToken',
        'customBotEnabled', 'customBotStatus', 'customBotActivityType', 'customBotActivityText',
        'minAccountAgeDays', 'altAccountAction', 'quarantineRoleId',
        'raidDetectionEnabled', 'raidJoinThreshold', 'raidJoinWindowSeconds', 'raidAction',
        'raidKickNewMembers', 'raidLockdownMinutes', 'scamLinkProtectionEnabled', 'scamLinkAction',
        'modmailEnabled', 'modmailChannelId', 'antiNukeEnabled', 'antiNukeAction',
        'antiNukeThreshold', 'antiNukeWindowSeconds', 'vrchatAutoAcceptJoinRequests',
        'vrchatAutoAcceptRequireVerified', 'securityDigestEnabled', 'publicListing'
      ]);
      const cleanedSettings: any = {};
      if (settings && typeof settings === 'object') {
        for (const key of Object.keys(settings)) {
          if (ALLOWED_GUILD_SETTINGS.has(key)) cleanedSettings[key] = settings[key];
        }
      }
      if (cleanedSettings.vrchatGroupId) {
        cleanedSettings.vrchatGroupId = extractVRChatGroupId(cleanedSettings.vrchatGroupId);
      }

      guild.settings = { ...guild.settings, ...cleanedSettings };
      if (cleanedSettings.publicListing) {
        guild.publicListing = {
          isListed: Boolean(cleanedSettings.publicListing.isListed),
          description: String(cleanedSettings.publicListing.description || ''),
          category: String(cleanedSettings.publicListing.category || 'General Community'),
          inviteUrl: toHttpUrlOrEmpty(cleanedSettings.publicListing.inviteUrl),
          iconUrl: toHttpUrlOrEmpty(cleanedSettings.publicListing.iconUrl || guild.publicListing?.iconUrl),
          memberCount: Number(cleanedSettings.publicListing.memberCount || guild.publicListing?.memberCount || 0)
        };
      }
      guild.updatedAt = new Date();
      await guild.save();

      const config = await SystemConfig.findOne({ id: 'main' });
      if (config && config.vrchatBotEnabled) {
        // If a new group is selected or enabled, assign a bot to it and join
        if (guild.settings.vrchatBotEnabled && guild.settings.vrchatGroupId && guild.settings.vrchatGroupId.trim()) {
          const newGroupId = guild.settings.vrchatGroupId.trim();
          if (newGroupId !== oldGroupId || !oldBotEnabled) {
            try {
              await serviceClient.assignVRChatGroup(newGroupId);
            } catch (allocErr: any) {
              console.error(`[VRChat Bot Settings] Failed to allocate bot for group:`, allocErr.message);
            }
          }
        }

        // Clean up old orphaned group if changed
        if (oldGroupId && oldGroupId.trim() && oldGroupId.trim() !== guild.settings.vrchatGroupId?.trim()) {
          await serviceClient.leaveVRChatGroupIfOrphaned(oldGroupId);
        }
      }

      // Sync custom Discord bot if configured
      await serviceClient.syncDiscordCustomBot(guild);

      const resolvedShardId = serviceClient.discordShardForGuild(guild.id);
      const guildObj = typeof guild.toObject === 'function' ? guild.toObject() : { ...guild };
      res.json({
        ...guildObj,
        shardId: resolvedShardId,
        botStatus: 'Keeping you safe with love ❤️',
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update settings' });
    }
  });

  app.delete('/api/user/guilds/:guildId', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      if (adminUser.role !== 'admin' && !linkedDiscordIds(adminUser).includes(String(guild.ownerId))) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const oldGroupId = guild.settings?.vrchatGroupId;

      if (guild.settings?.customBotEnabled) {
        await serviceClient.syncDiscordCustomBot({
          id: guild.id,
          name: guild.name,
          settings: { ...guild.settings.toObject?.() || guild.settings, customBotEnabled: false },
        });
      }

      await Guild.deleteOne({ id: guildId });
      await VRChatAlertTracker.deleteMany({ guildId });

      // Clean up orphaned group if guild deleted
      const config = await SystemConfig.findOne({ id: 'main' });
      if (config && oldGroupId && oldGroupId.trim()) {
        await serviceClient.leaveVRChatGroupIfOrphaned(oldGroupId);
      }

      res.json({ message: 'Guild and configuration deleted successfully' });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete guild' });
    }
  });

  // Fetch real-time channels and roles for a Discord server
  app.get('/api/user/guilds/:guildId/discord-data', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      if (adminUser.role !== 'admin' && !linkedDiscordIds(adminUser).includes(String(guild.ownerId))) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      let discordGuild;
      try {
        discordGuild = await serviceClient.fetchDiscordGuildData(guildId);
      } catch {
        return res.status(404).json({ error: 'Discord server not found or bot is not present in the server.' });
      }

      // Sync server name if updated on Discord
      if (discordGuild.guildName && guild.name !== discordGuild.guildName) {
        guild.name = discordGuild.guildName;
        guild.updatedAt = new Date();
        await guild.save().catch(() => null);
      }

      const resolvedShardId =
        typeof discordGuild.shardId === 'number'
          ? discordGuild.shardId
          : serviceClient.discordShardForGuild(guildId);

      res.json({
        guildId,
        guildName: discordGuild.guildName,
        shardId: resolvedShardId,
        shardCount: discordGuild.shardCount || 1,
        botStatus: 'Keeping you safe with love ❤️',
        channels: discordGuild.channels,
        roles: discordGuild.roles
      });
    } catch (e: any) {
      console.error('[Discord Data Endpoint] Error fetching channels & roles:', e?.message);
      res.status(500).json({ error: e?.message || 'Failed to fetch Discord server channels and roles' });
    }
  });

  // --- Guild security health score (#14) ---
  app.get('/api/user/guilds/:guildId/security-score', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      if (adminUser.role !== 'admin' && !linkedDiscordIds(adminUser).includes(String(guild.ownerId))) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const settings: any = guild.settings || {};
      const checks: Array<{ key: string; label: string; points: number; passed: boolean; recommendation?: string }> = [];
      const add = (key: string, label: string, points: number, passed: boolean, recommendation?: string) =>
        checks.push({ key, label, points, passed, recommendation });

      add('joinGate', 'Join gate enforcement (auto-ban or auto-kick)', 15,
        !!(settings.autoBanEnabled || settings.autoKickEnabled),
        'Enable auto-ban or auto-kick so known threats never settle in.');

      add('staffChannel', 'Staff alert channel configured', 10,
        !!(settings.staffChannelId || settings.logChannelId),
        'Set a staff channel so security alerts reach your team.');

      add('raidDetection', 'Raid detection + auto-lockdown', 10,
        !!settings.raidDetectionEnabled,
        'Enable raid detection - join waves lock the server down automatically.');

      add('scamLinks', 'Network scam-link protection', 10,
        !!settings.scamLinkProtectionEnabled,
        'Enable scam-link protection - domains flagged network-wide get blocked here too.');

      add('antiNuke', 'Anti-nuke audit monitoring', 10,
        !!settings.antiNukeEnabled,
        'Enable anti-nuke - mass deletions get flagged and rogue staff get stripped.');

      add('altPolicy', 'Fresh-account join policy', 5,
        Number(settings.minAccountAgeDays) > 0,
        'Set a minimum account age - throwaway alts are the first tool of raiders.');

      add('modmail', 'Modmail staff threads', 5,
        !!settings.modmailEnabled,
        'Enable modmail so members can reach staff without public drama.');

      add('ageVerification', 'Age verification integration', 5,
        !!(settings.ageVerifiedRoleId || settings.nsfwRoleId),
        'Configure verified/adult roles - verified users get access automatically.');

      add('vrchatIntegration', 'VRChat group integration', 10,
        !!(settings.vrchatBotEnabled && settings.vrchatGroupId),
        'Link your VRChat group - bans follow users across platforms.');

      add('digest', 'Weekly security digest', 5,
        !!settings.securityDigestEnabled,
        'Enable the weekly digest - staff see what defenses fired.');

      // Recent backup check
      let backupRecent = false;
      try {
        const latest = await ServerBackup.findOne({ guildId }).sort({ createdAt: -1 }).lean().catch(() => null);
        if (latest && Date.now() - new Date((latest as any).createdAt).getTime() < 7 * 24 * 60 * 60 * 1000) backupRecent = true;
      } catch {}
      add('backup', 'Server backup within the last 7 days', 10, backupRecent,
        'Create a backup - it is your recovery path after a successful raid or nuke.');

      const score = checks.filter(c => c.passed).reduce((sum, c) => sum + c.points, 0);
      const maxScore = checks.reduce((sum, c) => sum + c.points, 0);
      const recommendations = checks.filter(c => !c.passed && c.recommendation)
        .sort((a, b) => b.points - a.points)
        .map(c => ({ key: c.key, label: c.label, points: c.points, recommendation: c.recommendation }));

      res.json({
        score,
        maxScore,
        grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : score >= 30 ? 'D' : 'F',
        checks,
        recommendations
      });
    } catch (e: any) {
      console.error('[Security Score] error:', e?.message);
      res.status(500).json({ error: 'Failed to compute security score' });
    }
  });

  // --- Discord Server Backup / Anti-Raid Snapshot Endpoints ---
  const canManageGuildBackup = (adminUser: any, guild: any) => {
    if (!adminUser) return false;
    if (adminUser.role === 'admin' || adminUser.role === 'moderator') return true;
    return Boolean(guild?.ownerId && adminUser.discordId && guild.ownerId === adminUser.discordId);
  };

  app.get('/api/user/guilds/:guildId/backups', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!canManageGuildBackup(adminUser, guild)) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const backups = await ServerBackup.find({ guildId }).sort({ createdAt: -1 });
      res.json(backups);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Failed to fetch server backups' });
    }
  });

  app.post('/api/user/guilds/:guildId/backups', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const { name } = req.body;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!canManageGuildBackup(adminUser, guild)) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      let backup;
      try {
        backup = await serviceClient.createDiscordBackup(guildId, adminUser.username, adminUser.username, name);
      } catch {
        return res.status(400).json({ error: 'Bot is not connected to this Discord server or lacks permissions.' });
      }

      await new Log({
        action: 'CREATE_SERVER_BACKUP',
        adminId: req.user.username,
        targetId: guildId,
        details: `Created server backup "${backup.name}" (${backup._id}) for ${guild?.name || guildId}`
      }).save();

      res.json(backup);
    } catch (e: any) {
      console.error('Failed to create server backup:', e);
      res.status(500).json({ error: e?.message || 'Failed to create server backup' });
    }
  });

  app.post('/api/user/guilds/:guildId/backups/:backupId/restore', authenticateToken, async (req: any, res) => {
    try {
      const { guildId, backupId } = req.params;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!canManageGuildBackup(adminUser, guild)) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      let backup = await ServerBackup.findOne({ _id: backupId, guildId }).catch(() => null);
      if (!backup) {
        backup = await ServerBackup.findOne({ id: backupId, guildId }).catch(() => null);
      }
      if (!backup) return res.status(404).json({ error: 'Backup snapshot not found' });

      let restoreResult;
      try {
        restoreResult = await serviceClient.restoreDiscordBackup(guildId, backup);
      } catch {
        return res.status(400).json({ error: 'Bot is not connected to this Discord server or lacks permissions.' });
      }

      await new Log({
        action: 'RESTORE_SERVER_BACKUP',
        adminId: req.user.username,
        targetId: guildId,
        details: `Restored server to backup "${backup.name}" (${backup._id}) for ${restoreResult.guildName}`
      }).save().catch(() => null);

      res.json({ success: true, message: `Server "${restoreResult.guildName}" successfully rolled back to backup "${backup.name}".` });
    } catch (e: any) {
      console.error('Failed to restore server backup:', e);
      res.status(500).json({ error: e?.message || 'Failed to restore server backup' });
    }
  });

  app.delete('/api/user/guilds/:guildId/backups/:backupId', authenticateToken, async (req: any, res) => {
    try {
      const { guildId, backupId } = req.params;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!canManageGuildBackup(adminUser, guild)) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      let deleted = null;
      if (mongoose.Types.ObjectId.isValid(backupId)) {
        deleted = await ServerBackup.findOneAndDelete({ _id: backupId, guildId }).catch(() => null);
      }
      if (!deleted) {
        deleted = await ServerBackup.findOneAndDelete({ id: backupId, guildId }).catch(() => null);
      }

      if (!deleted) {
        return res.status(404).json({ error: 'Backup snapshot not found or already deleted' });
      }

      await new Log({
        action: 'DELETE_SERVER_BACKUP',
        adminId: req.user.username,
        targetId: guildId,
        details: `Deleted server backup ${backupId}`
      }).save().catch(() => null);

      res.json({ success: true, message: 'Backup snapshot deleted successfully.' });
    } catch (e: any) {
      console.error('Failed to delete backup snapshot:', e);
      res.status(500).json({ error: e?.message || 'Failed to delete backup' });
    }
  });

  app.get('/api/user/guilds/:guildId/backups/:backupId/download', authenticateToken, async (req: any, res) => {
    try {
      const { guildId, backupId } = req.params;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!canManageGuildBackup(adminUser, guild)) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      let backup = await ServerBackup.findOne({ _id: backupId, guildId }).catch(() => null);
      if (!backup) {
        backup = await ServerBackup.findOne({ id: backupId, guildId }).catch(() => null);
      }
      if (!backup) return res.status(404).json({ error: 'Backup not found' });

      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="backup-${guildId}-${backupId}.json"`);
      res.send(JSON.stringify(backup, null, 2));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Failed to download backup' });
    }
  });

  app.post('/api/user/guilds/:guildId/backups/upload', authenticateToken, async (req: any, res) => {
    try {
      const { guildId } = req.params;
      const backupData = req.body;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const guild = await Guild.findOne({ id: guildId });
      if (!canManageGuildBackup(adminUser, guild)) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      if (!backupData || typeof backupData !== 'object') {
        return res.status(400).json({ error: 'Invalid backup file content.' });
      }

      if (!Array.isArray(backupData.roles) && !Array.isArray(backupData.channels) && !backupData.serverDetails) {
        return res.status(400).json({ error: 'Invalid server backup schema. File is missing roles, channels, or serverDetails.' });
      }

      const backupName = backupData.name && typeof backupData.name === 'string'
        ? (backupData.name.startsWith('Uploaded') ? backupData.name : `Uploaded: ${backupData.name}`)
        : `Uploaded Backup - ${new Date().toLocaleString()}`;

      const newBackup = new ServerBackup({
        guildId,
        name: backupName,
        creatorId: adminUser.username,
        creatorTag: adminUser.username,
        serverDetails: backupData.serverDetails || {},
        roles: Array.isArray(backupData.roles) ? backupData.roles : [],
        categories: Array.isArray(backupData.categories) ? backupData.categories : [],
        channels: Array.isArray(backupData.channels) ? backupData.channels : [],
        bans: Array.isArray(backupData.bans) ? backupData.bans : []
      });

      await newBackup.save();

      await new Log({
        action: 'UPLOAD_SERVER_BACKUP',
        adminId: req.user.username,
        targetId: guildId,
        details: `Uploaded backup snapshot "${newBackup.name}" (${newBackup._id}) for server ${guildId}`
      }).save().catch(() => null);

      res.json(newBackup);
    } catch (e: any) {
      console.error('Failed to upload server backup:', e);
      res.status(500).json({ error: e?.message || 'Failed to upload server backup' });
    }
  });

  // --- Custom Banlists API Endpoints ---
  app.get('/api/custom-banlists', authenticateToken, async (req: any, res) => {
    try {
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      let banlists;
      if (adminUser.role === 'admin') {
        banlists = await CustomBanlist.find();
      } else {
        banlists = await CustomBanlist.find({ ownerId: req.user.id });
      }
      res.json(banlists);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch custom banlists' });
    }
  });

  app.post('/api/custom-banlists', authenticateToken, async (req: any, res) => {
    try {
      const { name } = req.body;
      if (!name || !name.trim()) {
        return res.status(400).json({ error: 'Banlist name is required' });
      }

      const banlist = new CustomBanlist({
        name: name.trim(),
        ownerId: req.user.id,
        entries: []
      });

      await banlist.save();
      res.json(banlist);
    } catch (e) {
      res.status(500).json({ error: 'Failed to create custom banlist' });
    }
  });

  app.post('/api/custom-banlists/:id/entries', authenticateToken, async (req: any, res) => {
    try {
      const { id } = req.params;
      const { type, targetId, reason } = req.body;

      if (!type || !['discord', 'vrchat'].includes(type)) {
        return res.status(400).json({ error: 'Invalid entry type. Must be "discord" or "vrchat".' });
      }
      if (!targetId || !targetId.trim()) {
        return res.status(400).json({ error: 'Target ID is required' });
      }

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const banlist = await CustomBanlist.findById(id);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });

      if (adminUser.role !== 'admin' && banlist.ownerId !== req.user.id) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const normalizedTargetId = targetId.trim();

      // IMPORTANT: "make sure trusted uses can not be blacklisted"
      // Check if target is a trusted user
      if (type === 'discord') {
        const dbUser = await User.findOne({ id: normalizedTargetId });
        if (dbUser && dbUser.isTrusted) {
          return res.status(400).json({ error: 'Cannot blacklist a Trusted Whitelist user.' });
        }
      } else if (type === 'vrchat') {
        const dbUser = await User.findOne({
          $or: [
            { vrchatUserId: normalizedTargetId },
            { 'vrchatAlts.vrchatUserId': normalizedTargetId }
          ]
        });
        if (dbUser && dbUser.isTrusted) {
          return res.status(400).json({ error: 'Cannot blacklist a Trusted Whitelist user.' });
        }
      }

      // Check for duplicate entry in the list
      const isDuplicate = banlist.entries.some(e => e.type === type && e.targetId.toLowerCase() === normalizedTargetId.toLowerCase());
      if (isDuplicate) {
        return res.status(400).json({ error: 'This subject is already blacklisted in this custom banlist.' });
      }

      const newEntry = {
        type,
        targetId: normalizedTargetId,
        reason: reason?.trim() || 'Custom blacklisted',
        createdAt: new Date()
      };

      banlist.entries.push(newEntry);
      banlist.updatedAt = new Date();

      await banlist.save();
      invalidateCustomBanlistCache(id);;

      // Enforce ban on linked guilds / VRChat in the background
      await enqueueEnforcement('custom-ban', { entry: newEntry, listId: banlist._id.toString(), listName: banlist.name }, newEntry.targetId);

      res.json(banlist);
    } catch (e) {
      res.status(500).json({ error: 'Failed to add entry to custom banlist' });
    }
  });

  app.delete('/api/custom-banlists/:id/entries/:entryId', authenticateToken, async (req: any, res) => {
    try {
      const { id, entryId } = req.params;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const banlist = await CustomBanlist.findById(id);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });

      if (adminUser.role !== 'admin' && banlist.ownerId !== req.user.id) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      const entryToDelete = banlist.entries.find(e => e._id.toString() === entryId);
      banlist.entries = banlist.entries.filter(e => e._id.toString() !== entryId) as any;
      banlist.updatedAt = new Date();

      await banlist.save();
      invalidateCustomBanlistCache(id);;

      // Automatically unban the user removed from custom banlist in the background
      if (entryToDelete) {
        await enqueueEnforcement('custom-unban', { entry: { type: entryToDelete.type, targetId: entryToDelete.targetId }, listId: banlist._id.toString(), listName: banlist.name }, entryToDelete.targetId);
      }

      res.json(banlist);
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete entry from custom banlist' });
    }
  });

  app.delete('/api/custom-banlists/:id', authenticateToken, async (req: any, res) => {
    try {
      const { id } = req.params;

      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const banlist = await CustomBanlist.findById(id);
      if (!banlist) return res.status(404).json({ error: 'Custom banlist not found' });

      if (adminUser.role !== 'admin' && banlist.ownerId !== req.user.id) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      // Automatically unban all subjects contained in this deleted custom banlist in the background
      if (Array.isArray(banlist.entries)) {
        for (const entry of banlist.entries) {
          await enqueueEnforcement('custom-unban', { entry: { type: entry.type, targetId: entry.targetId }, listId: banlist._id.toString(), listName: banlist.name }, entry.targetId);
        }
      }

      // Also clean up guilds that were linking this custom banlist
      await Guild.updateMany(
        { 'settings.customBanlistId': id },
        { $set: { 'settings.customBanlistId': '' } }
      );

      await CustomBanlist.deleteOne({ _id: id });
      invalidateCustomBanlistCache(id);
      res.json({ message: 'Custom banlist deleted successfully' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete custom banlist' });
    }
  });

  app.post('/api/user/link-discord', authenticateToken, async (req: any, res) => {
    try {
      const { code } = req.body;
      if (!code) return res.status(400).json({ error: 'Code is required' });

      const linkData = await LinkCode.findOne({ code: code.trim().toUpperCase() });
      if (!linkData) return res.status(400).json({ error: 'Invalid or expired link code. Please check the code or generate a new one.' });

      if (!linkData.discordId) {
        return res.status(400).json({ error: `This code (${linkData.code}) was generated on the web. Run "/link code: ${linkData.code}" in Discord to complete linking.` });
      }

      const discordUsername = (await User.findOne({ id: linkData.discordId }).select('username').lean().catch(() => null))?.username || '';
      await applyDiscordLink({ adminId: String(req.user.id), discordId: String(linkData.discordId), discordUsername });
      await LinkCode.deleteOne({ _id: linkData._id });

      // Auto-verify if the newly linked Discord user is verified
      const autoMatch = await checkAndAutoVerifyFromDiscord({
        adminId: req.user.id,
        discordId: linkData.discordId
      });

      res.json({ 
        success: true, 
        discordId: linkData.discordId, 
        isAgeVerified: Boolean(autoMatch),
        message: autoMatch 
          ? 'Discord account linked and your account has been automatically age-verified!' 
          : 'Discord account linked successfully!' 
      });
    } catch (e) {
      res.status(500).json({ error: 'Linking failed' });
    }
  });

  app.post('/api/user/generate-link-code', authenticateToken, async (req: any, res) => {
    try {
      const code = 'DASH-' + generateCodeFromAlphabet('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 8);
      await LinkCode.findOneAndUpdate(
        { adminId: req.user.id },
        { $set: { code, adminId: req.user.id }, $unset: { discordId: 1 } },
        { upsert: true }
      );
      res.json({ success: true, code, message: 'Web link code generated! Run /link code: ' + code + ' in Discord.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to generate link code' });
    }
  });

  app.post('/api/user/unlink-discord', authenticateToken, async (req: any, res) => {
    try {
      // Optional body.discordId targets a specific linked account; omitting it
      // unlinks the primary. Unlinking the primary promotes the oldest alt so
      // the account keeps a primary discord identity — mirrors the v1 app API.
      const admin = await Admin.findById(req.user.id).select('discordId discordAlts').catch(() => null);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const primary = String((admin as any).discordId || '');
      const target = (String(req.body?.discordId || '').trim()) || primary;
      if (!target) return res.status(400).json({ error: 'No Discord account linked' });

      if (target === primary) {
        const alts: any[] = Array.isArray((admin as any).discordAlts) ? (admin as any).discordAlts : [];
        const next = alts[0];
        if (next?.discordId) {
          await Admin.findByIdAndUpdate(req.user.id, {
            $set: { discordId: String(next.discordId), discordUsername: next.discordUsername || '', updatedAt: new Date() },
            $pull: { discordAlts: { discordId: String(next.discordId) } } as any,
          }).catch(() => null);
        } else {
          await Admin.findByIdAndUpdate(req.user.id, {
            $unset: { discordId: 1, discordUsername: 1 },
            $set: { updatedAt: new Date() },
          }).catch(() => null);
        }
        return res.json({ success: true, message: 'Discord account unlinked successfully.' });
      }

      const before = (Array.isArray((admin as any).discordAlts) ? (admin as any).discordAlts : []).length;
      await Admin.findByIdAndUpdate(req.user.id, {
        $pull: { discordAlts: { discordId: target } } as any,
        $set: { updatedAt: new Date() },
      }).catch(() => null);
      const after = await Admin.findById(req.user.id).select('discordAlts').lean().catch(() => null);
      const remaining = Array.isArray((after as any)?.discordAlts) ? (after as any).discordAlts.length : before;
      if (remaining === before) return res.status(404).json({ error: 'That Discord account is not linked' });
      res.json({ success: true, message: 'Discord account unlinked successfully.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to unlink Discord account' });
    }
  });

  app.get('/api/user/me', authenticateToken, async (req: any, res) => {
    try {
      const admin = await Admin.findById(req.user.id).select('-password');
      if (!admin) return res.status(404).json({ error: 'User not found' });

      // Check linked discord User record for safety / reputation stats if linked
      let discordUserData: any = null;
      if (admin.discordId) {
        discordUserData = await User.findOne({ id: admin.discordId });
      }

      // Auto-verify if the acc email is the same as an already verified discord user
      if (!admin.isAgeVerified && admin.email) {
        const autoMatch = await checkAndAutoVerifyFromDiscord({
          email: admin.email,
          adminId: admin._id,
          discordId: admin.discordId
        });
        if (autoMatch) {
          admin.isAgeVerified = true;
          admin.dob = autoMatch.dob;
          admin.ageVerifiedAt = autoMatch.ageVerifiedAt;
          if (autoMatch.discordId && !admin.discordId) {
            admin.discordId = autoMatch.discordId;
            discordUserData = autoMatch.verifiedDiscordUser || (await User.findOne({ id: autoMatch.discordId }));
          }
        }
      }

      // Check age verification status
      let verificationStatus: 'none' | 'pending' | 'approved' | 'rejected' = 'none';
      if (admin.isAgeVerified || discordUserData?.isAgeVerified) {
        verificationStatus = 'approved';
      } else {
        const pendingReq = await VerificationRequest.findOne({ 
          $or: [
            { userId: admin._id.toString() },
            ...(admin.discordId ? [{ userId: admin.discordId }] : []),
            { username: admin.username }
          ],
          status: 'pending'
        });
        if (pendingReq) {
          verificationStatus = 'pending';
        } else {
          const rejectedReq = await VerificationRequest.findOne({
            $or: [
              { userId: admin._id.toString() },
              ...(admin.discordId ? [{ userId: admin.discordId }] : [])
            ],
            status: 'rejected'
          }).sort({ updatedAt: -1 });
          if (rejectedReq) {
            verificationStatus = 'rejected';
          }
        }
      }

      res.json({
        _id: admin._id,
        id: admin._id,
        username: admin.username,
        email: admin.email,
        role: admin.role,
        displayName: admin.displayName || admin.username,
        avatarUrl: admin.avatarUrl || '',
        bio: admin.bio || '',
        discordId: admin.discordId || null,
        discordUsername: (admin as any).discordUsername || '',
        discordAlts: Array.isArray((admin as any).discordAlts) ? (admin as any).discordAlts : [],
        vrchatUserId: admin.vrchatUserId || discordUserData?.vrchatUserId || '',
        vrchatUsername: admin.vrchatUsername || '',
        vrchatAlts: Array.isArray((admin as any).vrchatAlts) ? (admin as any).vrchatAlts : (discordUserData?.vrchatAlts || []),
        dawnchatId: admin.dawnchatId || '',
        dawnchatUsername: admin.dawnchatUsername || '',
        dawnchatSettings: admin.dawnchatSettings || {
          safetyBridgeEnabled: true,
          filterSensitivity: 'balanced',
          autoKickBlacklisted: true,
          webhookUrl: '',
          communityId: ''
        },
        isEmailVerified: !!admin.isEmailVerified,
        passwordSet: admin.passwordSet !== false,
        isAgeVerified: !!(admin.isAgeVerified || discordUserData?.isAgeVerified),
        vrchatAgeVerified: !!(admin.vrchatAgeVerified || discordUserData?.vrchatAgeVerified),
        dob: admin.dob || discordUserData?.dob || null,
        ageVerifiedAt: admin.ageVerifiedAt || discordUserData?.ageVerifiedAt || null,
        verificationStatus,
        reputation: {
          score: discordUserData?.reputation ?? 100,
          isTrusted: !!discordUserData?.isTrusted,
          isBanned: !!discordUserData?.isBanned,
          banReason: discordUserData?.banReason || '',
          warningsCount: discordUserData?.warnings?.length || 0
        },
        createdAt: admin.createdAt
      });
    } catch (e: any) {
      console.error('Error fetching user profile:', e);
      res.status(500).json({ error: 'Failed to fetch user profile' });
    }
  });

  // Profile update endpoint (displayName, avatarUrl, bio)
  app.post('/api/user/profile', authenticateToken, async (req: any, res) => {
    try {
      const { displayName, avatarUrl, bio } = req.body;
      const updateData: any = {};
      if (displayName !== undefined) updateData.displayName = displayName.trim();
      if (avatarUrl !== undefined) updateData.avatarUrl = avatarUrl.trim();
      if (bio !== undefined) updateData.bio = bio.trim();

      const updated = await Admin.findByIdAndUpdate(
        req.user.id,
        { $set: updateData },
        { returnDocument: 'after' }
      ).select('-password');
      res.json({ success: true, user: updated, message: 'Profile updated successfully!' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to update profile' });
    }
  });

  // VRChat identity link/unlink — verified via friend request + bio code
  const VRCHAT_LINK_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const generateVRChatLinkCode = () => generateCodeFromAlphabet(VRCHAT_LINK_CODE_ALPHABET, 6);

  app.post('/api/user/link-vrchat', authenticateToken, async (req: any, res) => {
    try {
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const { vrchatUserId, vrchatUsername } = req.body || {};
      if (!vrchatUserId && !vrchatUsername) {
        return res.status(400).json({ error: 'VRChat username, User ID, or profile URL is required' });
      }

      // Resolve to a usr_ ID first — the already-linked check needs the
      // canonical ID because inputs can be usernames, URLs, or raw IDs.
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

      // Already linked to this exact account — as primary or as an alt?
      // Additional accounts are welcome: completion places them into vrchatAlts.
      const linkedAlts = Array.isArray((adminUser as any).vrchatAlts) ? (adminUser as any).vrchatAlts : [];
      if (resolvedId === adminUser.vrchatUserId || linkedAlts.some((a: any) => a?.vrchatUserId === resolvedId)) {
        return res.json({ success: true, pending: false, user: adminUser, message: 'This VRChat account is already linked.' });
      }

      // Reuse an existing pending request or create a new one
      const adminDiscordId = String(adminUser.discordId || '').trim();
      let linkReq = await VRChatLinkRequest.findOne({
        status: 'pending',
        $or: [{ adminId: String(adminUser._id) }, ...(adminDiscordId ? [{ discordUserId: adminDiscordId }] : [])],
      }).sort({ createdAt: -1 }).catch(() => null);
      if (linkReq && linkReq.expiresAt && linkReq.expiresAt.getTime() < Date.now()) {
        linkReq.status = 'expired';
        await linkReq.save().catch(() => null);
        linkReq = null;
      }
      if (linkReq && linkReq.vrchatUserId !== resolvedId) {
        linkReq.status = 'cancelled';
        await linkReq.save().catch(() => null);
        linkReq = null;
      }
      if (!linkReq) {
        linkReq = await VRChatLinkRequest.create({
          discordUserId: adminDiscordId,
          adminId: String(adminUser._id),
          vrchatUserId: resolvedId,
          vrchatUsername: resolvedName,
          code: generateVRChatLinkCode(),
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        }).catch(() => null);
      }
      if (!linkReq) return res.status(500).json({ error: 'Failed to create a link request' });

      // Send the VRChat friend request (best-effort)
      const fr = await serviceClient.sendVRChatFriendRequest(resolvedId).catch(() => null);

      res.json({
        success: true,
        pending: true,
        requestId: String(linkReq._id),
        code: linkReq.code,
        vrchatUserId: resolvedId,
        vrchatUsername: resolvedName || linkReq.vrchatUsername,
        alreadyFriends: fr?.alreadyFriends === true,
        friendRequestSent: fr?.sent === true || fr?.alreadyRequested === true || fr?.alreadyFriends === true,
        expiresAt: linkReq.expiresAt,
        message: 'Verification required: accept the BeSafe bot friend request in VRChat and add the code to your bio.',
      });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to start VRChat link' });
    }
  });

  app.post('/api/user/link-vrchat/verify', authenticateToken, async (req: any, res) => {
    try {
      const adminUser = await Admin.findById(req.user.id);
      if (!adminUser) return res.status(404).json({ error: 'User not found' });

      const { requestId } = req.body || {};
      const result = await serviceClient.completeVRChatLink({
        requestId: requestId || undefined,
        adminId: String(adminUser._id),
        discordUserId: String(adminUser.discordId || '') || undefined,
      });

      if (result?.success) {
        const updated = await Admin.findById(req.user.id).select('-password');
        return res.json({
          success: true,
          user: updated,
          vrchatUserId: result.vrchatUserId,
          vrchatUsername: result.vrchatUsername,
          ageVerified: result.ageVerified === true,
          message: result.message || 'VRChat identity connected!',
        });
      }
      res.status(400).json({
        success: false,
        reason: result?.reason,
        error: result?.message || 'Verification failed',
      });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to verify VRChat link' });
    }
  });

  app.post('/api/user/unlink-vrchat', authenticateToken, async (req: any, res) => {
    try {
      // Optional body.vrchatUserId targets a specific linked account; omitting
      // it unlinks the primary. Mirrors the v1 app API exactly — unlinking the
      // primary promotes the newest alt so the account never ends up in the
      // vrchat-less-but-with-alts state nothing else expects.
      const targetInput = String(req.body?.vrchatUserId || '').trim();
      const admin = await Admin.findById(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found' });

      const target = targetInput ? extractVRChatUserId(targetInput) : String(admin.vrchatUserId || '');
      if (!target) return res.status(400).json({ error: 'No VRChat account linked' });

      const isPrimary = String(admin.vrchatUserId || '') === target;
      const isAlt = (((admin as any).vrchatAlts || []) as any[]).some((a: any) => a?.vrchatUserId === target);
      if (!isPrimary && !isAlt) return res.status(404).json({ error: 'That VRChat account is not linked to you' });

      let lostPrimary = false;
      if (isPrimary) {
        const alts = [...(((admin as any).vrchatAlts || []) as any[])];
        const promoted: any = alts.pop() || null;
        admin.vrchatUserId = promoted?.vrchatUserId || '';
        admin.vrchatUsername = promoted?.vrchatUsername || '';
        (admin as any).vrchatAlts = alts;
        if (!promoted) {
          admin.vrchatAgeVerified = false;
          lostPrimary = true;
        }
      } else {
        (admin as any).vrchatAlts = (((admin as any).vrchatAlts || []) as any[]).filter((a: any) => a?.vrchatUserId !== target);
      }
      await admin.save();

      // Mirror onto the discord user record — best effort, same as v1
      if (admin.discordId) {
        if (isPrimary) {
          const mirrorUpdate: any = {
            $set: {
              vrchatUserId: admin.vrchatUserId || '',
              vrchatUsername: admin.vrchatUsername || '',
              vrchatAlts: (admin as any).vrchatAlts || [],
              updatedAt: new Date(),
            },
          };
          if (lostPrimary) mirrorUpdate.$unset = { vrchatAgeVerified: 1 };
          await User.findOneAndUpdate({ id: admin.discordId }, mirrorUpdate).catch(() => null);
        } else {
          await User.findOneAndUpdate(
            { id: admin.discordId },
            { $pull: { vrchatAlts: { vrchatUserId: target } }, $set: { updatedAt: new Date() } },
          ).catch(() => null);
        }
      }

      // Cancel any pending link requests when nothing remains linked
      const nothingLeft = !admin.vrchatUserId && (((admin as any).vrchatAlts || []) as any[]).length === 0;
      if (nothingLeft) {
        const cancelOr: any[] = [{ adminId: String(req.user.id) }];
        if (admin.discordId) cancelOr.push({ discordUserId: String(admin.discordId) });
        await VRChatLinkRequest.updateMany(
          { status: 'pending', $or: cancelOr },
          { $set: { status: 'cancelled', updatedAt: new Date() } }
        ).catch(() => null);
      }

      res.json({ success: true, message: 'VRChat account disconnected.' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to unlink VRChat identity' });
    }
  });

  // DawnChat identity link/unlink & settings
  app.post('/api/user/link-dawnchat', authenticateToken, async (req: any, res) => {
    try {
      const { dawnchatId, dawnchatUsername } = req.body;
      if (!dawnchatId && !dawnchatUsername) return res.status(400).json({ error: 'DawnChat username or ID is required' });
      const updated = await Admin.findByIdAndUpdate(
        req.user.id,
        {
          $set: {
            dawnchatId: (dawnchatId || '').trim(),
            dawnchatUsername: (dawnchatUsername || '').trim()
          }
        },
        { returnDocument: 'after' }
      ).select('-password');
      res.json({ success: true, user: updated, message: 'DawnChat account connected!' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to link DawnChat account' });
    }
  });

  app.post('/api/user/unlink-dawnchat', authenticateToken, async (req: any, res) => {
    try {
      await Admin.findByIdAndUpdate(req.user.id, { $unset: { dawnchatId: 1, dawnchatUsername: 1 } });
      res.json({ success: true, message: 'DawnChat account disconnected.' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to unlink DawnChat account' });
    }
  });

  app.post('/api/user/dawnchat-settings', authenticateToken, async (req: any, res) => {
    try {
      const { safetyBridgeEnabled, filterSensitivity, autoKickBlacklisted, webhookUrl, communityId } = req.body;
      const updated = await Admin.findByIdAndUpdate(
        req.user.id,
        {
          $set: {
            'dawnchatSettings.safetyBridgeEnabled': !!safetyBridgeEnabled,
            'dawnchatSettings.filterSensitivity': filterSensitivity || 'balanced',
            'dawnchatSettings.autoKickBlacklisted': !!autoKickBlacklisted,
            'dawnchatSettings.webhookUrl': webhookUrl || '',
            'dawnchatSettings.communityId': communityId || ''
          }
        },
        { returnDocument: 'after' }
      ).select('-password');
      res.json({ success: true, dawnchatSettings: updated?.dawnchatSettings, message: 'DawnChat platform settings updated!' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to save DawnChat platform settings' });
    }
  });

  // Standalone VRChat Group Management (for all users, NO DISCORD REQUIRED!)
  app.get('/api/user/vrchat-groups', authenticateToken, async (req: any, res) => {
    try {
      const userGroups = await UserVRChatGroup.find({ userId: req.user.id }).sort({ createdAt: -1 });
      const config = await SystemConfig.findOne({ id: 'main' });

      // Enrich with live group data if bot credentials exist
      const enriched = await Promise.all(userGroups.map(async (grp) => {
        const obj = grp.toObject();
        try {
          if (config && (config.vrchatUsername || config.vrchatBots?.length)) {
            const live = await serviceClient.getVRChatGroupDetails(grp.groupId);
            obj.groupName = live.name || obj.groupName;
            obj.shortCode = live.shortCode || obj.shortCode;
            obj.description = live.description || obj.description;
            obj.iconUrl = live.iconUrl || live.bannerUrl || obj.iconUrl;
            obj.bannerUrl = live.bannerUrl || obj.bannerUrl;
            obj.memberCount = live.memberCount || obj.memberCount;
          }
        } catch (e) {
          // Ignore fetch error, keep stored values
        }
        return obj;
      }));

      res.json(enriched);
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to fetch your VRChat groups' });
    }
  });

  app.post('/api/user/vrchat-groups', authenticateToken, async (req: any, res) => {
    try {
      let { groupId, groupName, autoBanEnabled, autoUnbanEnabled, blacklistThreshold, customBanlistId } = req.body;
      if (!groupId) return res.status(400).json({ error: 'VRChat Group ID (grp_...) is required' });
      
      const cleanedId = extractVRChatGroupId(groupId);
      if (!cleanedId) return res.status(400).json({ error: 'Invalid VRChat Group ID format. Must start with grp_' });

      const existing = await UserVRChatGroup.findOne({ userId: req.user.id, groupId: cleanedId });
      if (existing) return res.status(400).json({ error: 'You have already added this VRChat group to your dashboard.' });

      let meta: any = { name: groupName || `VRChat Group (${cleanedId})`, description: '', iconUrl: '', bannerUrl: '', memberCount: 0, shortCode: '' };
      const config = await SystemConfig.findOne({ id: 'main' });
      if (config && (config.vrchatUsername || config.vrchatBots?.length)) {
        try {
          const data = await serviceClient.getVRChatGroupDetails(cleanedId);
          meta.name = data.name || meta.name;
          meta.shortCode = data.shortCode || '';
          meta.description = data.description || '';
          meta.iconUrl = data.iconUrl || data.bannerUrl || '';
          meta.bannerUrl = data.bannerUrl || '';
          meta.memberCount = data.memberCount || 0;
        } catch (err) {
          console.warn('Could not fetch live group info on creation:', err);
        }
      }

      const newGroup = new UserVRChatGroup({
        userId: req.user.id,
        groupId: cleanedId,
        groupName: meta.name,
        shortCode: meta.shortCode,
        description: meta.description,
        iconUrl: meta.iconUrl,
        bannerUrl: meta.bannerUrl,
        memberCount: meta.memberCount,
        autoBanEnabled: autoBanEnabled !== undefined ? !!autoBanEnabled : true,
        autoUnbanEnabled: autoUnbanEnabled !== undefined ? !!autoUnbanEnabled : true,
        blacklistThreshold: blacklistThreshold !== undefined ? Number(blacklistThreshold) : -10,
        customBanlistId: customBanlistId || '',
        status: 'active',
        statusMessage: 'Configured and protected'
      });
      await newGroup.save();

      res.json({ success: true, group: newGroup, message: 'VRChat group added and protected successfully!' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to add VRChat group' });
    }
  });

  app.put('/api/user/vrchat-groups/:groupId', authenticateToken, async (req: any, res) => {
    try {
      const cleanedId = extractVRChatGroupId(req.params.groupId);
      const { autoBanEnabled, autoUnbanEnabled, blacklistThreshold, customBanlistId, status } = req.body;
      const updated = await UserVRChatGroup.findOneAndUpdate(
        { userId: req.user.id, groupId: cleanedId },
        {
          $set: {
            autoBanEnabled: autoBanEnabled !== undefined ? !!autoBanEnabled : undefined,
            autoUnbanEnabled: autoUnbanEnabled !== undefined ? !!autoUnbanEnabled : undefined,
            blacklistThreshold: blacklistThreshold !== undefined ? Number(blacklistThreshold) : undefined,
            customBanlistId: customBanlistId !== undefined ? customBanlistId : undefined,
            status: status || undefined,
            lastSyncedAt: new Date()
          }
        },
        { returnDocument: 'after' }
      );
      if (!updated) return res.status(404).json({ error: 'Group not found' });
      res.json({ success: true, group: updated, message: 'VRChat group settings updated!' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to update VRChat group' });
    }
  });

  app.delete('/api/user/vrchat-groups/:groupId', authenticateToken, async (req: any, res) => {
    try {
      const cleanedId = extractVRChatGroupId(req.params.groupId);
      await UserVRChatGroup.deleteOne({ userId: req.user.id, groupId: cleanedId });
      res.json({ success: true, message: 'VRChat group removed from your dashboard.' });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to delete VRChat group' });
    }
  });

  app.post('/api/user/vrchat-groups/:groupId/sync', authenticateToken, async (req: any, res) => {
    try {
      const cleanedId = extractVRChatGroupId(req.params.groupId);
      const group = await UserVRChatGroup.findOne({ userId: req.user.id, groupId: cleanedId });
      if (!group) return res.status(404).json({ error: 'Group not found' });

      group.lastSyncedAt = new Date();
      group.status = 'active';
      group.statusMessage = 'Manually synchronized with BeSafe Network blacklist';
      await group.save();

      res.json({ success: true, message: `Group ${cleanedId} synchronized with BeSafe Network blacklists.` });
    } catch (e: any) {
      res.status(500).json({ error: 'Failed to sync VRChat group' });
    }
  });

  // Helper function to resolve user by Discord ID, VRChat User ID, Ban Case, or VRChat profile link
  
}
