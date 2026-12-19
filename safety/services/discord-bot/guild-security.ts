// ---------------------------------------------------------------------------
// Guild security features - wired per-client for the main bot and custom bots.
//
//   #6  Fresh/alt-account join policy
//   #3  Ban-evasion detection via the cross-platform identity graph
//   #1  Raid detection + auto-lockdown
//   #2  Network-shared scam/phishing link defense
//   #9  Modmail / staff threads
//   #7  Anti-nuke audit monitoring
//   #13 Weekly per-guild security digest
//
// Routing mirrors the rest of the runtime: gateway events are only handled on
// the client designated for that guild (main bot or the guild's custom bot).
// In-memory state is per-process, which is correct because each guild is owned
// by exactly one shard.
// ---------------------------------------------------------------------------

import { Client, Events, AuditLogEvent, ChannelType, PermissionFlagsBits, GuildVerificationLevel, EmbedBuilder } from 'discord.js';
import {
  Guild,
  User,
  BanCase,
  MaliciousDomain,
  ModmailThread,
  GuildSecurityEvent,
  getAllVRChatAccounts
} from '../shared/models';

export interface GuildSecurityContext {
  mainClient: Client;
  shouldHandleGuildOnClient: (guildId: string | null | undefined, targetClient: Client) => boolean;
  isGuildOwnedByThisShard: (guildId: string) => boolean;
  getGuildDiscordClient: (guildId: string) => Client;
  shardConfig: any;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export async function recordSecurityEvent(guildId: string, type: string, userId = '', details = '') {
  try {
    await new GuildSecurityEvent({ guildId, type, userId, details: String(details || '').slice(0, 500) }).save();
  } catch {
    // Telemetry must never break enforcement paths
  }
}

async function staffAlert(guild: any, guildData: any, content: string) {
  const staffChannelId = guildData?.settings?.staffChannelId || guildData?.settings?.logChannelId;
  if (!staffChannelId) return;
  try {
    const channel = guild.channels.cache.get(staffChannelId) || await guild.channels.fetch(staffChannelId).catch(() => null);
    if (channel?.isTextBased()) {
      await channel.send(content).catch(() => null);
    }
  } catch {
    // alerting is best-effort
  }
}

function staffPing(guildData: any): string {
  return guildData?.settings?.staffRoleId ? `<@&${guildData.settings.staffRoleId}> ` : '';
}

// ---------------------------------------------------------------------------
// #1 Raid detection - in-memory join windows per guild
// ---------------------------------------------------------------------------

interface RaidState {
  joinerIds: string[];
  triggeredAt: number;
  preLockdownVerificationLevel: number | null;
  lockdownActive: boolean;
}

const joinWindows = new Map<string, number[]>();
const raidStates = new Map<string, RaidState>();
const RAID_RETRIGGER_COOLDOWN_MS = 5 * 60 * 1000;

async function trackJoinForRaid(member: any, guildData: any) {
  const settings = guildData?.settings || {};
  if (!settings.raidDetectionEnabled) return;

  const guildId = member.guild.id;
  const now = Date.now();
  const windowMs = Math.max(5, Number(settings.raidJoinWindowSeconds) || 30) * 1000;
  const threshold = Math.max(2, Number(settings.raidJoinThreshold) || 8);

  const window = (joinWindows.get(guildId) || []).filter(t => now - t < windowMs);
  window.push(now);
  joinWindows.set(guildId, window);

  const state = raidStates.get(guildId);
  if (state?.lockdownActive) {
    // Track joiners arriving during an active raid for optional mass-kick.
    if (!state.joinerIds.includes(member.id)) state.joinerIds.push(member.id);
    return;
  }
  if (state && now - state.triggeredAt < RAID_RETRIGGER_COOLDOWN_MS) return;
  if (window.length < threshold) return;

  // --- raid detected ---
  const newState: RaidState = {
    joinerIds: [member.id],
    triggeredAt: now,
    preLockdownVerificationLevel: null,
    lockdownActive: false
  };
  // Capture all members who joined inside the window, not just this one.
  try {
    const recent = member.guild.members.cache.filter((m: any) => now - (m.joinedTimestamp || 0) < windowMs);
    newState.joinerIds = [...new Set([...recent.keys(), member.id])];
  } catch {}
  raidStates.set(guildId, newState);

  await recordSecurityEvent(guildId, 'raid_detected', '', `${window.length} joins within ${windowMs / 1000}s`);

  const action = settings.raidAction || 'lockdown';
  if (action === 'lockdown') {
    newState.lockdownActive = true;
    const lockdownMinutes = Math.max(5, Number(settings.raidLockdownMinutes) || 30);
    const lockdownUntil = new Date(now + lockdownMinutes * 60 * 1000);

    // Capture state for restoration, then lock down hard.
    try {
      newState.preLockdownVerificationLevel = member.guild.verificationLevel;
    } catch {}
    try {
      await member.guild.setVerificationLevel(GuildVerificationLevel.VeryHigh, 'BeSafe raid lockdown');
    } catch (e) {
      console.error('[RaidLockdown] failed to set verification level:', e);
    }
    try {
      // Discord's native raid protection: pause invites and member DMs.
      await (member.guild as any).setIncidentActions({
        invitesDisabledUntil: lockdownUntil,
        dmsDisabledUntil: lockdownUntil
      });
    } catch {
      // Requires appropriate permissions - verification level still applies.
    }

    await staffAlert(member.guild, guildData,
      `${staffPing(guildData)}🚨 **RAID DETECTED - SERVER LOCKED DOWN**\n` +
      `**${window.length}** joins within **${windowMs / 1000}s**. Invites paused and verification level maxed until <t:${Math.floor(lockdownUntil.getTime() / 1000)}:R>.\n` +
      `${settings.raidKickNewMembers ? `Kicking ${newState.joinerIds.length} raid-window joiners.` : 'Manual review recommended - enable raid auto-kick in settings to remove join waves automatically.'}`);

    if (settings.raidKickNewMembers) {
      let kicked = 0;
      for (const joinerId of newState.joinerIds) {
        try {
          const joiner = await member.guild.members.fetch(joinerId).catch(() => null);
          if (!joiner || joiner.id === member.guild.ownerId) continue;
          const joinerUser = await User.findOne({ id: joinerId }).lean();
          if (joinerUser?.isTrusted) continue;
          await joiner.kick('BeSafe raid lockdown - mass join wave').then(() => kicked++).catch(() => null);
        } catch {}
      }
      if (kicked > 0) await recordSecurityEvent(guildId, 'raid_kick', '', `${kicked} raid-window joiners kicked`);
    }

    // Restore verification level after the lockdown expires.
    setTimeout(async () => {
      try {
        const guild = await member.client.guilds.fetch(guildId).catch(() => null);
        if (!guild) return;
        if (newState.preLockdownVerificationLevel !== null) {
          await guild.setVerificationLevel(newState.preLockdownVerificationLevel, 'BeSafe raid lockdown expired').catch(() => null);
        }
        await staffAlert(guild, guildData, `✅ **Lockdown expired** - verification level restored. Review the raid wave and adjust settings as needed.`);
      } catch {}
      newState.lockdownActive = false;
    }, lockdownMinutes * 60 * 1000);
  } else {
    await staffAlert(member.guild, guildData,
      `${staffPing(guildData)}⚠️ **Possible raid in progress**: **${window.length}** joins within **${windowMs / 1000}s**. Lockdown is disabled - manual review required.`);
  }
}

// ---------------------------------------------------------------------------
// #6 Fresh/alt-account join policy
// ---------------------------------------------------------------------------

async function applyFreshAccountPolicy(member: any, guildData: any, user: any) {
  const settings = guildData?.settings || {};
  const minDays = Number(settings.minAccountAgeDays) || 0;
  if (minDays <= 0) return;

  const ageMs = Date.now() - (member.user.createdTimestamp || 0);
  const ageDays = ageMs / (24 * 60 * 60 * 1000);
  if (ageDays >= minDays) return;
  if (user?.isTrusted) return;

  const action = settings.altAccountAction || 'alert';
  const ageText = ageDays < 1 ? `${Math.max(1, Math.round(ageDays * 24))} hours` : `${ageDays.toFixed(1)} days`;
  await recordSecurityEvent(member.guild.id, 'alt_account', member.id, `account age ${ageText}, action ${action}`);

  if (action === 'kick') {
    try {
      await member.send(`🛡️ **${member.guild.name}** requires accounts to be at least **${minDays} day(s)** old to join. Your account is ${ageText} old. Please rejoin once your account is older.`).catch(() => null);
      await member.kick(`BeSafe fresh-account policy (min ${minDays}d, actual ${ageText})`);
    } catch {}
    await staffAlert(member.guild, guildData, `🛡️ **Fresh account kicked**: ${member.user.tag} (${member.id}) - account age **${ageText}** (minimum **${minDays}d**).`);
    return;
  }

  if (action === 'quarantine' && settings.quarantineRoleId) {
    try {
      await member.roles.add(settings.quarantineRoleId);
    } catch (e) {
      console.error('[AltPolicy] failed to apply quarantine role:', e);
    }
    await staffAlert(member.guild, guildData, `🛡️ **Fresh account quarantined**: ${member.user.tag} (${member.id}) - account age **${ageText}** (minimum **${minDays}d**). Quarantine role applied - review manually.`);
    return;
  }

  await staffAlert(member.guild, guildData, `⚠️ **Fresh account alert**: ${member.user.tag} (${member.id}) joined with account age **${ageText}** (minimum configured: **${minDays}d**). No automatic action - review recommended.`);
}

// ---------------------------------------------------------------------------
// #3 Ban-evasion detection via the cross-platform identity graph
// ---------------------------------------------------------------------------

async function detectBanEvasion(member: any, guildData: any, user: any) {
  // Only meaningful when we know the member's VRChat identity. Direct discord-ID
  // case matches are already handled (and banned) by the primary join gate.
  if (!user) return;
  if (user.isTrusted) return;

  const vrchatIds = new Set<string>();
  if (user.vrchatUserId) vrchatIds.add(user.vrchatUserId);
  for (const account of getAllVRChatAccounts(user) || []) {
    if (account?.vrchatUserId) vrchatIds.add(account.vrchatUserId);
  }
  if (vrchatIds.size === 0) return;

  const cases = await BanCase.find({
    status: 'active',
    'vrchatAccounts.vrchatUserId': { $in: [...vrchatIds] }
  }).lean().catch(() => [] as any[]);

  for (const banCase of cases as any[]) {
    const alreadyCovered = (banCase.discordAccounts || []).some((d: any) => d.discordId === member.id);
    if (alreadyCovered) continue; // primary join gate handles direct matches

    // Evasion: this Discord account is NOT part of the case but shares a
    // VRChat identity that is. The primary gate cannot see this link.
    await recordSecurityEvent(member.guild.id, 'ban_evasion', member.id, `case ${banCase.caseNumber} via linked VRChat account`);

    const autoBan = guildData?.settings?.autoBanEnabled ?? false;
    const reason = `Ban evasion - linked VRChat account on Case #${banCase.caseNumber}: ${banCase.reason || 'global ban'}`;
    if (autoBan) {
      try {
        await member.send(`You have been banned from **${member.guild.name}**.\n\n**Reason:** ${reason}\n\nIf you believe this is a mistake, appeal at https://besafe-network.com/appeal`).catch(() => null);
        await member.ban({ reason: `BeSafe ban evasion: Case #${banCase.caseNumber}` });
      } catch (e) {
        console.error('[BanEvasion] failed to ban:', e);
      }
    }
    await staffAlert(member.guild, guildData,
      `${staffPing(guildData)}🚨 **BAN EVASION DETECTED**: ${member.user.tag} (${member.id}) joined with a VRChat identity linked to **Case #${banCase.caseNumber}** (${banCase.title || 'no title'}).\n` +
      `Reason: ${banCase.reason || 'global ban'}\n${autoBan ? 'Automatically banned.' : 'Auto-ban disabled - manual action required.'}`);
    return; // one hit is enough
  }
}

// ---------------------------------------------------------------------------
// #2 Network scam-link defense
// ---------------------------------------------------------------------------

interface CachedDomain { domain: string; reason: string }
let domainCache: CachedDomain[] = [];
let domainCacheAt = 0;
const DOMAIN_CACHE_TTL_MS = 60 * 1000;

export function invalidateDomainCache() {
  domainCacheAt = 0;
}

async function getMaliciousDomains(): Promise<CachedDomain[]> {
  const now = Date.now();
  if (now - domainCacheAt < DOMAIN_CACHE_TTL_MS && domainCache.length > 0) return domainCache;
  try {
    const rows = await MaliciousDomain.find().lean();
    domainCache = rows.map((r: any) => ({ domain: r.domain, reason: r.reason || '' }));
    domainCacheAt = now;
  } catch {}
  return domainCache;
}

// Extract hostnames from message text - tolerates schemeless links and
// zero-width/obfuscated spacing that scammers use.
const URLISH_REGEX = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,})(?:\/[^\s]*)?/gi;

