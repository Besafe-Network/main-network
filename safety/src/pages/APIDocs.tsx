import React, { useState } from 'react';
import { 
  Terminal, 
  Globe, 
  Code2, 
  ShieldCheck, 
  Database, 
  Copy, 
  Check, 
  Search, 
  Play, 
  Bot, 
  FileCheck, 
  Key, 
  Send, 
  RefreshCw, 
  Sparkles, 
  AlertCircle, 
  Lock, 
  ChevronRight, 
  ChevronDown,
  Layers,
  Zap,
  ShieldAlert,
  Sliders,
  CheckCircle2,
  XCircle,
  HelpCircle,
  ExternalLink,
  Shield,
  BookOpen,
  Package,
  FileJson,
  FileCode2,
  Braces
} from 'lucide-react';
import { Link } from 'react-router-dom';

interface EndpointParam {
  name: string;
  type: string;
  location: 'path' | 'query' | 'body' | 'header';
  required: boolean;
  description: string;
}

interface EndpointDoc {
  id: string;
  method: 'GET' | 'POST' | 'DELETE' | 'PUT';
  path: string;
  title: string;
  category: 'User Safety' | 'Age Verification' | 'Threat Watchlist' | 'Reports & Appeals' | 'Enforcement' | 'Custom Banlists' | 'Guild Node Management' | 'Scam Link Defense' | 'AI Evidence Analysis';
  requiresAuth?: boolean;
  description: string;
  params: EndpointParam[];
  sampleBody?: any;
  responseSchema: string;
  defaultSamplePath?: string;
}