function extractHostnames(text: string): string[] {
  const hosts: string[] = [];
  const cleaned = text.replace(/[\u200B\u200C\u200D\uFEFF]/g, '');
  let match;
  URLISH_REGEX.lastIndex = 0;
  while ((match = URLISH_REGEX.exec(cleaned)) !== null) {
    hosts.push(match[1].toLowerCase());
  }
  return hosts;
}

function matchesMaliciousDomain(host: string, domains: CachedDomain[]): CachedDomain | null {
  for (const entry of domains) {
    if (host === entry.domain || host.endsWith('.' + entry.domain)) return entry;
  }
  return null;
}

// Domains that legitimately appear in messages constantly - never treat as scam
// even if someone erroneously lists them.
const DOMAIN_ALLOWLIST = new Set(['discord.com', 'discord.gg', 'discordapp.com', 'youtube.com', 'google.com', 'twitter.com', 'x.com', 'twitch.tv', 'vrchat.com', 'besafe-network.com', 'github.com', 'tenor.com', 'giphy.com']);

// Per-guild toggle cache — otherwise every message in every guild costs a DB read.
const scamToggleCache = new Map<string, { enabled: boolean; action: string; at: number }>();
const SCAM_TOGGLE_TTL_MS = 60 * 1000;

async function getScamProtectionConfig(guildId: string): Promise<{ enabled: boolean; action: string }> {
  const cached = scamToggleCache.get(guildId);
  if (cached && Date.now() - cached.at < SCAM_TOGGLE_TTL_MS) return cached;
  try {
    const guildData = await Guild.findOne({ id: guildId }).select('settings.scamLinkProtectionEnabled settings.scamLinkAction').lean();
    const entry = {
      enabled: !!(guildData as any)?.settings?.scamLinkProtectionEnabled,
      action: (guildData as any)?.settings?.scamLinkAction || 'delete',
      at: Date.now()
    };
    scamToggleCache.set(guildId, entry);
    return entry;
  } catch {
    return { enabled: false, action: 'delete' };
  }
}

async function scanMessageForScamLinks(message: any) {
  if (!message.guild || message.author?.bot || message.webhookId) return;

  const content = message.content || '';
  if (!content.includes('.')) return;

  // Cheap gates first: feature toggle (cached) and feed non-empty (cached) —
  // the regex only runs when both are live.
  const scamConfig = await getScamProtectionConfig(message.guild.id);
  if (!scamConfig.enabled) return;
  const domains = await getMaliciousDomains();
  if (domains.length === 0) return;

  const hosts = extractHostnames(content);
  if (hosts.length === 0) return;

  const settings = { scamLinkAction: scamConfig.action };

  let hit: CachedDomain | null = null;
  for (const host of hosts) {
    if (DOMAIN_ALLOWLIST.has(host)) continue;
    hit = matchesMaliciousDomain(host, domains);
    if (hit) break;
  }
  if (!hit) return;

  // Staff are exempt from PUNISHMENT but never from deletion. Two reasons:
  // a compromised mod account must not get a free phishing pass (mod tokens
  // are exactly what phishing crews target), and a fully-invisible exemption
  // makes the feature untestable by the admins most likely to test it.
  // Reviewing domains belongs in the dashboard or partner bot, not live chat.
  let staffExempt = false;
  try {
    const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
    staffExempt = !!member?.permissions?.has?.(PermissionFlagsBits.ManageMessages);
  } catch {}

  const action = settings.scamLinkAction || 'delete';
  console.log(`[GuildSecurity] Scam link hit in guild ${message.guild.id}: ${hit.domain} posted by ${message.author.id} in #${message.channel.id} — action ${action}${staffExempt ? ' (staff: delete-only)' : ''}`);
  await recordSecurityEvent(message.guild.id, 'scam_link', message.author.id, `domain ${hit.domain}, action ${action}${staffExempt ? ', staff-exempt from punishment' : ''}`);

  try { await MaliciousDomain.updateOne({ domain: hit.domain }, { $inc: { hits: 1 } }); } catch {}

  try { await message.delete().catch(() => null); } catch {}

  if ((action === 'timeout' || action === 'kick') && !staffExempt) {
    try {
      const member = await message.guild.members.fetch(message.author.id).catch(() => null);
      if (member && member.id !== message.guild.ownerId && member.moderatable) {
        if (action === 'timeout') {
          await member.timeout(60 * 60 * 1000, `BeSafe scam link posted: ${hit.domain}`).catch(() => null);
        } else {
          await member.send(`You were removed from **${message.guild.name}** for posting a known scam link (${hit.domain}). If your account was compromised, secure it and rejoin.`).catch(() => null);
          await member.kick(`BeSafe scam link posted: ${hit.domain}`).catch(() => null);
        }
      }
    } catch {}
  }

  try {
    await message.channel.send(`🛡️ Removed a message from <@${message.author.id}> - it linked a **known scam domain** flagged across the BeSafe network.`).then((m: any) => setTimeout(() => m.delete().catch(() => null), 15000)).catch(() => null);
  } catch {}

  const fullGuildData = await Guild.findOne({ id: message.guild.id }).lean().catch(() => null);
  await staffAlert(message.guild, fullGuildData,
    `🛡️ **Scam link blocked**: <@${message.author.id}> posted \`${hit.domain}\` in <#${message.channel.id}>.\nAction: ${staffExempt ? 'delete (staff member — no punishment)' : action}. This domain is flagged network-wide${hit.reason ? ` - ${hit.reason}` : ''}.`);
}