export default function APIDocs() {
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://besafe-network.com';
  const [activeLang, setActiveLang] = useState<'curl' | 'js' | 'python' | 'java' | 'csharp' | 'go'>('curl');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedMethod, setSelectedMethod] = useState<string>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live Tester Key & Endpoint state
  const [apiKeyInput, setApiKeyInput] = useState<string>('');
  const [testerEndpoint, setTesterEndpoint] = useState<string | null>('get-user-profile');
  const [testerPathInput, setTesterPathInput] = useState<string>('/api/v2/users/123456789012345678');
  const [testerBodyInput, setTesterBodyInput] = useState<string>('');
  const [testerResult, setTesterResult] = useState<{ status: number; data: any; time: number } | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  const languages = [
    { id: 'curl', name: 'cURL' },
    { id: 'js', name: 'JavaScript' },
    { id: 'python', name: 'Python' },
    { id: 'java', name: 'Java' },
    { id: 'csharp', name: 'C#' },
    { id: 'go', name: 'Go / C++' },
  ];

  const categories = [
    'ALL', 
    'User Safety', 
    'Age Verification', 
    'Threat Watchlist', 
    'Reports & Appeals', 
    'Enforcement', 
    'Custom Banlists', 
    'Guild Node Management',
    'Scam Link Defense',
    'AI Evidence Analysis'
  ];

  const endpoints: EndpointDoc[] = [
    // --- User Safety (read scope) ---
    {
      id: 'get-user-profile',
      method: 'GET',
      path: '/api/v2/users/:userId',
      defaultSamplePath: '/api/v2/users/123456789012345678',
      title: 'Detailed User Safety Profile',
      category: 'User Safety',
      requiresAuth: true,
      description: 'Full safety profile for a Discord User ID or VRChat User ID (usr_...): trust index, threat level, reputation breakdown, ban state with case details, verification status, and linked VRChat accounts. Requires any key tier (read, read/write, or admin).',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'userId', type: 'string', location: 'path', required: true, description: '18-digit Discord Snowflake ID or VRChat User ID (usr_...)' }
      ],
      responseSchema: `{
  "found": true,
  "id": "123456789012345678",
  "username": "example_user",
  "displayName": "Example User",
  "avatarUrl": "https://cdn.discordapp.com/avatars/...",
  "trustIndex": "BLACKLISTED",
  "threatLevel": "CRITICAL",
  "reputation": {
    "score": -20,
    "vouchCount": 0,
    "negativeCount": 5,
    "warningsCount": 2,
    "isTrusted": false
  },
  "ban": {
    "isBanned": true,
    "reason": "Confirmed raid coordination",
    "severity": "permanent",
    "bannedBy": "StaffTeam",
    "bannedAt": "2026-01-15T08:30:00Z",
    "case": {
      "caseNumber": "CASE-4123",
      "title": "Raid Coordination Ring",
      "severity": "permanent",
      "status": "active",
      "evidenceCount": 4
    }
  },
  "flags": {
    "isDangerous": true,
    "isThreat": true,
    "isSuspicious": false,
    "isTrusted": false,
    "isVerified": false,
    "isAdult": false
  },
  "unbanHistory": [],
  "vrchatAccounts": [
    { "vrchatUserId": "usr_8fa091bb-...", "vrchatUsername": "ExampleVRC", "isPrimary": true }
  ],
  "watchlistUrl": "/watchlist/CASE-4123"
}`
    },
    {
      id: 'get-quick-check',
      method: 'GET',
      path: '/api/v2/users/:userId/check',
      defaultSamplePath: '/api/v2/users/123456789012345678/check',
      title: 'Lightweight Threat Check',
      category: 'User Safety',
      requiresAuth: true,
      description: 'Fast boolean safety check optimized for join gates and auto-moderation. No avatar resolution or external lookups — safe to call at high frequency.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'userId', type: 'string', location: 'path', required: true, description: 'Discord Snowflake ID or VRChat User ID' }
      ],
      responseSchema: `{
  "found": true,
  "id": "123456789012345678",
  "isBanned": true,
  "isThreat": true,
  "isDangerous": true,
  "isTrusted": false,
  "isVerified": false,
  "trustIndex": "BLACKLISTED",
  "threatLevel": "CRITICAL",
  "reputationScore": -20,
  "banReason": "Confirmed raid coordination",
  "caseNumber": "CASE-4123"
}`
    },
    {
      id: 'post-check-batch',
      method: 'POST',
      path: '/api/v2/users/check-batch',
      defaultSamplePath: '/api/v2/users/check-batch',
      title: 'Batch Threat Check',
      category: 'User Safety',
      requiresAuth: true,
      description: 'Check up to 100 Discord or VRChat user IDs in a single request — built for partner bots scanning full member rosters. Exact-match only (no fuzzy search); each result is keyed by the input you sent.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'userIds', type: 'array', location: 'body', required: true, description: 'Array of up to 100 Discord snowflakes or VRChat user IDs' }
      ],
      responseSchema: `{
  "count": 2,
  "results": [
    {
      "input": "123456789012345678",
      "found": true,
      "id": "123456789012345678",
      "isBanned": true,
      "isThreat": true,
      "isDangerous": true,
      "isTrusted": false,
      "isVerified": false,
      "trustIndex": "BLACKLISTED",
      "threatLevel": "CRITICAL",
      "reputationScore": -20,
      "banReason": "Confirmed raid coordination",
      "caseNumber": "CASE-4123"
    },
    {
      "input": "usr_8fa091bb-0000-0000-0000-000000000000",
      "found": false,
      "isBanned": false,
      "isThreat": false,
      "isDangerous": false,
      "isTrusted": false,
      "isVerified": false,
      "trustIndex": "ALL CLEAR",
      "threatLevel": "LOW",
      "reputationScore": 0
    }
  ]
}`
    },
    {
      id: 'get-unified-lookup',
      method: 'GET',
      path: '/api/v2/lookup?q=example',
      defaultSamplePath: '/api/v2/lookup?q=example',
      title: 'Cross-Platform Subject Lookup',
      category: 'User Safety',
      requiresAuth: true,
      description: 'Search across Discord IDs, Discord usernames, VRChat user IDs and VRChat usernames. Returns up to 20 matched identities with their high-level safety flags.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'q', type: 'string', location: 'query', required: true, description: 'User ID or username fragment to search for' }
      ],
      responseSchema: `{
  "count": 1,
  "results": [
    {
      "platform": "discord",
      "discordId": "123456789012345678",
      "tag": "example_user",
      "vrchatUserId": "usr_8fa091bb-...",
      "vrchatUsername": "ExampleVRC",
      "isBanned": false,
      "isDangerous": false,
      "reputation": 15,
      "isVerified": true
    }
  ]
}`
    },
    // --- Threat Watchlist (read scope) ---
    {
      id: 'get-watchlist',
      method: 'GET',
      path: '/api/v2/watchlist',
      defaultSamplePath: '/api/v2/watchlist?limit=50',
      title: 'Dangerous Persons Watchlist Feed',
      category: 'Threat Watchlist',
      requiresAuth: true,
      description: 'Curated feed of confirmed high-risk individuals and dangerous ban cases. Combines case-file intelligence with legacy threat records, deduplicated. Supports incremental sync via the since parameter — note that removals are not represented in incremental results, so perform a full sync (no since) periodically to reconcile deletions.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'limit', type: 'number', location: 'query', required: false, description: 'Max entries to return (default 50, max 1000)' },
        { name: 'severity', type: 'string', location: 'query', required: false, description: 'Filter by severity: CRITICAL, HIGH, or MEDIUM' },
        { name: 'since', type: 'string', location: 'query', required: false, description: 'ISO 8601 timestamp for incremental sync — only entries changed since then are returned. Pass the syncedAt value from the previous response on each poll.' }
      ],
      responseSchema: `{
  "count": 1,
  "incremental": false,
  "syncedAt": "2026-02-01T14:30:45.000Z",
  "results": [
    {
      "caseNumber": "CASE-4123",
      "id": "123456789012345678",
      "displayName": "Known Raider",
      "avatarUrl": "https://cdn.discordapp.com/avatars/...",
      "reason": "Coordinated multiple server raids",
      "severity": "CRITICAL",
      "trustIndex": "BLACKLISTED",
      "isBanned": true,
      "status": "active",
      "evidenceCount": 4,
      "discordAccounts": [{ "discordId": "123456789012345678", "username": "raider" }],
      "vrchatAccounts": [],
      "addedAt": "2026-01-15T08:30:00Z",
      "updatedAt": "2026-02-01T10:00:00Z"
    }
  ]
}`
    },
    // --- Enforcement (admin scope) ---
    {
      id: 'post-ban',
      method: 'POST',
      path: '/api/v2/bans',
      defaultSamplePath: '/api/v2/bans',
      title: 'Issue Global Ban',
      category: 'Enforcement',
      requiresAuth: true,
      description: 'Record a global threat ban. The ban is written instantly and cross-platform enforcement (all linked Discord guilds + VRChat groups) is queued and processed in the background. Requires an admin key — issued directly by staff.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'userId', type: 'string', location: 'body', required: true, description: 'Target Discord Snowflake ID' },
        { name: 'reason', type: 'string', location: 'body', required: true, description: 'Reason for global ban' },
        { name: 'vrchatUserId', type: 'string', location: 'body', required: false, description: 'Linked VRChat User ID (usr_...)' },
        { name: 'evidence', type: 'array', location: 'body', required: false, description: 'Array of evidence URLs' }
      ],
      sampleBody: {
        userId: "888777666555444333",
        reason: "Malicious raiding bot execution",
        vrchatUserId: "usr_a1b2c3d4-e5f6-7890",
        evidence: ["https://cdn.partnerbot.com/logs/raid_12.json"]
      },
      responseSchema: `{
  "success": true,
  "banned": true,
  "userId": "888777666555444333",
  "enforcementQueued": true,
  "message": "Global ban recorded. Cross-platform enforcement is processing in the background."
}`
    },
    {
      id: 'delete-ban',
      method: 'DELETE',
      path: '/api/v2/bans/:userId',
      defaultSamplePath: '/api/v2/bans/888777666555444333',
      title: 'Lift Global Ban',
      category: 'Enforcement',
      requiresAuth: true,
      description: 'Lift a global ban. If the subject has an active ban case, the entire case is lifted across all linked accounts. Enforcement is queued and processed in the background. Requires an admin key — issued directly by staff.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'userId', type: 'string', location: 'path', required: true, description: 'Discord Snowflake ID or VRChat User ID to unban' },
        { name: 'reason', type: 'string', location: 'body', required: false, description: 'Reason for lifting the ban' }
      ],
      sampleBody: { reason: "Appeal approved after review" },
      responseSchema: `{
  "success": true,
  "unbanned": true,
  "userId": "888777666555444333",
  "enforcementQueued": true,
  "message": "Global unban recorded. Cross-platform enforcement is processing in the background."
}`
    },
    {
      id: 'post-reputation',
      method: 'POST',
      path: '/api/v2/users/:userId/reputation',
      defaultSamplePath: '/api/v2/users/123456789012345678/reputation',
      title: 'Adjust User Reputation',
      category: 'Enforcement',
      requiresAuth: true,
      description: 'Adjust a subject reputation score. Provide either an absolute delta (clamped to ±50) or a single vouch/flag rating. Requires a read/write or admin key.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'userId', type: 'string', location: 'path', required: true, description: 'Target Discord User ID' },
        { name: 'delta', type: 'number', location: 'body', required: false, description: 'Score adjustment, clamped to ±50' },
        { name: 'rating', type: 'number', location: 'body', required: false, description: '1 (vouch) or -1 (flag) — alternative to delta' },
        { name: 'reason', type: 'string', location: 'body', required: false, description: 'Audit reason for the adjustment' }
      ],
      sampleBody: { delta: -5, reason: "Spamming phishing links" },
      responseSchema: `{
  "success": true,
  "userId": "123456789012345678",
  "previousScore": 15,
  "newScore": 10,
  "trustIndex": "ALL CLEAR"
}`
    },
    {
      id: 'post-verification',
      method: 'POST',
      path: '/api/v2/verifications',
      defaultSamplePath: '/api/v2/verifications',
      title: 'Submit Age Verification',
      category: 'Age Verification',
      requiresAuth: true,
      description: 'Submit an age verification request for investigator review, including ID document and face photo. The user is emailed at the provided address once staff approve or reject. Requires a read/write or admin key.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write or admin API key' },
        { name: 'userId', type: 'string', location: 'body', required: true, description: 'Target Discord User ID' },
        { name: 'idPhoto', type: 'string', location: 'body', required: true, description: 'Base64-encoded ID document photo' },
        { name: 'facePhoto', type: 'string', location: 'body', required: true, description: 'Base64-encoded face photo' },
        { name: 'dob', type: 'string', location: 'body', required: true, description: 'Date of birth (ISO 8601)' },
        { name: 'email', type: 'string', location: 'body', required: true, description: 'User contact email — receives the approval/rejection notification' },
        { name: 'username', type: 'string', location: 'body', required: false, description: 'Display username, helps investigators match the request' }
      ],
      sampleBody: { userId: "123456789012345678", idPhoto: "data:image/jpeg;base64,...", facePhoto: "data:image/jpeg;base64,...", dob: "1999-05-15", email: "member@example.com", username: "CoolMember" },
      responseSchema: `{
  "success": true,
  "requestId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "status": "pending",
  "message": "Verification request queued for investigator review. The user will be emailed once a decision is made."
}`
    },
    {
      id: 'get-verification-request',
      method: 'GET',
      path: '/api/v2/verifications/:requestId',
      defaultSamplePath: '/api/v2/verifications/67a1b2c3d4e5f6a7b8c9d0e1',
      title: 'Check Verification Request Status',
      category: 'Age Verification',
      requiresAuth: true,
      description: 'Poll the review status of a previously submitted age verification request. Any key tier, including read-only. dob is only exposed once approved — never for pending or rejected requests. ID documents are purged after review and are never returned.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'requestId', type: 'string', location: 'path', required: true, description: 'Request ID returned by the submission' }
      ],
      responseSchema: `{
  "requestId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "userId": "123456789012345678",
  "status": "approved",
  "isVerified": true,
  "dob": "1999-05-15",
  "submittedAt": "2026-02-01T10:00:00Z",
  "reviewedAt": "2026-02-02T14:30:00Z"
}`
    },
    {
      id: 'get-user-verification',
      method: 'GET',
      path: '/api/v2/users/:userId/verification',
      defaultSamplePath: '/api/v2/users/123456789012345678/verification',
      title: 'Check User Age Verification',
      category: 'Age Verification',
      requiresAuth: true,
      description: 'The read-tier age check: whether a user is age-verified on BeSafe, plus their date of birth and exact age whenever on file. Any key tier, including read-only. Use isVerified to decide whether the dob is staff-confirmed.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key (any scope)' },
        { name: 'userId', type: 'string', location: 'path', required: true, description: 'Discord User ID to check' }
      ],
      responseSchema: `{
  "userId": "123456789012345678",
  "isVerified": true,
  "dob": "1999-05-15",
  "age": 26,
  "isAdult": true,
  "verifiedAt": "2026-02-02T14:30:00Z"
}`
    },
    // --- Reports & Appeals (write scope) ---
    {
      id: 'post-submit-report',
      method: 'POST',
      path: '/api/v2/reports',
      defaultSamplePath: '/api/v2/reports',
      title: 'Submit Safety Report',
      category: 'Reports & Appeals',
      requiresAuth: true,
      description: 'File a safety report against a subject for moderator review. Returns an access token that can be used to track the report thread. Requires a read/write or admin key.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'targetUserId', type: 'string', location: 'body', required: true, description: 'Subject Discord or VRChat User ID' },
        { name: 'reason', type: 'string', location: 'body', required: true, description: 'Report reason/details' },
        { name: 'reporterUserId', type: 'string', location: 'body', required: false, description: 'Reporter user ID in your system' },
        { name: 'evidence', type: 'array', location: 'body', required: false, description: 'Evidence URLs' }
      ],
      sampleBody: { targetUserId: "888777666555444333", reason: "Distributing malware links", evidence: ["https://example.com/proof.png"] },
      responseSchema: `{
  "success": true,
  "reportId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "accessToken": "9f8e7d6c5b4a..."
}`
    },
    {
      id: 'post-submit-appeal',
      method: 'POST',
      path: '/api/v2/appeals',
      defaultSamplePath: '/api/v2/appeals',
      title: 'Submit Ban Appeal',
      category: 'Reports & Appeals',
      requiresAuth: true,
      description: 'Submit a ban appeal on behalf of a user for administrative review. Returns an access token for tracking the appeal thread. Requires a read/write or admin key.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'userId', type: 'string', location: 'body', required: true, description: 'Appellant Discord or VRChat User ID' },
        { name: 'email', type: 'string', location: 'body', required: true, description: 'Contact email for the appellant' },
        { name: 'reason', type: 'string', location: 'body', required: true, description: 'Appeal justification' }
      ],
      sampleBody: { userId: "888777666555444333", email: "user@example.com", reason: "Ban was issued in error, I was never involved." },
      responseSchema: `{
  "success": true,
  "appealId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "accessToken": "9f8e7d6c5b4a..."
}`
    },
    // --- Scam Link Defense ---
    {
      id: 'post-scam-domains',
      method: 'POST',
      path: '/api/v2/scam-domains',
      defaultSamplePath: '/api/v2/scam-domains',
      title: 'Submit Scam Domains',
      category: 'Scam Link Defense',
      requiresAuth: true,
      description: 'Submit scam/phishing domains to the network blocklist — up to 50 per call. Every protected guild blocks these domains within ~60 seconds of acceptance. Domains are normalized server-side (protocol, www, paths and ports stripped). High-value legitimate platform apexes (discord.com, vercel.app, etc.) are refuse-listed and returned in rejected — subdomains of those platforms remain submittable since scam pages are commonly hosted on them. Requires a read/write or admin key.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'domains', type: 'array', location: 'body', required: true, description: 'Domains or full URLs — max 50 per request' },
        { name: 'reason', type: 'string', location: 'body', required: false, description: 'Audit reason recorded with the submission' }
      ],
      sampleBody: { domains: ["fake-steam-login.com", "https://phish-example.net/claim", "nitro-gift.xyz"], reason: "Phishing campaign reported in our server" },
      responseSchema: `{
  "success": true,
  "submitted": 2,
  "duplicates": 1,
  "rejected": [],
  "domains": ["fake-steam-login.com", "phish-example.net"],
  "message": "2 domain(s) are now propagating to every protected guild (live within ~60s)."
}`
    },
    {
      id: 'post-scam-domains-check',
      method: 'POST',
      path: '/api/v2/scam-domains/check',
      defaultSamplePath: '/api/v2/scam-domains/check',
      title: 'Check Links Against Blocklist',
      category: 'Scam Link Defense',
      requiresAuth: true,
      description: 'Check links or free message text against the network scam blocklist. Matching mirrors enforcement exactly: an exact host or any subdomain of a listed domain counts as blocked. Pass links[] for per-entry verdicts, or text for free message scanning — hostnames are extracted with the same zero-width-obfuscation-resistant logic the enforcement scanner uses and only blocked matches are returned. Any key tier, including read-only.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Any Developer API Key tier' },
        { name: 'links', type: 'array', location: 'body', required: false, description: 'Links/domains to check individually — max 100' },
        { name: 'text', type: 'string', location: 'body', required: false, description: 'Free message text — scanned for blocked hosts (alternative to links)' }
      ],
      sampleBody: { links: ["https://fake-steam-login.com/claim", "discord.com", "evil.phish-example.net"] },
      responseSchema: `{
  "mode": "links",
  "count": 3,
  "blockedCount": 2,
  "results": [
    {
      "input": "https://fake-steam-login.com/claim",
      "domain": "fake-steam-login.com",
      "isBlocked": true,
      "matchedDomain": "fake-steam-login.com",
      "matchType": "exact",
      "reason": "Phishing campaign",
      "since": "2026-01-15T10:30:00Z"
    },
    { "input": "discord.com", "domain": "discord.com", "isBlocked": false, "matchedDomain": null, "matchType": null },
    {
      "input": "evil.phish-example.net",
      "domain": "evil.phish-example.net",
      "isBlocked": true,
      "matchedDomain": "phish-example.net",
      "matchType": "subdomain"
    }
  ]
}`
    },
    // --- AI Evidence Analysis (premium) ---
    {
      id: 'post-evidence-analyze',
      method: 'POST',
      path: '/api/v2/evidence/analyze',
      defaultSamplePath: '/api/v2/evidence/analyze',
      title: 'Analyze Evidence with AI',
      category: 'AI Evidence Analysis',
      requiresAuth: true,
      description: 'Premium-only. Drop a large raw evidence dump — chat logs, moderator notes, drive links, profile links — and receive a structured case file: every Discord/VRChat identifier classified by role, a catalog of the evidence links, a plain-language ban reason ready for the ban endpoint, and a completeness verdict listing exactly what is missing. Evidence links are opened server-side: Google Drive folders are listed, Google Docs/Sheets exported to text, images visually analyzed by the AI — ids discovered inside shared documents validate exactly like the dump itself. Every AI-extracted id/URL is cross-checked against the raw input and fetched contents, so hallucinated identifiers are impossible. Requires a premium API key (any scope) — premium is granted by BeSafe staff. Expect 10–90 seconds per call; rate-limited strictly.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Premium Developer API Key (any scope)' },
        { name: 'content', type: 'string', location: 'body', required: false, description: 'The evidence text dump — max 150,000 characters. Required unless links are provided' },
        { name: 'links', type: 'array', location: 'body', required: false, description: 'Evidence URLs (drive folders, screenshots…) — max 50' },
        { name: 'context', type: 'string', location: 'body', required: false, description: 'Extra instructions/background for the analyzer' },
        { name: 'subjectHint', type: 'string', location: 'body', required: false, description: 'Name or id of the primary suspect, if known' }
      ],
      sampleBody: { content: "Mod report 12/28: user CoolDude (discord 123456789012345678, vrchat usr_c1644b5b-...) was caught grooming a minor. Evidence in the drive folder. Alt: 987654321098765432", links: ["https://drive.google.com/drive/folders/1abc"], context: "Reported by two independent servers" },
      responseSchema: `{
  "success": true,
  "model": "gemini-2.5-flash",
  "processingMs": 8300,
  "analysis": {
    "complete": true,
    "missingInfo": [],
    "reason": "User CoolDude engaged in grooming behavior toward a minor member and rejoined on an alternate account after removal — a critical child-safety violation warranting a permanent network-wide ban.",
    "summary": "Multiple moderators independently reported grooming behavior; chat exports corroborate.",
    "offenses": ["grooming", "ban evasion"],
    "severityRecommendation": "permanent",
    "confidence": "high",
    "primarySubject": {
      "displayName": "CoolDude",
      "discordId": "123456789012345678",
      "vrchatUserId": "usr_c1644b5b-..."
    },
    "discordAccounts": [
      { "id": "123456789012345678", "username": "cooldude", "role": "primary", "profileUrl": "https://discord.com/users/123456789012345678" },
      { "id": "987654321098765432", "username": "", "role": "alt", "profileUrl": "https://discord.com/users/987654321098765432" }
    ],
    "vrchatAccounts": [
      { "id": "usr_c1644b5b-...", "username": "", "role": "primary", "profileUrl": "https://vrchat.com/home/user/usr_c1644b5b-..." }
    ],
    "unclassifiedDiscordIds": ["1355489251010846720"],
    "evidence": [
      { "url": "https://drive.google.com/drive/folders/1abc", "type": "drive", "description": "Screenshot folder shared by moderators" }
    ],
    "counts": { "discordAccounts": 2, "vrchatAccounts": 1, "evidenceLinks": 1, "unclassifiedDiscordIds": 1 }
  }
}`
    },
    // --- Custom Banlists ---
    {
      id: 'get-custom-banlist',
      method: 'GET',
      path: '/api/v2/banlists/:listId',
      defaultSamplePath: '/api/v2/banlists/my-community-list',
      title: 'Fetch Custom Banlist',
      category: 'Custom Banlists',
      requiresAuth: true,
      description: 'Retrieve a custom banlist with all entries. Accepts either the list ObjectId or its exact name. Requires any key tier (read, read/write, or admin).',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key' },
        { name: 'listId', type: 'string', location: 'path', required: true, description: 'Banlist ObjectId or exact name' }
      ],
      responseSchema: `{
  "listId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "name": "my-community-list",
  "entryCount": 2,
  "entries": [
    {
      "id": "67a1b2c3d4e5f6a7b8c9d0e2",
      "type": "discord",
      "targetId": "888777666555444333",
      "reason": "Known scammer",
      "addedAt": "2026-01-15T08:30:00Z"
    }
  ]
}`
    },
    {
      id: 'get-banlist-export',
      method: 'GET',
      path: '/api/v2/banlists/:listId/export',
      defaultSamplePath: '/api/v2/banlists/my-community-list/export?format=json',
      title: 'Export Custom Banlist',
      category: 'Custom Banlists',
      requiresAuth: true,
      description: 'Export all entries of a custom banlist as JSON (default) or CSV. Requires any key tier (read, read/write, or admin).',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key' },
        { name: 'listId', type: 'string', location: 'path', required: true, description: 'Banlist ObjectId or exact name' },
        { name: 'format', type: 'string', location: 'query', required: false, description: 'json (default) or csv' }
      ],
      responseSchema: `[
  {
    "type": "discord",
    "id": "888777666555444333",
    "reason": "Known scammer",
    "addedAt": "2026-01-15T08:30:00Z"
  }
]`
    },
    {
      id: 'post-banlist-entry',
      method: 'POST',
      path: '/api/v2/banlists/:listId/entries',
      defaultSamplePath: '/api/v2/banlists/my-community-list/entries',
      title: 'Add Banlist Entry',
      category: 'Custom Banlists',
      requiresAuth: true,
      description: 'Add a subject to a custom banlist. Enforcement across linked guilds/VRChat groups is queued in the background. Requires an admin key — issued directly by staff.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'listId', type: 'string', location: 'path', required: true, description: 'Banlist ObjectId or exact name' },
        { name: 'type', type: 'string', location: 'body', required: true, description: 'discord or vrchat' },
        { name: 'targetId', type: 'string', location: 'body', required: true, description: 'Discord Snowflake or VRChat User ID' },
        { name: 'reason', type: 'string', location: 'body', required: false, description: 'Reason for blacklisting' }
      ],
      sampleBody: { type: "discord", targetId: "888777666555444333", reason: "Scam links distribution" },
      responseSchema: `{
  "success": true,
  "entryId": "67a1b2c3d4e5f6a7b8c9d0e2",
  "listId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "enforcementQueued": true
}`
    },
    {
      id: 'delete-banlist-entry',
      method: 'DELETE',
      path: '/api/v2/banlists/:listId/entries/:targetId',
      defaultSamplePath: '/api/v2/banlists/my-community-list/entries/888777666555444333',
      title: 'Remove Banlist Entry',
      category: 'Custom Banlists',
      requiresAuth: true,
      description: 'Remove a subject from a custom banlist. Unban enforcement is queued in the background. Requires an admin key — issued directly by staff.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'listId', type: 'string', location: 'path', required: true, description: 'Banlist ObjectId or exact name' },
        { name: 'targetId', type: 'string', location: 'path', required: true, description: 'Entry ID or target ID to remove' }
      ],
      responseSchema: `{
  "success": true,
  "deleted": true,
  "targetId": "888777666555444333",
  "enforcementQueued": true
}`
    },
    // --- Guild Node Management ---
    {
      id: 'get-guild-settings',
      method: 'GET',
      path: '/api/v2/guilds/:guildId/settings',
      defaultSamplePath: '/api/v2/guilds/998877665544332211/settings',
      title: 'Fetch Guild Node Settings',
      category: 'Guild Node Management',
      requiresAuth: true,
      description: 'Retrieve the enforcement configuration of a connected guild node. Requires any key tier (read, read/write, or admin).',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Your issued Developer API Key' },
        { name: 'guildId', type: 'string', location: 'path', required: true, description: 'Discord Guild ID' }
      ],
      responseSchema: `{
  "guildId": "998877665544332211",
  "name": "Example Community",
  "settings": {
    "autoBanEnabled": true,
    "autoUnbanDiscordEnabled": true,
    "vrchatBotEnabled": false,
    "vrchatGroupId": "",
    "staffChannelId": "112233445566778899",
    "logChannelId": "112233445566778899"
  }
}`
    },
    {
      id: 'put-guild-settings',
      method: 'PUT',
      path: '/api/v2/guilds/:guildId/settings',
      defaultSamplePath: '/api/v2/guilds/998877665544332211/settings',
      title: 'Update Guild Node Settings',
      category: 'Guild Node Management',
      requiresAuth: true,
      description: 'Update enforcement configuration for a guild node. Only allowlisted settings keys are accepted; unknown keys are ignored. Requires an admin key — issued directly by staff.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'guildId', type: 'string', location: 'path', required: true, description: 'Discord Guild ID' },
        { name: 'settings', type: 'object', location: 'body', required: true, description: 'Settings object — enforcement (autoBanEnabled, logChannelId), security suite (raidDetectionEnabled, antiNukeEnabled, scamLinkProtectionEnabled, modmailEnabled, minAccountAgeDays, securityDigestEnabled), VRChat (vrchatGroupId, vrchatAutoAcceptJoinRequests)' }
      ],
      sampleBody: { settings: { autoBanEnabled: true, logChannelId: "112233445566778899" } },
      responseSchema: `{
  "success": true,
  "guildId": "998877665544332211",
  "name": "Example Community",
  "settings": {
    "autoBanEnabled": true,
    "logChannelId": "112233445566778899"
  }
}`
    },
    {
      id: 'post-guild-sync-bans',
      method: 'POST',
      path: '/api/v2/guilds/:guildId/sync-bans',
      defaultSamplePath: '/api/v2/guilds/998877665544332211/sync-bans',
      title: 'Trigger Guild Ban Sync',
      category: 'Guild Node Management',
      requiresAuth: true,
      description: 'Re-enforce every globally banned subject into this guild. Runs in the background; the response returns immediately with the number of targets. Requires an admin key — issued directly by staff.',
      params: [
        { name: 'x-api-key', type: 'string', location: 'header', required: true, description: 'Read/write Developer API Key' },
        { name: 'guildId', type: 'string', location: 'path', required: true, description: 'Discord Guild ID' }
      ],
      responseSchema: `{
  "success": true,
  "guildId": "998877665544332211",
  "syncQueued": true,
  "targetsEnforced": 342,
  "syncedAt": "2026-03-02T12:44:10Z"
}`
    },
    // --- Key application (no key required) ---
    {
      id: 'post-apply-api-key',
      method: 'POST',
      path: '/api/v2/keys/apply',
      defaultSamplePath: '/api/v2/keys/apply',
      title: 'Apply for API Key',
      category: 'Reports & Appeals',
      requiresAuth: false,
      description: 'Apply for a Developer API key. Choose tier read (safety intelligence only) or write (full enforcement). Applications are reviewed by staff; approved keys are delivered by email.',
      params: [
        { name: 'projectName', type: 'string', location: 'body', required: true, description: 'Your project or bot name' },
        { name: 'contactEmail', type: 'string', location: 'body', required: true, description: 'Developer contact email' },
        { name: 'intendedUse', type: 'string', location: 'body', required: true, description: 'Intended use case description' },
        { name: 'tier', type: 'string', location: 'body', required: true, description: 'read or write' },
        { name: 'ownerDiscordId', type: 'string', location: 'body', required: false, description: 'Your Discord user ID' },
        { name: 'serverCount', type: 'number', location: 'body', required: false, description: 'Approximate server count' }
      ],
      sampleBody: { projectName: "Guardian Bot", contactEmail: "dev@example.com", intendedUse: "Auto-moderation join gates", tier: "read", serverCount: 40 },
      responseSchema: `{
  "success": true,
  "requestId": "67a1b2c3d4e5f6a7b8c9d0e1",
  "status": "pending",
  "tier": "read",
  "message": "Application submitted for administrative review."
}`
    }
  ];


  // Filtering
  const filteredEndpoints = endpoints.filter(ep => {
    const matchesCategory = selectedCategory === 'ALL' || ep.category === selectedCategory;
    const matchesMethod = selectedMethod === 'ALL' || ep.method === selectedMethod;
    const query = searchQuery.toLowerCase();
    const matchesSearch = 
      ep.title.toLowerCase().includes(query) ||
      ep.path.toLowerCase().includes(query) ||
      ep.description.toLowerCase().includes(query) ||
      ep.category.toLowerCase().includes(query);
    return matchesCategory && matchesMethod && matchesSearch;
  });

  const selectedEndpointObj = endpoints.find(e => e.id === testerEndpoint) || endpoints[0];

  const handleSelectEndpointForTesting = (ep: EndpointDoc) => {
    setTesterEndpoint(ep.id);
    setTesterPathInput(ep.defaultSamplePath || ep.path);
    setTesterBodyInput(ep.sampleBody ? JSON.stringify(ep.sampleBody, null, 2) : '');
    setTesterResult(null);
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleRunTester = async () => {
    if (!selectedEndpointObj) return;
    setIsTesting(true);
    setTesterResult(null);
    const startTime = performance.now();

    try {
      const headers: Record<string, string> = {
        'Accept': 'application/json'
      };

      if (selectedEndpointObj.requiresAuth || apiKeyInput.trim()) {
        headers['x-api-key'] = apiKeyInput.trim();
      }

      const options: RequestInit = {
        method: selectedEndpointObj.method,
        headers
      };

      if (selectedEndpointObj.method !== 'GET' && testerBodyInput.trim()) {
        headers['Content-Type'] = 'application/json';
        options.body = testerBodyInput.trim();
      }

      const res = await fetch(testerPathInput.trim(), options);
      const endTime = performance.now();
      const elapsed = Math.round(endTime - startTime);

      let data: any;
      const text = await res.text();
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }

      setTesterResult({
        status: res.status,
        data,
        time: elapsed
      });
    } catch (err: any) {
      const endTime = performance.now();
      setTesterResult({
        status: 500,
        data: { error: err.message || 'Network request failed' },
        time: Math.round(endTime - startTime)
      });
    } finally {
      setIsTesting(false);
    }
  };

  // Code generator
  const generateSnippet = (ep: EndpointDoc, lang: string) => {
    const fullUrl = `${baseUrl}${ep.defaultSamplePath || ep.path}`;
    const hasAuth = ep.requiresAuth;

    switch (lang) {
      case 'curl': {
        let snippet = `curl -X ${ep.method} "${fullUrl}"`;
        if (hasAuth) {
          snippet += ` \\\n  -H "x-api-key: YOUR_API_KEY"`;
        }
        if (ep.sampleBody) {
          snippet += ` \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(ep.sampleBody)}'`;
        }
        return snippet;
      }
      case 'js': {
        if (ep.method === 'GET') {
          return `// Node.js 18+ or Modern Browser
const response = await fetch("${fullUrl}", {
  headers: {
    ${hasAuth ? '"x-api-key": "YOUR_API_KEY",' : ''}
    "Accept": "application/json"
  }
});
const data = await response.json();
console.log(data);`;
        }
        return `const response = await fetch("${fullUrl}", {
  method: "${ep.method}",
  headers: {
    "Content-Type": "application/json",
    ${hasAuth ? '"x-api-key": "YOUR_API_KEY",' : ''}
    "Accept": "application/json"
  },
  body: JSON.stringify(${JSON.stringify(ep.sampleBody || {}, null, 2)})
});
const data = await response.json();
console.log(data);`;
      }
      case 'python': {
        let snippet = `import requests\n\nurl = "${fullUrl}"\nheaders = {\n`;
        if (hasAuth) snippet += `    "x-api-key": "YOUR_API_KEY",\n`;
        snippet += `    "Accept": "application/json"\n}\n\n`;
        if (ep.sampleBody) {
          snippet += `payload = ${JSON.stringify(ep.sampleBody, null, 4)}\n\nresponse = requests.${ep.method.toLowerCase()}(url, json=payload, headers=headers)\n`;
        } else {
          snippet += `response = requests.${ep.method.toLowerCase()}(url, headers=headers)\n`;
        }
        snippet += `print(response.status_code)\nprint(response.json())`;
        return snippet;
      }
      case 'java': {
        return `// Java 11+ HttpClient
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

public class BeSafeClient {
    public static void main(String[] args) throws Exception {
        HttpClient client = HttpClient.newHttpClient();
        HttpRequest request = HttpRequest.newBuilder()
            .uri(URI.create("${fullUrl}"))
            ${hasAuth ? '.header("x-api-key", "YOUR_API_KEY")' : ''}
            .header("Accept", "application/json")
            ${ep.sampleBody ? `.header("Content-Type", "application/json")
            .method("${ep.method}", HttpRequest.BodyPublishers.ofString("${JSON.stringify(ep.sampleBody).replace(/"/g, '\\"')}"))` : `.${ep.method}()`}
            .build();

        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
        System.out.println(response.statusCode());
        System.out.println(response.body());
    }
}`;
      }
      case 'csharp': {
        return `// C# .NET 6+ HttpClient
using System;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;

class Program {
    static async Task Main() {
        using var client = new HttpClient();
        ${hasAuth ? 'client.DefaultRequestHeaders.Add("x-api-key", "YOUR_API_KEY");' : ''}
        ${ep.sampleBody ? `var content = new StringContent(
            @"${JSON.stringify(ep.sampleBody, null, 2).replace(/"/g, '""')}",
            Encoding.UTF8,
            "application/json"
        );
        var response = await client.${ep.method === 'POST' ? 'PostAsync' : ep.method === 'PUT' ? 'PutAsync' : 'SendAsync'}("${fullUrl}", content);` : `var response = await client.${ep.method === 'GET' ? 'GetAsync' : ep.method === 'DELETE' ? 'DeleteAsync' : 'SendAsync'}("${fullUrl}");`}
        
        string result = await response.Content.ReadAsStringAsync();
        Console.WriteLine(result);
    }
}`;
      }
      case 'go': {
        return `package main

import (
	"fmt"
	"io"
	"net/http"
	${ep.sampleBody ? '"strings"' : ''}
)

func main() {
	client := &http.Client{}
	${ep.sampleBody ? `req, _ := http.NewRequest("${ep.method}", "${fullUrl}", strings.NewReader(\`${JSON.stringify(ep.sampleBody)}\`))` : `req, _ := http.NewRequest("${ep.method}", "${fullUrl}", nil)`}
	${hasAuth ? `req.Header.Set("x-api-key", "YOUR_API_KEY")` : ''}
	${ep.sampleBody ? `req.Header.Set("Content-Type", "application/json")` : ''}

	res, err := client.Do(req)
	if err != nil {
		panic(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	fmt.Println(string(body))
}`;
      }
      default:
        return '';
    }
  };

  return (
    <div className="space-y-12">
      {/* Header Banner */}
      <div className="bg-[#141414] text-[#E4E3E0] p-8 md:p-12 border-4 border-[#141414] shadow-[-8px_8px_0px_0px_rgba(20,20,20,1)] dark:shadow-[-8px_8px_0px_0px_rgba(255,255,255,0.1)] relative overflow-hidden">
        <div className="relative z-10 max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-red-600 text-white font-mono text-xs font-bold uppercase tracking-wider">
            <Zap className="w-3.5 h-3.5" /> BeSafe Network Developer Platform v1.0
          </div>
          <h1 className="text-3xl md:text-5xl font-black tracking-tighter uppercase font-mono">
            Unified API Documentation
          </h1>
          <p className="font-mono text-sm md:text-base opacity-80 leading-relaxed">
            Integrate real-time cross-platform ban enforcement, threat intelligence feeds, age verifications, and custom banlists into your Discord bots, VRChat instances, and community infrastructure.
          </p>
          <div className="flex flex-wrap gap-4 pt-2">
            <Link
              to="/request-api-key"
              className="px-5 py-2.5 bg-amber-500 text-[#141414] font-mono text-xs font-black uppercase hover:bg-amber-400 transition-colors flex items-center gap-2 shadow-[-3px_3px_0px_0px_rgba(255,255,255,0.4)] cursor-pointer"
            >
              <Key className="w-4 h-4" /> Request Developer API Key
            </Link>
            <button 
              type="button"
              onClick={() => scrollToSection('interactive-tester')}
              className="px-5 py-2.5 bg-white text-[#141414] font-mono text-xs font-black uppercase hover:bg-zinc-200 transition-colors flex items-center gap-2 shadow-[-3px_3px_0px_0px_rgba(255,255,255,0.4)] cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" /> Live API Tester
            </button>
            <button 
              type="button"
              onClick={() => scrollToSection('authentication')}
              className="px-5 py-2.5 bg-zinc-800 text-white border border-zinc-700 font-mono text-xs font-bold uppercase hover:bg-zinc-700 transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Key className="w-4 h-4" /> Authentication Guide
            </button>
            <Link 
              to="/developers" 
              className="px-5 py-2.5 bg-indigo-600 text-white font-mono text-xs font-bold uppercase hover:bg-indigo-700 transition-colors flex items-center gap-2 cursor-pointer shadow-[-3px_3px_0px_0px_rgba(99,102,241,0.4)]"
            >
              <Code2 className="w-4 h-4" /> Enterprise Webhook Portal
            </Link>
            <Link 
              to="/report" 
              className="px-5 py-2.5 bg-red-700 text-white font-mono text-xs font-bold uppercase hover:bg-red-800 transition-colors flex items-center gap-2 cursor-pointer shadow-[-3px_3px_0px_0px_rgba(185,28,28,0.4)]"
            >
              <ShieldAlert className="w-4 h-4" /> Submit Report
            </Link>
          </div>
        </div>
      </div>

      {/* Official SDKs */}
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Package className="w-6 h-6 text-red-600" />
          <h2 className="text-2xl font-black tracking-tighter uppercase font-mono">Official SDKs</h2>
        </div>
        <p className="font-mono text-sm opacity-70 max-w-3xl">
          Skip the raw HTTP — our maintained client libraries cover every v2 endpoint with typed responses,
          automatic error handling, and the correct scope requirements baked in.
        </p>
        <div className="grid md:grid-cols-2 gap-6">
          {/* besafe.js */}
          <div className="bg-white dark:bg-[#1A1A1A] border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-4px_4px_0px_0px_rgba(20,20,20,1)] overflow-hidden">
            <div className="p-5 border-b-2 border-[#141414] dark:border-[#3F3F46] flex items-center justify-between">
              <div>
                <p className="font-mono font-black text-lg">besafe.js</p>
                <p className="font-mono text-[10px] text-zinc-500 uppercase">Node.js / TypeScript — npm</p>
              </div>
              <div className="flex gap-2">
                <a href="https://www.npmjs.com/package/besafe.js" target="_blank" rel="noopener noreferrer"
                  className="px-2.5 py-1 bg-red-600 text-white font-mono text-[10px] font-bold uppercase hover:bg-red-700 transition-colors flex items-center gap-1">
                  npm <ExternalLink className="w-3 h-3" />
                </a>
                <a href="https://github.com/Besafe-Network/BeSafe.js" target="_blank" rel="noopener noreferrer"
                  className="px-2.5 py-1 bg-zinc-800 text-white font-mono text-[10px] font-bold uppercase hover:bg-zinc-700 transition-colors flex items-center gap-1">
                  GitHub <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <button
                type="button"
                onClick={() => handleCopy('npm install besafe.js', 'sdk-js-install')}
                className="w-full flex items-center justify-between px-3 py-2 bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 font-mono text-xs hover:border-red-500 transition-colors group cursor-pointer"
              >
                <span><span className="text-zinc-400 select-none">$ </span>npm install besafe.js</span>
                {copiedId === 'sdk-js-install' ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5 text-zinc-400 group-hover:text-red-500" />}
              </button>
              <pre className="p-3 bg-[#141414] text-zinc-300 font-mono text-[11px] leading-relaxed overflow-x-auto">{`import { BeSafeClient } from 'besafe.js';

const client = new BeSafeClient({
  apiKey: 'bs_your_key_here'
});

// Join-gate threat check
const check = await client.users.check('123456789012345678');
if (check.isThreat) {
  console.log(\`Threat: \${check.threatLevel} (\${check.trustIndex})\`);
}`}</pre>
              <p className="font-mono text-[10px] text-zinc-500 leading-relaxed">
                Namespaced methods for all 19 endpoints: users, bans, reports, appeals, verifications,
                watchlist, banlists, guilds, keys — plus typed errors and full .d.ts IntelliSense.
              </p>
            </div>
          </div>

          {/* besafe.py */}
          <div className="bg-white dark:bg-[#1A1A1A] border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-4px_4px_0px_0px_rgba(20,20,20,1)] overflow-hidden">
            <div className="p-5 border-b-2 border-[#141414] dark:border-[#3F3F46] flex items-center justify-between">
              <div>
                <p className="font-mono font-black text-lg">besafe.py</p>
                <p className="font-mono text-[10px] text-zinc-500 uppercase">Python 3.9+ — PyPI, sync + async</p>
              </div>
              <div className="flex gap-2">
                <a href="https://pypi.org/project/besafe.py/" target="_blank" rel="noopener noreferrer"
                  className="px-2.5 py-1 bg-blue-600 text-white font-mono text-[10px] font-bold uppercase hover:bg-blue-700 transition-colors flex items-center gap-1">
                  PyPI <ExternalLink className="w-3 h-3" />
                </a>
                <a href="https://github.com/Besafe-Network/BeSafe.py" target="_blank" rel="noopener noreferrer"
                  className="px-2.5 py-1 bg-zinc-800 text-white font-mono text-[10px] font-bold uppercase hover:bg-zinc-700 transition-colors flex items-center gap-1">
                  GitHub <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <button
                type="button"
                onClick={() => handleCopy('pip install besafe.py', 'sdk-py-install')}
                className="w-full flex items-center justify-between px-3 py-2 bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 font-mono text-xs hover:border-blue-500 transition-colors group cursor-pointer"
              >
                <span><span className="text-zinc-400 select-none">$ </span>pip install besafe.py</span>
                {copiedId === 'sdk-py-install' ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5 text-zinc-400 group-hover:text-blue-500" />}
              </button>
              <pre className="p-3 bg-[#141414] text-zinc-300 font-mono text-[11px] leading-relaxed overflow-x-auto">{`import besafe

client = besafe.Client(api_key="bs_your_key_here")

# Join-gate threat check
check = client.users.check("123456789012345678")
if check["isThreat"]:
    print(f"Threat: {check['threatLevel']}")

# discord.py bots: use besafe.AsyncClient`}</pre>
              <p className="font-mono text-[10px] text-zinc-500 leading-relaxed">
                Sync and asyncio clients with identical coverage — use AsyncClient inside discord.py so
                join-gate checks never block your event loop. Snake_case in, typed responses out.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Stats / Overview Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#1A1A1A] p-5 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-4px_4px_0px_0px_rgba(20,20,20,1)]">
          <p className="font-mono text-xs text-zinc-500 uppercase">Total Endpoints</p>
          <p className="text-2xl font-mono font-black">{endpoints.length}</p>
          <p className="font-mono text-[10px] text-zinc-400 mt-1">Key-Protected v1 & Public Geo</p>
        </div>
        <button 
          type="button"
          onClick={() => handleCopy(`${baseUrl}/api/v2`, 'base-url-card')}
          title="Click to copy Base API URL"
          className="text-left w-full bg-white dark:bg-[#1A1A1A] p-5 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-4px_4px_0px_0px_rgba(20,20,20,1)] hover:border-red-600 dark:hover:border-red-500 hover:shadow-[-6px_6px_0px_0px_rgba(220,38,38,0.8)] transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <p className="font-mono text-xs text-zinc-500 uppercase">Base API URL</p>
            <span className="p-1 rounded bg-zinc-100 dark:bg-zinc-800 group-hover:bg-red-100 dark:group-hover:bg-red-950/60 transition-colors">
              {copiedId === 'base-url-card' ? (
                <Check className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-zinc-500 group-hover:text-red-600 dark:group-hover:text-red-400" />
              )}
            </span>
          </div>
          <p className="font-mono font-bold text-xs truncate mt-1 text-red-600 dark:text-red-400">
            {baseUrl}/api/v2
          </p>
          <p className="font-mono text-[10px] text-zinc-400 mt-1 flex items-center justify-between">
            <span>HTTPS RESTful JSON</span>
            <span className="text-[9px] font-bold uppercase text-zinc-500 group-hover:text-red-600 dark:group-hover:text-red-400">
              {copiedId === 'base-url-card' ? '✓ Copied' : 'Click to copy'}
            </span>
          </p>
        </button>
        <div className="bg-white dark:bg-[#1A1A1A] p-5 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-4px_4px_0px_0px_rgba(20,20,20,1)]">
          <p className="font-mono text-xs text-zinc-500 uppercase">Platforms Supported</p>
          <p className="text-xl font-mono font-black">Discord + VRChat</p>
          <p className="font-mono text-[10px] text-zinc-400 mt-1">Cross-platform ID resolution</p>
        </div>
        <div className="bg-white dark:bg-[#1A1A1A] p-5 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-4px_4px_0px_0px_rgba(20,20,20,1)]">
          <p className="font-mono text-xs text-zinc-500 uppercase">Response Formats</p>
          <p className="text-xl font-mono font-black">JSON & CSV</p>
          <p className="font-mono text-[10px] text-zinc-400 mt-1">RFC 8259 Standard</p>
        </div>
      </div>

      {/* OpenAPI 3.1 Specification */}
      <div className="bg-white dark:bg-[#1A1A1A] p-6 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-6px_6px_0px_0px_rgba(20,20,20,1)] space-y-5">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-red-100 dark:bg-red-900/40 border border-red-500">
            <Braces className="w-5 h-5 text-red-600 dark:text-red-400" />
          </div>
          <div>
            <h3 className="font-mono font-bold text-base uppercase">OpenAPI 3.1 Specification</h3>
            <p className="font-mono text-xs text-zinc-500">The entire v2 surface, machine-readable — no key required</p>
          </div>
        </div>
        <p className="font-mono text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
          Every endpoint on this page is described in a canonical OpenAPI 3.1 document — scopes, request bodies,
          response shapes, and error codes included. Import it into <strong>Swagger UI</strong>, <strong>Postman</strong>,
          or <strong>Insomnia</strong> for interactive exploration, or feed it to a code generator
          (<code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5">openapi-generator</code>,{' '}
          <code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5">openapi-typescript</code>) to scaffold
          typed clients in any language. Both formats serve identical content with permissive CORS, so browser-based
          tooling can fetch them directly.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-zinc-900 text-zinc-200 p-3 font-mono text-xs rounded border border-zinc-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileJson className="w-4 h-4 text-green-400 flex-shrink-0" />
              <a href={`${baseUrl}/api/v2/openapi.json`} target="_blank" rel="noreferrer" className="truncate hover:text-red-400 underline decoration-zinc-600 underline-offset-2">
                {baseUrl}/api/v2/openapi.json
              </a>
            </div>
            <button
              onClick={() => handleCopy(`${baseUrl}/api/v2/openapi.json`, 'openapi-json')}
              className="p-1 hover:text-white flex-shrink-0"
              title="Copy JSON spec URL"
            >
              {copiedId === 'openapi-json' ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="bg-zinc-900 text-zinc-200 p-3 font-mono text-xs rounded border border-zinc-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileCode2 className="w-4 h-4 text-amber-400 flex-shrink-0" />
              <a href={`${baseUrl}/api/v2/openapi.yaml`} target="_blank" rel="noreferrer" className="truncate hover:text-red-400 underline decoration-zinc-600 underline-offset-2">
                {baseUrl}/api/v2/openapi.yaml
              </a>
            </div>
            <button
              onClick={() => handleCopy(`${baseUrl}/api/v2/openapi.yaml`, 'openapi-yaml')}
              className="p-1 hover:text-white flex-shrink-0"
              title="Copy YAML spec URL"
            >
              {copiedId === 'openapi-yaml' ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
        <div className="bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 space-y-2">
          <p className="font-mono text-[11px] font-bold uppercase text-zinc-500">Quickstart — no install viewers</p>
          <div className="font-mono text-xs text-zinc-700 dark:text-zinc-300 space-y-1.5">
            <p>
              <strong>Swagger UI:</strong>{' '}
              <a
                href={`https://petstore.swagger.io/?url=${encodeURIComponent(`${baseUrl}/api/v2/openapi.json`)}`}
                target="_blank"
                rel="noreferrer"
                className="text-red-600 dark:text-red-400 underline underline-offset-2 break-all"
              >
                open this spec in the hosted explorer →
              </a>
            </p>
            <p><strong>Postman / Insomnia:</strong> Import → paste the JSON or YAML URL above.</p>
            <p>
              <strong>TypeScript types:</strong>{' '}
              <code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5 text-[11px]">npx openapi-typescript {`${baseUrl}/api/v2/openapi.json`} -o besafe-api.d.ts</code>
            </p>
          </div>
        </div>
      </div>

      {/* Authentication & Rate Limiting Section */}
      <div id="authentication" className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#1A1A1A] p-6 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-6px_6px_0px_0px_rgba(20,20,20,1)] space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-100 dark:bg-amber-900/40 border border-amber-500">
              <Key className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <h3 className="font-mono font-bold text-base uppercase">Authentication & Headers</h3>
              <p className="font-mono text-xs text-zinc-500">Required on all /api/v2/* endpoints</p>
            </div>
          </div>
          <p className="font-mono text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
            All <code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5">/api/v2/*</code> developer endpoints require a valid Developer API key passed via the <code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5">x-api-key</code> header. Keys are issued in three scopes: <strong>read</strong> (safety intelligence only), <strong>write</strong> (adds community contributions — filing reports, appeals, and reputation adjustments), and <strong>admin</strong> (full enforcement — global bans/unbans, verification submissions, guild and banlist management; issued directly by BeSafe staff, not through the public application). Only the Geo Compliance endpoints (<code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5">/api/geo</code>) are open without an API key:
          </p>
          <div className="bg-zinc-900 text-zinc-200 p-3 font-mono text-xs rounded border border-zinc-800 flex justify-between items-center">
            <code>x-api-key: your_issued_developer_api_key</code>
            <button 
              onClick={() => handleCopy('x-api-key: your_issued_developer_api_key', 'auth-header')}
              className="p-1 hover:text-white"
            >
              {copiedId === 'auth-header' ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="font-mono text-[11px] text-zinc-500">
              Need a Developer API key? Apply online in under a minute.
            </p>
            <Link
              to="/request-api-key"
              className="px-3 py-1.5 bg-amber-500 text-[#141414] font-mono text-[11px] font-black uppercase hover:bg-amber-400 transition-colors shrink-0"
            >
              Request API Key →
            </Link>
          </div>
        </div>

        <div className="bg-white dark:bg-[#1A1A1A] p-6 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-6px_6px_0px_0px_rgba(20,20,20,1)] space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-100 dark:bg-blue-900/40 border border-blue-500">
              <Zap className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h3 className="font-mono font-bold text-base uppercase">Rate Limits & Reliability</h3>
              <p className="font-mono text-xs text-zinc-500">Distributed Global Edge Protection</p>
            </div>
          </div>
          <div className="space-y-2 font-mono text-xs text-zinc-700 dark:text-zinc-300">
            <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800">
              <span>Public Unauthenticated Queries:</span>
              <span className="font-bold">60 req / min per IP</span>
            </div>
            <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800">
              <span>Any API Key (read / write / admin):</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">UNLIMITED (No Rate Limit)</span>
            </div>
            <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800">
              <span>VRChat Group Sync Interval:</span>
              <span className="font-bold text-amber-600">Throttled (1200ms)</span>
            </div>
          </div>
          <p className="font-mono text-[11px] text-zinc-500">
            HTTP 429 Too Many Requests will include a <code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5">Retry-After</code> header indicating cooldown duration in seconds.
          </p>
        </div>
      </div>

      {/* Interactive Live API Tester Section */}
      <div id="interactive-tester" className="bg-[#141414] text-[#E4E3E0] p-6 md:p-8 border-4 border-[#141414] shadow-[-8px_8px_0px_0px_rgba(20,20,20,1)] dark:shadow-[-8px_8px_0px_0px_rgba(255,255,255,0.1)] space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-green-500/20 text-green-400 border border-green-500/50">
              <Play className="w-5 h-5 fill-current" />
            </div>
            <div>
              <h2 className="font-mono text-xl font-bold uppercase tracking-tight">Interactive Live API Console</h2>
              <p className="font-mono text-xs opacity-70">Execute test requests in real-time against the live BeSafe Network backend.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-zinc-400 uppercase">Active API Key:</span>
            <input 
              type="text" 
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Active key (x-api-key)"
              className="bg-zinc-900 border border-zinc-700 px-3 py-1 text-xs font-mono text-zinc-100 focus:outline-none focus:border-red-500 w-56"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Request Configurator */}
          <div className="lg:col-span-6 space-y-4">
            <div>
              <label className="block font-mono text-xs uppercase text-zinc-400 mb-1">Target Endpoint</label>
              <select 
                value={selectedEndpointObj.id}
                onChange={(e) => {
                  const ep = endpoints.find(x => x.id === e.target.value);
                  if (ep) handleSelectEndpointForTesting(ep);
                }}
                className="w-full bg-zinc-900 border border-zinc-700 p-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-red-500"
              >
                {endpoints.map(ep => (
                  <option key={ep.id} value={ep.id}>
                    [{ep.method}] {ep.path} — {ep.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-xs uppercase text-zinc-400 mb-1">Request Path / URL</label>
              <div className="flex">
                <span className={`px-3 py-2 text-xs font-mono font-black text-white flex items-center ${
                  selectedEndpointObj.method === 'GET' ? 'bg-blue-600' :
                  selectedEndpointObj.method === 'POST' ? 'bg-green-600' :
                  selectedEndpointObj.method === 'PUT' ? 'bg-amber-600' : 'bg-red-600'
                }`}>
                  {selectedEndpointObj.method}
                </span>
                <input 
                  type="text" 
                  value={testerPathInput}
                  onChange={(e) => setTesterPathInput(e.target.value)}
                  className="flex-1 bg-zinc-900 border border-zinc-700 px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-red-500"
                />
              </div>
            </div>

            {selectedEndpointObj.method !== 'GET' && (
              <div>
                <label className="block font-mono text-xs uppercase text-zinc-400 mb-1">JSON Request Body</label>
                <textarea 
                  value={testerBodyInput}
                  onChange={(e) => setTesterBodyInput(e.target.value)}
                  rows={6}
                  placeholder="{}"
                  className="w-full bg-zinc-900 border border-zinc-700 p-3 font-mono text-xs text-zinc-100 focus:outline-none focus:border-red-500"
                />
              </div>
            )}

            <button 
              onClick={handleRunTester}
              disabled={isTesting}
              className="w-full py-3 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-mono text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-colors shadow-[-4px_4px_0px_0px_rgba(255,255,255,0.2)]"
            >
              {isTesting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" /> Dispatching Request...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" /> Send Request Now
                </>
              )}
            </button>
          </div>

          {/* Response Inspector */}
          <div className="lg:col-span-6 space-y-4">
            <div className="flex items-center justify-between">
              <label className="block font-mono text-xs uppercase text-zinc-400">Response Inspector</label>
              {testerResult && (
                <div className="flex items-center gap-3 font-mono text-xs">
                  <span className={`px-2 py-0.5 font-bold ${
                    testerResult.status >= 200 && testerResult.status < 300 
                      ? 'bg-green-500/20 text-green-400 border border-green-500/40' 
                      : 'bg-red-500/20 text-red-400 border border-red-500/40'
                  }`}>
                    HTTP {testerResult.status}
                  </span>
                  <span className="text-zinc-400">{testerResult.time} ms</span>
                </div>
              )}
            </div>

            <div className="bg-zinc-950 border border-zinc-800 p-4 h-[260px] overflow-auto font-mono text-xs text-zinc-300 relative rounded">
              {testerResult ? (
                <pre>{JSON.stringify(testerResult.data, null, 2)}</pre>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-zinc-500 space-y-2">
                  <Terminal className="w-8 h-8 opacity-40" />
                  <p>Click "Send Request Now" above to inspect real-time server output.</p>
                </div>
              )}
              {testerResult && (
                <button 
                  onClick={() => handleCopy(JSON.stringify(testerResult.data, null, 2), 'tester-output')}
                  className="absolute top-2 right-2 p-1.5 bg-zinc-800 text-zinc-400 hover:text-white rounded text-[10px] flex items-center gap-1"
                >
                  {copiedId === 'tester-output' ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-[#1A1A1A] p-6 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-6px_6px_0px_0px_rgba(20,20,20,1)] space-y-4">
        <div className="flex flex-col md:flex-row gap-4 justify-between items-start md:items-center">
          {/* Search */}
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 absolute left-3 top-3.5 text-zinc-400" />
            <input 
              type="text"
              placeholder="Search endpoints by path, title, parameter, or keywords..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 bg-zinc-50 dark:bg-zinc-900 border border-[#141414] dark:border-[#3F3F46] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          {/* Method Filter */}
          <div className="flex items-center gap-1 border border-[#141414] dark:border-[#3F3F46] p-1 bg-zinc-50 dark:bg-zinc-900">
            {['ALL', 'GET', 'POST', 'PUT', 'DELETE'].map(m => (
              <button
                key={m}
                onClick={() => setSelectedMethod(m)}
                className={`px-3 py-1 font-mono text-[11px] font-bold uppercase transition-colors ${
                  selectedMethod === m 
                    ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' 
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-black dark:hover:text-white'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {/* Categories Bar */}
        <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 font-mono text-xs uppercase font-bold transition-all ${
                selectedCategory === cat 
                  ? 'bg-red-600 text-white shadow-[-2px_2px_0px_0px_rgba(20,20,20,1)]' 
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Language Selector Bar */}
      <div className="flex items-center justify-between bg-zinc-200 dark:bg-zinc-900 px-4 py-2 border-2 border-[#141414] dark:border-[#3F3F46]">
        <span className="font-mono text-xs uppercase font-bold text-zinc-600 dark:text-zinc-400 flex items-center gap-2">
          <Code2 className="w-4 h-4" /> Code Examples Language:
        </span>
        <div className="flex items-center gap-1">
          {languages.map(l => (
            <button
              key={l.id}
              onClick={() => setActiveLang(l.id as any)}
              className={`px-3 py-1 font-mono text-xs font-bold transition-colors ${
                activeLang === l.id 
                  ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' 
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-black dark:hover:text-white'
              }`}
            >
              {l.name}
            </button>
          ))}
        </div>
      </div>

      {/* Endpoints List */}
      <div className="space-y-8">
        {filteredEndpoints.length === 0 ? (
          <div className="bg-white dark:bg-[#1A1A1A] p-12 text-center border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-6px_6px_0px_0px_rgba(20,20,20,1)] space-y-3">
            <AlertCircle className="w-10 h-10 mx-auto text-zinc-400" />
            <p className="font-mono font-bold text-sm uppercase">No Endpoints Match Your Filter</p>
            <p className="font-mono text-xs text-zinc-500">Try adjusting your search keywords or resetting the category filter.</p>
            <button 
              onClick={() => { setSelectedCategory('ALL'); setSelectedMethod('ALL'); setSearchQuery(''); }}
              className="px-4 py-2 bg-[#141414] text-white font-mono text-xs uppercase font-bold"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          filteredEndpoints.map(ep => (
            <div 
              key={ep.id}
              id={ep.id}
              className="bg-white dark:bg-[#1A1A1A] border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-8px_8px_0px_0px_rgba(20,20,20,1)] overflow-hidden transition-all"
            >
              {/* Endpoint Header */}
              <div className="p-6 border-b border-[#141414] dark:border-[#3F3F46] flex flex-col md:flex-row md:items-center justify-between gap-4 bg-zinc-50 dark:bg-zinc-900/50">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2.5 py-1 text-xs font-mono font-black text-white ${
                      ep.method === 'GET' ? 'bg-blue-600' :
                      ep.method === 'POST' ? 'bg-green-600' :
                      ep.method === 'PUT' ? 'bg-amber-600' : 'bg-red-600'
                    }`}>
                      {ep.method}
                    </span>
                    <span className="font-mono text-sm font-black text-[#141414] dark:text-[#E4E3E0]">
                      {ep.path}
                    </span>
                    {ep.requiresAuth && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 dark:bg-amber-900/40 border border-amber-500 text-amber-800 dark:text-amber-300 font-mono text-[10px] font-bold uppercase">
                        <Lock className="w-3 h-3" /> API Key Required
                      </span>
                    )}
                    <span className="px-2 py-0.5 bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-mono text-[10px] uppercase">
                      {ep.category}
                    </span>
                  </div>
                  <h3 className="font-mono text-lg font-black text-[#141414] dark:text-[#E4E3E0]">
                    {ep.title}
                  </h3>
                  <p className="font-mono text-xs text-zinc-600 dark:text-zinc-400">
                    {ep.description}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => handleSelectEndpointForTesting(ep)}
                    className="px-3 py-1.5 bg-white dark:bg-zinc-800 border border-[#141414] dark:border-[#3F3F46] hover:bg-zinc-100 font-mono text-xs font-bold uppercase flex items-center gap-1 shadow-[-2px_2px_0px_0px_rgba(20,20,20,1)]"
                  >
                    <Play className="w-3.5 h-3.5 fill-current text-green-600" /> Test In Console
                  </button>
                  <button 
                    onClick={() => handleCopy(`${baseUrl}${ep.path}`, `path-${ep.id}`)}
                    className="px-3 py-1.5 bg-white dark:bg-zinc-800 border border-[#141414] dark:border-[#3F3F46] hover:bg-zinc-100 font-mono text-xs font-bold uppercase flex items-center gap-1 shadow-[-2px_2px_0px_0px_rgba(20,20,20,1)]"
                  >
                    {copiedId === `path-${ep.id}` ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>URL</span>
                  </button>
                </div>
              </div>

              {/* Endpoint Parameters & Body */}
              <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-6 space-y-4">
                  <h4 className="font-mono text-xs uppercase font-black tracking-wider text-zinc-500">
                    Parameters & Headers ({ep.params.length})
                  </h4>
                  {ep.params.length === 0 ? (
                    <p className="font-mono text-xs text-zinc-400 italic">No parameters required for this endpoint.</p>
                  ) : (
                    <div className="border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
                      <table className="w-full text-left font-mono text-xs">
                        <thead className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                          <tr>
                            <th className="p-2.5">Field</th>
                            <th className="p-2.5">Location</th>
                            <th className="p-2.5">Type</th>
                            <th className="p-2.5">Description</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                          {ep.params.map(p => (
                            <tr key={p.name} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                              <td className="p-2.5 font-bold text-zinc-900 dark:text-zinc-100">
                                {p.name}
                                {p.required && <span className="text-red-500 ml-1">*</span>}
                              </td>
                              <td className="p-2.5 text-zinc-500 uppercase text-[10px]">{p.location}</td>
                              <td className="p-2.5 text-zinc-500 font-mono text-[11px]">{p.type}</td>
                              <td className="p-2.5 text-zinc-600 dark:text-zinc-400">{p.description}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {ep.sampleBody && (
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center justify-between">
                        <h4 className="font-mono text-xs uppercase font-black tracking-wider text-zinc-500">
                          Sample Request Body (JSON)
                        </h4>
                        <button 
                          onClick={() => handleCopy(JSON.stringify(ep.sampleBody, null, 2), `body-${ep.id}`)}
                          className="font-mono text-[10px] text-zinc-500 hover:text-black dark:hover:text-white flex items-center gap-1"
                        >
                          {copiedId === `body-${ep.id}` ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
                          Copy JSON
                        </button>
                      </div>
                      <pre className="p-3 bg-zinc-900 text-zinc-200 font-mono text-xs rounded border border-zinc-800 overflow-x-auto">
                        {JSON.stringify(ep.sampleBody, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Code Snippet & Response Preview */}
                <div className="lg:col-span-6 space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="font-mono text-xs uppercase font-black tracking-wider text-zinc-500 flex items-center gap-1.5">
                        <Code2 className="w-3.5 h-3.5" /> {languages.find(l => l.id === activeLang)?.name} Snippet
                      </h4>
                      <button 
                        onClick={() => handleCopy(generateSnippet(ep, activeLang), `snip-${ep.id}`)}
                        className="font-mono text-[10px] text-zinc-500 hover:text-black dark:hover:text-white flex items-center gap-1"
                      >
                        {copiedId === `snip-${ep.id}` ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
                        Copy Snippet
                      </button>
                    </div>
                    <pre className="p-3.5 bg-zinc-950 text-zinc-200 font-mono text-xs rounded border border-zinc-800 overflow-x-auto max-h-56">
                      <code>{generateSnippet(ep, activeLang)}</code>
                    </pre>
                  </div>

                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between">
                      <h4 className="font-mono text-xs uppercase font-black tracking-wider text-zinc-500">
                        200 OK Response Schema
                      </h4>
                      <button 
                        onClick={() => handleCopy(ep.responseSchema, `resp-${ep.id}`)}
                        className="font-mono text-[10px] text-zinc-500 hover:text-black dark:hover:text-white flex items-center gap-1"
                      >
                        {copiedId === `resp-${ep.id}` ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
                        Copy Schema
                      </button>
                    </div>
                    <pre className="p-3.5 bg-zinc-900 text-zinc-300 font-mono text-xs rounded border border-zinc-800 overflow-x-auto max-h-56">
                      <code>{ep.responseSchema}</code>
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Error Codes Reference */}
      <div className="bg-white dark:bg-[#1A1A1A] p-6 border-2 border-[#141414] dark:border-[#3F3F46] shadow-[-6px_6px_0px_0px_rgba(20,20,20,1)] space-y-4">
        <h3 className="font-mono font-bold text-base uppercase flex items-center gap-2">
          <HelpCircle className="w-5 h-5 text-red-600" /> HTTP Status & Error Code Reference
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono text-xs">
          <div className="p-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <span className="font-black text-green-600">200 OK / 201 Created</span>
            <p className="text-zinc-500 mt-1">Request successfully executed and output payload returned.</p>
          </div>
          <div className="p-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <span className="font-black text-amber-600">400 Bad Request</span>
            <p className="text-zinc-500 mt-1">Missing required fields or invalid Snowflake / VRChat ID format.</p>
          </div>
          <div className="p-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <span className="font-black text-red-600">401 Unauthorized</span>
            <p className="text-zinc-500 mt-1">Missing or invalid <code className="text-zinc-700 dark:text-zinc-300">x-api-key</code> header for elevated endpoints.</p>
          </div>
          <div className="p-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <span className="font-black text-red-600">403 Forbidden</span>
            <p className="text-zinc-500 mt-1">API Key lacks required permission level for target guild or bot operation.</p>
          </div>
          <div className="p-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <span className="font-black text-purple-600">429 Too Many Requests</span>
            <p className="text-zinc-500 mt-1">Rate limit exceeded. Check the <code className="text-zinc-700 dark:text-zinc-300">Retry-After</code> header.</p>
          </div>
          <div className="p-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <span className="font-black text-zinc-600 dark:text-zinc-400">500 Server Error</span>
            <p className="text-zinc-500 mt-1">Internal server exception. Incidents are automatically logged to staff dashboard.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