// ---------------------------------------------------------------------------
// #9 Modmail
// ---------------------------------------------------------------------------

// Pending guild selection: userId -> { guildIds, expiresAt }
const pendingModmailSelection = new Map<string, { guildIds: string[]; expiresAt: number }>();

async function findMutualModmailGuilds(client: Client, userId: string): Promise<any[]> {
  const guilds = await Guild.find({ 'settings.modmailEnabled': true }).lean();
  const result: any[] = [];
  for (const g of guilds) {
    try {
      const discordGuild = client.guilds.cache.get((g as any).id);
      if (!discordGuild) continue;
      const member = await discordGuild.members.fetch(userId).catch(() => null);
      if (member) result.push(discordGuild);
    } catch {}
  }
  return result;
}

async function openModmailThread(user: any, discordGuild: any, firstMessage: any, client: Client) {
  const guildData = await Guild.findOne({ id: discordGuild.id }).lean();
  const settings = (guildData as any)?.settings || {};
  const channelId = settings.modmailChannelId || settings.staffChannelId;
  if (!channelId) {
    await user.send('That server has modmail enabled but no staff channel configured - please contact their staff another way.').catch(() => null);
    return null;
  }
  const channel = discordGuild.channels.cache.get(channelId) || await discordGuild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || channel.type !== ChannelType.GuildText) {
    await user.send('Modmail is misconfigured in that server - the staff channel is unavailable.').catch(() => null);
    return null;
  }

  const existing = await ModmailThread.findOne({ userId: user.id, guildId: discordGuild.id, status: 'open' });
  if (existing) {
    return existing;
  }

  const threadName = `mm-${(user.username || user.tag || 'user').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 20)}-${user.id.slice(-4)}`;
  const thread = await channel.threads.create({
    name: threadName,
    autoArchiveDuration: 10080,
    reason: `Modmail thread for ${user.tag || user.username}`
  });

  const doc = await new ModmailThread({
    userId: user.id,
    guildId: discordGuild.id,
    channelId: channel.id,
    threadId: thread.id,
    status: 'open'
  }).save();

  await thread.send(
    `📨 **New modmail thread** - <@${user.id}> (${user.tag || user.username}, ID ${user.id})\n` +
    'Reply in this thread to respond to the user. Send `!close` to close the thread.'
  ).catch(() => null);

  await relayModmailMessage(firstMessage, thread);
  return doc;
}

async function relayModmailMessage(message: any, thread: any) {
  const attachments = [...(message.attachments?.values?.() || [])].map((a: any) => a.url).filter(Boolean);
  const content = (message.content || '').trim();
  const body = `<@${message.author.id}>: ${content || '(no text)'}` + (attachments.length ? `\n\n**Attachments:**\n${attachments.join('\n')}` : '');
  await thread.send(body.slice(0, 1900)).catch(() => null);
  await ModmailThread.updateOne({ threadId: thread.id }, { $set: { lastMessageAt: new Date() } }).catch(() => null);
}

async function handleModmailDM(message: any, client: Client) {
  const user = message.author;

  // Continue an open thread
  const open = await ModmailThread.findOne({ userId: user.id, status: 'open' }).sort({ lastMessageAt: -1 });
  if (open) {
    try {
      const thread: any = await client.channels.fetch(open.threadId).catch(() => null);
      if (thread && thread.isThread?.()) {
        await relayModmailMessage(message, thread);
        await message.react('📨').catch(() => null);
        return;
      }
      // Thread vanished - close the record and fall through to reopen
      await ModmailThread.updateOne({ _id: open._id }, { $set: { status: 'closed' } }).catch(() => null);
    } catch {}
  }

  // Pending guild selection - numeric reply picks the guild
  const pending = pendingModmailSelection.get(user.id);
  if (pending && pending.expiresAt > Date.now()) {
    const choice = parseInt((message.content || '').trim(), 10);
    if (choice >= 1 && choice <= pending.guildIds.length) {
      const guildId = pending.guildIds[choice - 1];
      pendingModmailSelection.delete(user.id);
      const discordGuild = client.guilds.cache.get(guildId);
      if (!discordGuild) {
        await message.reply('That server is no longer reachable - please try again later.').catch(() => null);
        return;
      }
      const doc = await openModmailThread(user, discordGuild, message, client);
      if (doc) await message.reply(`📨 Connected to the staff of **${discordGuild.name}** - your messages here are now relayed to them.`).catch(() => null);
      return;
    }
  }

  const mutualGuilds = await findMutualModmailGuilds(client, user.id);
  if (mutualGuilds.length === 0) return; // silent - the bot also uses DMs for other purposes

  if (mutualGuilds.length === 1) {
    const doc = await openModmailThread(user, mutualGuilds[0], message, client);
    if (doc) await message.reply(`📨 Connected to the staff of **${mutualGuilds[0].name}** - your messages here are now relayed to them.`).catch(() => null);
    return;
  }

  // Multiple mutual guilds - ask which one
  pendingModmailSelection.set(user.id, {
    guildIds: mutualGuilds.map(g => g.id),
    expiresAt: Date.now() + 5 * 60 * 1000
  });
  const list = mutualGuilds.map((g, i) => `**${i + 1}.** ${g.name}`).join('\n');
  await message.reply(`📨 You share multiple servers with modmail. Reply with the number of the server whose staff you want to contact:\n\n${list}`).catch(() => null);
}

async function handleModmailThreadMessage(message: any): Promise<boolean> {
  const thread = message.channel;
  const doc = await ModmailThread.findOne({ threadId: thread.id, status: 'open' });
  if (!doc) return false;

  // Ignore the modmail user themselves typing in the thread (rare edge).
  if (message.author.id === doc.userId) return;

  if ((message.content || '').trim().startsWith('!close')) {
    await ModmailThread.updateOne({ _id: doc._id }, { $set: { status: 'closed' } }).catch(() => null);
    try {
      const user = await message.client.users.fetch(doc.userId).catch(() => null);
      await user?.send(`📪 Your modmail thread with **${message.guild?.name || 'the server'}** was closed by staff. Message again any time to open a new one.`).catch(() => null);
    } catch {}
    await thread.send('📪 Thread closed.').catch(() => null);
    await thread.setArchived(true).catch(() => null);
    return true;
  }

  // Relay staff message to the user
  try {
    const user = await message.client.users.fetch(doc.userId).catch(() => null);
    if (!user) return;
    const attachments = [...(message.attachments?.values?.() || [])].map((a: any) => a.url).filter(Boolean);
    const content = (message.content || '').trim();
    const body = `📨 **${message.guild?.name || 'Server'} staff** - ${content || '(attachment)'}` + (attachments.length ? `\n${attachments.join('\n')}` : '');
    await user.send(body.slice(0, 1900)).catch(() => null);
    await ModmailThread.updateOne({ _id: doc._id }, { $set: { lastMessageAt: new Date() } }).catch(() => null);
  } catch {}
  return true;
}

// ---------------------------------------------------------------------------
// #7 Anti-nuke audit monitoring
// ---------------------------------------------------------------------------

interface NukeCounter { timestamps: number[]; triggeredAt: number }
const nukeCounters = new Map<string, NukeCounter>(); // key: guildId:actorId
const NUKE_RETRIGGER_COOLDOWN_MS = 10 * 60 * 1000;

async function trackDestructiveAction(guild: any, auditType: AuditLogEvent, targetId: string, label: string) {
  try {
    const guildData = await Guild.findOne({ id: guild.id }).lean();
    const settings = (guildData as any)?.settings || {};
    if (!settings.antiNukeEnabled) return;

    // Identify the actor from the audit log.
    const logs = await guild.fetchAuditLogs({ type: auditType, limit: 1 }).catch(() => null);
    const entry = logs?.entries?.first?.();
    if (!entry) return;
    // Stale entries attribute incorrectly - only use fresh ones.
    if (Date.now() - entry.createdTimestamp > 15000) return;
    // Channel/role deletes carry the deleted object as target - a mismatch
    // means the latest entry is unrelated to this event.
    if ((auditType === AuditLogEvent.ChannelDelete || auditType === AuditLogEvent.RoleDelete)
      && entry.target && (entry.target as any).id && (entry.target as any).id !== targetId) {
      return;
    }

    const actorId = entry.executor?.id;
    if (!actorId) return;
    if (actorId === guild.ownerId) return; // owner is immune by design
    if (actorId === guild.client.user?.id) return; // the bot's own enforcement actions

    const key = `${guild.id}:${actorId}`;
    const now = Date.now();
    const windowMs = Math.max(10, Number(settings.antiNukeWindowSeconds) || 60) * 1000;
    const threshold = Math.max(2, Number(settings.antiNukeThreshold) || 5);

    const counter = nukeCounters.get(key) || { timestamps: [], triggeredAt: 0 };
    counter.timestamps = counter.timestamps.filter(t => now - t < windowMs);
    counter.timestamps.push(now);
    nukeCounters.set(key, counter);

    if (counter.timestamps.length < threshold) return;
    if (now - counter.triggeredAt < NUKE_RETRIGGER_COOLDOWN_MS) return;
    counter.triggeredAt = now;

    await recordSecurityEvent(guild.id, 'anti_nuke', actorId, `${counter.timestamps.length} destructive actions (${label}) in ${windowMs / 1000}s`);

    const action = settings.antiNukeAction || 'alert';
    let actionNote = 'No automatic action - review immediately.';
    if (action === 'strip') {
      try {
        const member = await guild.members.fetch(actorId).catch(() => null);
        if (member && member.manageable) {
          const strippable = member.roles.cache.filter((r: any) => r.id !== guild.id && !r.managed && r.editable);
          await member.roles.remove(strippable, 'BeSafe anti-nuke: mass destructive actions').catch(() => null);
          actionNote = `**Stripped ${strippable.size} role(s)** from the actor.`;
        } else {
          actionNote = 'Could not strip roles (actor above bot or left).';
        }
      } catch {
        actionNote = 'Role strip failed - review permissions.';
      }
    }

    await staffAlert(guild, guildData,
      `${staffPing(guildData)}🚨 **ANTI-NUKE TRIGGERED**: <@${actorId}> performed **${counter.timestamps.length}** destructive actions (${label}) within **${windowMs / 1000}s**.\n${actionNote}\nUse \`/backup list\` + \`/backup restore\` if damage was done.`);

    counter.timestamps = [];
  } catch (e) {
    console.error('[AntiNuke] error:', e);
  }
}

// ---------------------------------------------------------------------------
// #13 Weekly security digest
// ---------------------------------------------------------------------------

const DIGEST_LABELS: Record<string, string> = {
  raid_detected: '🚨 Raid detections',
  raid_kick: '🥾 Raid-wave kicks',
  scam_link: '🛡️ Scam links blocked',
  ban_evasion: '🎭 Ban evasions caught',
  alt_account: '👶 Fresh-account actions',
  anti_nuke: '💥 Anti-nuke triggers',
  global_ban_hit: '⛔ Global ban join-gate hits',
  custom_banlist_hit: '📋 Custom banlist hits',
  threshold_hit: '📉 Local threshold hits'
};

let digestSchedulerStarted = false;

export function startSecurityDigestScheduler(ctx: GuildSecurityContext) {
  // ClientReady can fire again after a full reconnect — never stack intervals.
  if (digestSchedulerStarted) return;
  digestSchedulerStarted = true;
  const run = async () => {
    try {
      const guilds = await Guild.find({ 'settings.securityDigestEnabled': true }).lean();
      const now = Date.now();
      for (const g of guilds) {
        try {
          if (!ctx.isGuildOwnedByThisShard((g as any).id)) continue;
          const settings = (g as any).settings || {};
          const last = settings.lastSecurityDigestAt ? new Date(settings.lastSecurityDigestAt).getTime() : 0;
          if (now - last < 7 * 24 * 60 * 60 * 1000) continue;

          const staffChannelId = settings.staffChannelId || settings.logChannelId;
          if (!staffChannelId) continue;

          const client = ctx.getGuildDiscordClient((g as any).id);
          const discordGuild = client?.guilds?.cache?.get((g as any).id);
          if (!discordGuild) continue;

          const since = new Date(now - 7 * 24 * 60 * 60 * 1000);
          const events = await GuildSecurityEvent.find({ guildId: (g as any).id, createdAt: { $gte: since } }).lean();

          const counts: Record<string, number> = {};
          for (const e of events) counts[(e as any).type] = (counts[(e as any).type] || 0) + 1;

          const lines = Object.entries(DIGEST_LABELS)
            .filter(([type]) => counts[type])
            .map(([type, label]) => `${label}: **${counts[type]}**`);
          const otherTypes = Object.keys(counts).filter(t => !DIGEST_LABELS[t]);
          for (const t of otherTypes) lines.push(`${t}: **${counts[t]}**`);

          const channel = discordGuild.channels.cache.get(staffChannelId) || await discordGuild.channels.fetch(staffChannelId).catch(() => null);
          if (channel?.isTextBased()) {
            const embed = new EmbedBuilder()
              .setTitle('🛡️ Weekly Security Digest')
              .setColor(0x5865f2)
              .setDescription(lines.length
                ? lines.join('\n')
                : 'Quiet week - no security events recorded. Your join gates and protections are armed.')
              .setFooter({ text: `${events.length} total events in the last 7 days` })
              .setTimestamp();
            await channel.send({ embeds: [embed] }).catch(() => null);
          }

          await Guild.updateOne({ id: (g as any).id }, { $set: { 'settings.lastSecurityDigestAt': new Date() } }).catch(() => null);
        } catch {}
      }
    } catch (e) {
      console.error('[SecurityDigest] scheduler error:', e);
    }
  };
  setTimeout(() => void run(), 60 * 1000);
  setInterval(() => void run(), 60 * 60 * 1000);
}

// ---------------------------------------------------------------------------
// Wiring - call once per client (main bot and each custom bot)
// ---------------------------------------------------------------------------

export function registerGuildSecurityFeatures(targetClient: Client, ctx: GuildSecurityContext) {
  // --- Join pipeline additions (#1 raid tracking, #6 alt policy, #3 evasion) ---
  targetClient.on(Events.GuildMemberAdd, async member => {
    try {
      if (!ctx.shouldHandleGuildOnClient(member.guild?.id, targetClient)) return;
      const [guildData, user] = await Promise.all([
        Guild.findOne({ id: member.guild.id }),
        User.findOne({ id: member.id })
      ]);
      await trackJoinForRaid(member, guildData);
      await applyFreshAccountPolicy(member, guildData, user);
      await detectBanEvasion(member, guildData, user);
    } catch (e) {
      console.error('[GuildSecurity] join pipeline error:', e);
    }
  });

  // --- Message pipeline (#2 scam links in guilds, #9 modmail) ---
  targetClient.on(Events.MessageCreate, async message => {
    try {
      if (message.author?.bot) return;
      if (!message.guild) {
        // DMs: only the main client on shard 0 handles modmail, to avoid
        // double-relaying across shards and custom bots.
        if (targetClient !== ctx.mainClient) return;
        if (ctx.shardConfig && ctx.shardConfig.shardId !== 0) return;
        await handleModmailDM(message, targetClient);
        return;
      }
      if (!ctx.shouldHandleGuildOnClient(message.guild?.id, targetClient)) return;

      if ((message.channel as any)?.isThread?.()) {
        const consumed = await handleModmailThreadMessage(message);
        if (consumed) return;
        // Non-modmail thread — scam links there are still blocked.
      }
      await scanMessageForScamLinks(message);
    } catch (e) {
      console.error('[GuildSecurity] message pipeline error:', e);
    }
  });

  // --- Anti-nuke audit watchers (#7) ---
  targetClient.on(Events.ChannelDelete, async channel => {
    try {
      const guild = (channel as any).guild;
      if (!guild || !ctx.shouldHandleGuildOnClient(guild.id, targetClient)) return;
      await trackDestructiveAction(guild, AuditLogEvent.ChannelDelete, (channel as any).id, 'channel deletions');
    } catch {}
  });
  targetClient.on(Events.GuildRoleDelete as any, async role => {
    try {
      const guild = (role as any).guild;
      if (!guild || !ctx.shouldHandleGuildOnClient(guild.id, targetClient)) return;
      await trackDestructiveAction(guild, AuditLogEvent.RoleDelete, (role as any).id, 'role deletions');
    } catch {}
  });
  targetClient.on(Events.GuildBanAdd, async ban => {
    try {
      const guild = (ban as any).guild;
      if (!guild || !ctx.shouldHandleGuildOnClient(guild.id, targetClient)) return;
      await trackDestructiveAction(guild, AuditLogEvent.MemberBanAdd, (ban as any).user?.id, 'mass bans');
    } catch {}
  });
}
