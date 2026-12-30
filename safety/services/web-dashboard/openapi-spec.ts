import yaml from 'js-yaml';

// ---------------------------------------------------------------------------
// OpenAPI 3.1 specification for the BeSafe Network Developer API v2.
//
// Authored as a TypeScript module rather than a YAML file on purpose: the
// production build bundles the server with esbuild into a single file, so a
// loose .yaml would need separate Docker COPY handling and fragile runtime
// path resolution. Bundled, the spec travels inside the artifact, is
// typechecked at compile time, and is serialized to JSON or YAML on demand.
//
// Source of truth: services/web-dashboard/routes/api-v2.ts — keep in sync.
// ---------------------------------------------------------------------------

const ERROR_SCHEMA = {
  type: 'object',
  properties: {
    error: { type: 'string', description: 'Human-readable error message' },
    scope: { type: 'string', description: 'The caller key\'s effective scope — present on scope failures', enum: ['read', 'write', 'admin'] },
    requiredScope: { type: 'string', description: 'The scope the endpoint requires — present on admin-scope failures' },
  },
  required: ['error'],
} as const;

const RESPONSES = {
  badRequest: { description: 'Validation failure — the response error message names the missing/invalid field', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  unauthorized: { description: 'Missing or invalid API key', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  forbiddenSpam: { description: 'Rejected as automated/malformed — heuristic scanner detection refused the submission. Nothing was stored; real applicants should re-apply with genuine project details', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  forbiddenWrite: { description: 'Key scope insufficient — this endpoint needs a read/write or admin key', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  forbiddenAdmin: { description: 'Key scope insufficient — this endpoint needs an admin key. `requiredScope: "admin"` is included', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  notFound: { description: 'Resource not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  serverError: { description: 'Internal server error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  rateLimited: { description: 'Rate limit exceeded — back off and retry', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
} as const;

const QUICK_CHECK_PROPERTIES = {
  found: { type: 'boolean', description: 'Whether any record exists for this identifier' },
  isBanned: { type: 'boolean' },
  isThreat: { type: 'boolean', description: 'Banned or dangerous — the join-gate decision bit' },
  isDangerous: { type: 'boolean' },
  isTrusted: { type: 'boolean' },
  isVerified: { type: 'boolean', description: 'Age-verified by staff' },
  trustIndex: { type: 'string', description: 'Dynamic trust classification, e.g. TRUSTED / ALL CLEAR / BLACKLISTED' },
  threatLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
  reputationScore: { type: 'integer' },
} as const;

const USER_ID_DESCRIPTION = 'Discord snowflake, VRChat `usr_...` ID, or a full vrchat.com profile link — links resolve to the bare ID server-side';

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'BeSafe Network Developer API',
    version: '2.0.0',
    description: `Cross-platform safety intelligence for Discord + VRChat communities.

The v2 API exposes the BeSafe Network's trust infrastructure: user threat checks, the dangerous-persons watchlist, global ban enforcement, custom banlists, age verification, and the network scam-link blocklist.

## Authentication

All endpoints except key application require an API key, passed either as the \`x-api-key\` header or as a Bearer token. Keys carry one of three scopes:

| Scope | Capabilities |
|---|---|
| \`read\` | Threat checks, profiles, watchlist, lookups, scam-link checks |
| \`write\` | Everything in \`read\`, plus reports, appeals, reputation adjustments, age-verification submissions, scam-domain submissions |
| \`admin\` | Everything in \`write\`, plus bans, unbans, account linking, guild settings, ban-sync triggers, banlist management. Issued directly by BeSafe staff |

Scope failures return \`403\` with the key's effective \`scope\` (and \`requiredScope\` for admin endpoints).

## Enforcement is asynchronous

Ban/unban endpoints return \`202\` immediately — cross-platform enforcement (every linked Discord guild + VRChat group) is queued and processed in the background.

## Rate limits

Submission-style endpoints are rate-limited per key. \`429\` responses mean back off.

## SDKs

Official clients: [\`besafe.js\`](https://www.npmjs.com/package/besafe.js) (Node/TypeScript) and [\`besafe-py\`](https://pypi.org/project/besafe-py/) (Python, sync + async).`,
    contact: {
      name: 'BeSafe Network',
      url: 'https://besafe-network.com',
    },
  },
  servers: [
    { url: 'https://besafe-network.com', description: 'Production' },
  ],
  security: [{ apiKeyHeader: [] }, { bearerAuth: [] }],
  tags: [
    { name: 'User Safety', description: 'Threat checks and full safety profiles' },
    { name: 'Age Verification', description: 'Staff-reviewed age verification' },
    { name: 'Threat Watchlist', description: 'Dangerous-persons feed and search' },
    { name: 'Custom Banlists', description: 'Community-curated banlist reads' },
    { name: 'Reports & Appeals', description: 'Community moderation submissions' },
    { name: 'Enforcement', description: 'Global bans — admin keys only' },
    { name: 'Guild Node Management', description: 'Per-guild configuration' },
    { name: 'Scam Link Defense', description: 'Network-wide scam/phishing domain blocklist' },
    { name: 'Developer Keys', description: 'Key application and introspection' },
  ],
  paths: {
    // ------------------------------------------------------------------
    // Developer keys
    // ------------------------------------------------------------------
    '/api/v2/keys/me': {
      get: {
        tags: ['Developer Keys'],
        summary: 'Introspect the calling key',
        description: 'Returns the key\'s effective scope and metadata. Lets integrations verify their tier without probing a mutating endpoint. Any valid key.',
        operationId: 'getKeyInfo',
        responses: {
          '200': {
            description: 'Key metadata',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    botName: { type: 'string' },
                    scope: { type: 'string', enum: ['read', 'write', 'admin'], description: 'Legacy keys created before scopes existed report write' },
                    isPremium: { type: 'boolean', description: 'Premium keys may call the AI evidence-analysis endpoints' },
                    keyPrefix: { type: ['string', 'null'] },
                    createdAt: { type: ['string', 'null'], format: 'date-time' },
                  },
                },
                example: { botName: 'guardian-bot', scope: 'admin', isPremium: true, keyPrefix: 'bs_a1b2c3d4', createdAt: '2026-01-10T12:00:00Z' },
              },
            },
          },
          '401': RESPONSES.unauthorized,
        },
      },
    },
    '/api/v2/keys/apply': {
      post: {
        tags: ['Developer Keys'],
        summary: 'Apply for an API key',
        description: 'Open application for a Developer API key — no existing key required. Applications are reviewed by staff and approved keys are emailed out.',
        operationId: 'applyForKey',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['projectName', 'contactEmail', 'intendedUse'],
                properties: {
                  projectName: { type: 'string', description: 'Bot or project name', maxLength: 100 },
                  ownerDiscordId: { type: 'string', description: 'Discord ID of the owner', maxLength: 40 },
                  contactEmail: { type: 'string', format: 'email', maxLength: 254 },
                  intendedUse: { type: 'string', description: 'What the integration does — minimum 10 characters', minLength: 10, maxLength: 2000 },
                  serverCount: { type: 'integer', minimum: 1 },
                  tier: { type: 'string', enum: ['read', 'write'], description: 'Requested tier — anything other than read defaults to write' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Application queued for review',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    requestId: { type: 'string' },
                    status: { type: 'string' },
                    tier: { type: 'string' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '403': RESPONSES.forbiddenSpam,
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/keys/status': {
      get: {
        tags: ['Developer Keys'],
        summary: 'Check key application status',
        description: 'Poll application status by email or requestId. No key required.',
        operationId: 'getKeyApplicationStatus',
        security: [],
        parameters: [
          { name: 'email', in: 'query', schema: { type: 'string', format: 'email' }, description: 'Applicant email — returns up to 10 most recent applications' },
          { name: 'requestId', in: 'query', schema: { type: 'string' }, description: 'Application ID returned by the apply call' },
        ],
        responses: {
          '200': {
            description: 'Matching applications and any issued keys',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    count: { type: 'integer' },
                    applications: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          requestId: { type: 'string' },
                          botName: { type: 'string' },
                          botId: { type: 'string' },
                          serverCount: { type: 'integer' },
                          developerEmail: { type: 'string' },
                          status: { type: 'string' },
                          tier: { type: 'string' },
                          createdAt: { type: 'string', format: 'date-time' },
                        },
                      },
                    },
                    issuedKeys: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          botName: { type: 'string' },
                          botId: { type: 'string' },
                          scope: { type: 'string' },
                          isRevoked: { type: 'boolean' },
                          createdAt: { type: 'string', format: 'date-time' },
                          lastUsedAt: { type: ['string', 'null'], format: 'date-time' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '404': RESPONSES.notFound,
        },
      },
    },

    // ------------------------------------------------------------------
    // User Safety (read tier)
    // ------------------------------------------------------------------
    '/api/v2/users/{userId}': {
      get: {
        tags: ['User Safety'],
        summary: 'Full safety profile',
        description: 'Complete profile: trust index, reputation, ban state with evidence, flags, and every known linked Discord/VRChat account. Unknown identifiers return `found: false` rather than 404.',
        operationId: 'getUserProfile',
        parameters: [
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' }, description: USER_ID_DESCRIPTION },
        ],
        responses: {
          '200': {
            description: 'Safety profile (or clean record)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UserProfile' },
                example: {
                  found: true,
                  id: '888777666555444333',
                  username: 'troublemaker',
                  displayName: 'TroubleMaker',
                  trustIndex: 'BLACKLISTED',
                  threatLevel: 'CRITICAL',
                  reputation: { score: -12, vouchCount: 0, negativeCount: 8, warningsCount: 2, isTrusted: false },
                  ban: { isBanned: true, reason: 'CSAM distribution', severity: 'permanent', bannedAt: '2026-01-02T10:00:00Z', evidence: ['https://imgur.com/abc'], case: { caseNumber: 'CASE-1042', severity: 'permanent', status: 'active', evidenceCount: 3 } },
                  flags: { isDangerous: true, isThreat: true, isSuspicious: false, isTrusted: false, isVerified: false, isAdult: false },
                  vrchatAccounts: [{ vrchatUserId: 'usr_c1644b5b-3ca2-4525-96e4-bde0b731d9a5', vrchatUsername: 'TroubleMaker', isPrimary: true }],
                  discordAccounts: [{ discordId: '888777666555444333', username: 'troublemaker', isPrimary: true }],
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
        },
      },
    },
    '/api/v2/users/{userId}/check': {
      get: {
        tags: ['User Safety'],
        summary: 'Lightweight threat check',
        description: 'Fast boolean threat verdict — designed for join-gate and hot-path decisions. No avatar resolution or worker round-trips.',
        operationId: 'checkUser',
        parameters: [
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' }, description: USER_ID_DESCRIPTION },
        ],
        responses: {
          '200': {
            description: 'Threat verdict',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ...QUICK_CHECK_PROPERTIES,
                    id: { type: 'string' },
                    banReason: { type: ['string', 'null'] },
                    caseNumber: { type: ['string', 'null'] },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
        },
      },
    },
    '/api/v2/users/check-batch': {
      post: {
        tags: ['User Safety'],
        summary: 'Batch threat check',
        description: 'Up to 100 exact Discord/VRChat IDs in one round trip — built for member-roster scans. Exact-match only; use single-user endpoints for fuzzy lookups. Full vrchat.com profile links are accepted and normalized for matching, while the caller\'s original input is echoed in each result\'s `input` field.',
        operationId: 'checkUserBatch',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['userIds'],
                properties: {
                  userIds: {
                    type: 'array',
                    maxItems: 100,
                    items: { type: 'string' },
                    description: 'Discord snowflakes, usr_ IDs, or vrchat.com profile links',
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Per-input verdicts in request order',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    count: { type: 'integer' },
                    results: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          input: { type: 'string', description: 'The caller\'s original input string, unmodified' },
                          ...QUICK_CHECK_PROPERTIES,
                          id: { type: 'string' },
                          banReason: { type: ['string', 'null'] },
                          caseNumber: { type: ['string', 'null'] },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/users/{userId}/verification': {
      get: {
        tags: ['Age Verification'],
        summary: 'Age verification status',
        description: 'The read-tier age check primitive. Stable response shape — `dob`/`age` are always present but null for unverified users; `isVerified` tells consumers whether the data is staff-confirmed.',
        operationId: 'getUserVerification',
        parameters: [
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' }, description: USER_ID_DESCRIPTION },
        ],
        responses: {
          '200': {
            description: 'Verification status',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    userId: { type: 'string' },
                    isVerified: { type: 'boolean' },
                    dob: { type: ['string', 'null'], format: 'date', description: 'Only exposed for verified users' },
                    age: { type: ['integer', 'null'] },
                    isAdult: { type: 'boolean' },
                    verifiedAt: { type: ['string', 'null'], format: 'date-time' },
                  },
                },
                example: { userId: '888777666555444333', isVerified: true, dob: '1999-05-15', age: 26, isAdult: true, verifiedAt: '2026-01-12T09:00:00Z' },
              },
            },
          },
          '401': RESPONSES.unauthorized,
        },
      },
    },

    // ------------------------------------------------------------------
    // Watchlist + lookup (read tier)
    // ------------------------------------------------------------------
    '/api/v2/lookup': {
      get: {
        tags: ['Threat Watchlist'],
        summary: 'Cross-platform search',
        description: 'Search by exact ID or username fragment across both platforms. Full vrchat.com profile links resolve to the bare ID.',
        operationId: 'lookup',
        parameters: [
          { name: 'q', in: 'query', required: true, schema: { type: 'string' }, description: 'ID, username fragment, or vrchat.com profile link' },
        ],
        responses: {
          '200': {
            description: 'Up to 20 matches',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    count: { type: 'integer' },
                    results: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          platform: { type: 'string', enum: ['discord', 'vrchat'] },
                          discordId: { type: ['string', 'null'] },
                          tag: { type: ['string', 'null'] },
                          vrchatUserId: { type: ['string', 'null'] },
                          vrchatUsername: { type: ['string', 'null'] },
                          isBanned: { type: 'boolean' },
                          isDangerous: { type: 'boolean' },
                          reputation: { type: 'integer' },
                          isVerified: { type: 'boolean' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
        },
      },
    },
    '/api/v2/watchlist': {
      get: {
        tags: ['Threat Watchlist'],
        summary: 'Dangerous-persons feed',
        description: `The network watchlist — dangerous users and active ban cases, newest changes first.

**Incremental sync:** pass \`since\` (use the previous response's \`syncedAt\`) to receive only entries changed since then. Removals are not represented in incremental results — run a full sync (no \`since\`) periodically to reconcile deletions.`,
        operationId: 'getWatchlist',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 1000 }, description: 'Max results (default 50, cap 1000)' },
          { name: 'severity', in: 'query', schema: { type: 'string', enum: ['MEDIUM', 'HIGH', 'CRITICAL'] }, description: 'Filter to a severity band' },
          { name: 'since', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'Incremental sync watermark — ISO 8601' },
        ],
        responses: {
          '200': {
            description: 'Watchlist entries',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    incremental: { type: 'boolean' },
                    syncedAt: { type: 'string', format: 'date-time', description: 'Pass back as since for the next incremental sync' },
                    count: { type: 'integer' },
                    results: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          caseNumber: { type: ['string', 'null'] },
                          id: { type: 'string' },
                          displayName: { type: 'string' },
                          avatarUrl: { type: ['string', 'null'] },
                          reason: { type: ['string', 'null'] },
                          severity: { type: 'string', enum: ['MEDIUM', 'HIGH', 'CRITICAL'] },
                          trustIndex: { type: 'string' },
                          isBanned: { type: 'boolean' },
                          status: { type: 'string' },
                          evidenceCount: { type: 'integer' },
                          discordAccounts: { type: 'array', items: { type: 'object', properties: { discordId: { type: 'string' }, username: { type: 'string' } } } },
                          vrchatAccounts: { type: 'array', items: { type: 'object', properties: { vrchatUserId: { type: 'string' }, vrchatUsername: { type: 'string' } } } },
                          addedAt: { type: 'string', format: 'date-time' },
                          updatedAt: { type: 'string', format: 'date-time' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
        },
      },
    },

    // ------------------------------------------------------------------
    // Custom banlists
    // ------------------------------------------------------------------
    '/api/v2/banlists/{listId}': {
      get: {
        tags: ['Custom Banlists'],
        summary: 'Banlist detail',
        description: 'Full custom banlist with entries. `listId` accepts the ObjectId, exact name, or slug-style name variant.',
        operationId: 'getBanlist',
        parameters: [
          { name: 'listId', in: 'path', required: true, schema: { type: 'string' }, description: 'ObjectId or exact banlist name' },
        ],
        responses: {
          '200': {
            description: 'Banlist with all entries',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    listId: { type: 'string' },
                    name: { type: 'string' },
                    entryCount: { type: 'integer' },
                    entries: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'string' },
                          type: { type: 'string', enum: ['discord', 'vrchat'] },
                          targetId: { type: 'string' },
                          reason: { type: 'string' },
                          addedAt: { type: 'string', format: 'date-time' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
          '404': RESPONSES.notFound,
        },
      },
    },
    '/api/v2/banlists/{listId}/export': {
      get: {
        tags: ['Custom Banlists'],
        summary: 'Export banlist',
        description: 'Export as a JSON array (default) or CSV download with `format=csv`.',
        operationId: 'exportBanlist',
        parameters: [
          { name: 'listId', in: 'path', required: true, schema: { type: 'string' }, description: 'ObjectId or exact banlist name' },
          { name: 'format', in: 'query', schema: { type: 'string', enum: ['json', 'csv'], default: 'json' } },
        ],
        responses: {
          '200': {
            description: 'Export payload — JSON array or CSV text depending on format',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['discord', 'vrchat'] },
                      id: { type: 'string' },
                      reason: { type: 'string' },
                      addedAt: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
              'text/csv': {
                schema: { type: 'string', description: 'CSV with header row: type,id,reason,addedAt' },
              },
            },
          },
          '401': RESPONSES.unauthorized,
          '404': RESPONSES.notFound,
        },
      },
    },
    '/api/v2/banlists/{listId}/entries': {
      post: {
        tags: ['Enforcement'],
        summary: 'Add banlist entry',
        description: 'Add a subject to a custom banlist. Enforcement is queued immediately for guilds subscribed to the list. Admin keys only.',
        operationId: 'addBanlistEntry',
        parameters: [
          { name: 'listId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['type', 'targetId'],
                properties: {
                  type: { type: 'string', enum: ['discord', 'vrchat'] },
                  targetId: { type: 'string', description: 'Discord snowflake or usr_ ID' },
                  reason: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Entry added, enforcement queued',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    entryId: { type: 'string' },
                    listId: { type: 'string' },
                    enforcementQueued: { type: 'boolean' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
          '404': RESPONSES.notFound,
          '409': { description: 'Subject already present in this banlist', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        },
      },
    },
    '/api/v2/banlists/{listId}/entries/{targetId}': {
      delete: {
        tags: ['Enforcement'],
        summary: 'Remove banlist entry',
        description: 'Remove by entry ID or target ID. Removal enforcement (unban) is queued for subscribed guilds. Admin keys only.',
        operationId: 'removeBanlistEntry',
        parameters: [
          { name: 'listId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'targetId', in: 'path', required: true, schema: { type: 'string' }, description: 'Entry _id or the subject target ID' },
        ],
        responses: {
          '200': {
            description: 'Entry removed',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    deleted: { type: 'boolean' },
                    targetId: { type: 'string' },
                    enforcementQueued: { type: 'boolean' },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
          '404': RESPONSES.notFound,
        },
      },
    },

    // ------------------------------------------------------------------
    // Enforcement (admin tier)
    // ------------------------------------------------------------------
    '/api/v2/bans': {
      post: {
        tags: ['Enforcement'],
        summary: 'Issue a global ban',
        description: `Ban a subject network-wide. Enforcement is asynchronous — the ban is recorded instantly and cross-platform enforcement (all linked Discord guilds + VRChat groups) processes in the background.

**Multi-account bans:** pass \`vrchatUserIds\` and/or \`discordIds\` arrays to link alt accounts at creation time. Every linked account lands on the same ban case, is enforced together, and lifts together. VRChat profile links are accepted anywhere a usr_ ID is.`,
        operationId: 'createBan',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['userId', 'reason'],
                properties: {
                  userId: { type: 'string', description: USER_ID_DESCRIPTION },
                  reason: { type: 'string' },
                  vrchatUserId: { type: 'string', description: 'Legacy single VRChat ID — merged into vrchatUserIds', deprecated: true },
                  vrchatUserIds: { type: 'array', items: { type: 'string' }, description: 'VRChat accounts to link — ids or profile links' },
                  discordIds: { type: 'array', items: { type: 'string' }, description: 'Extra Discord alt snowflakes to link' },
                  evidence: { type: 'array', items: { type: 'string' }, description: 'Evidence URLs attached to the case' },
                },
              },
            },
          },
        },
        responses: {
          '202': {
            description: 'Ban recorded, enforcement queued',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    banned: { type: 'boolean' },
                    userId: { type: 'string' },
                    caseNumber: { type: ['string', 'null'] },
                    linkedAccounts: {
                      type: 'object',
                      properties: { discord: { type: 'integer' }, vrchat: { type: 'integer' } },
                      description: 'Count of accounts recorded on the ban case',
                    },
                    enforcementQueued: { type: 'boolean' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
        },
      },
    },
    '/api/v2/bans/{userId}/accounts': {
      post: {
        tags: ['Enforcement'],
        summary: 'Link accounts to a ban case',
        description: 'Attach newly-discovered alt accounts to the subject\'s existing ban case. Enforcement fires **only** for genuinely new accounts — already-banned case members are never re-notified. Bans predating the case system get a retroactive case without re-pinging the banned user. Admin keys only.',
        operationId: 'linkBanAccounts',
        parameters: [
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' }, description: USER_ID_DESCRIPTION },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  discordIds: { type: 'array', items: { type: 'string' } },
                  vrchatUserIds: { type: 'array', items: { type: 'string' }, description: 'IDs or full profile links' },
                },
                description: 'At least one valid entry across the two arrays is required',
              },
            },
          },
        },
        responses: {
          '202': {
            description: 'Accounts linked, enforcement queued per new account',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    caseNumber: { type: 'string' },
                    linkedAccounts: {
                      type: 'object',
                      properties: { discord: { type: 'integer' }, vrchat: { type: 'integer' } },
                    },
                    enforcementQueued: { type: 'boolean' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': { description: 'No valid IDs provided, or the user has no active ban', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
          '404': { description: 'User not found in the network', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        },
      },
    },
    '/api/v2/bans/{userId}': {
      delete: {
        tags: ['Enforcement'],
        summary: 'Lift a global ban',
        description: 'Case-aware unban: when the subject has an active ban case, the **entire case** (all linked accounts) is lifted together. Admin keys only.',
        operationId: 'liftBan',
        parameters: [
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' }, description: USER_ID_DESCRIPTION },
        ],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { reason: { type: 'string', description: 'Audit reason for the lift' } },
              },
            },
          },
        },
        responses: {
          '202': {
            description: 'Unban recorded, enforcement queued',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    unbanned: { type: 'boolean' },
                    userId: { type: 'string' },
                    enforcementQueued: { type: 'boolean' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
        },
      },
    },
    '/api/v2/guilds/{guildId}/sync-bans': {
      post: {
        tags: ['Enforcement'],
        summary: 'Trigger guild ban sync',
        description: 'Re-enforce every globally banned/threat subject into one guild, processed in the background. Built for backfilling a freshly-joined guild. Admin keys only.',
        operationId: 'syncGuildBans',
        parameters: [
          { name: 'guildId', in: 'path', required: true, schema: { type: 'string' }, description: 'Discord guild snowflake' },
        ],
        responses: {
          '202': {
            description: 'Sync queued',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    guildId: { type: 'string' },
                    syncQueued: { type: 'boolean' },
                    targetsEnforced: { type: 'integer' },
                    syncedAt: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
        },
      },
    },

    // ------------------------------------------------------------------
    // Reports & appeals + reputation (write tier)
    // ------------------------------------------------------------------
    '/api/v2/reports': {
      post: {
        tags: ['Reports & Appeals'],
        summary: 'Submit a safety report',
        description: 'File a report for moderator review. Returns an `accessToken` the reporter can use to follow the thread.',
        operationId: 'submitReport',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['targetUserId', 'reason'],
                properties: {
                  targetUserId: { type: 'string', description: 'Subject Discord or VRChat user ID' },
                  reason: { type: 'string' },
                  evidence: { type: 'array', items: { type: 'string' }, description: 'Evidence URLs' },
                  reporterUserId: { type: 'string', description: 'Reporter ID in your system — recorded alongside the integration name' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Report filed',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    reportId: { type: 'string' },
                    accessToken: { type: 'string', description: 'Token for tracking the report thread' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenWrite,
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/appeals': {
      post: {
        tags: ['Reports & Appeals'],
        summary: 'Submit a ban appeal',
        description: 'File an appeal on behalf of a banned user. Returns an `accessToken` for thread tracking.',
        operationId: 'submitAppeal',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['userId', 'email', 'reason'],
                properties: {
                  userId: { type: 'string' },
                  email: { type: 'string', format: 'email', description: 'Appellant contact email' },
                  reason: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Appeal filed',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    appealId: { type: 'string' },
                    accessToken: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenWrite,
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/users/{userId}/reputation': {
      post: {
        tags: ['Reports & Appeals'],
        summary: 'Adjust reputation',
        description: 'Either a direct score `delta` (clamped to ±50) or a single vouch/flag `rating` recorded per-rater.',
        operationId: 'adjustReputation',
        parameters: [
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' }, description: 'Discord snowflake' },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  delta: { type: 'integer', minimum: -50, maximum: 50, description: 'Direct score adjustment — clamped to ±50' },
                  rating: { type: 'integer', enum: [1, -1], description: 'Single vouch (+1) or flag (−1) — alternative to delta' },
                  raterId: { type: 'string', description: 'Your system\'s rater identity — dedupes repeated vouches' },
                  reason: { type: 'string' },
                },
                description: 'delta or rating required',
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Adjusted score',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    userId: { type: 'string' },
                    previousScore: { type: 'integer' },
                    newScore: { type: 'integer' },
                    trustIndex: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenWrite,
        },
      },
    },

    // ------------------------------------------------------------------
    // Age verification writes
    // ------------------------------------------------------------------
    '/api/v2/verifications': {
      post: {
        tags: ['Age Verification'],
        summary: 'Submit age verification',
        description: 'Queue an age verification request for investigator review. The user is emailed at the supplied address once staff approve or reject — that notification requirement is why email is mandatory.',
        operationId: 'submitVerification',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['userId', 'idPhoto', 'facePhoto', 'dob', 'email'],
                properties: {
                  userId: { type: 'string' },
                  idPhoto: { type: 'string', description: 'Base64-encoded ID photo' },
                  facePhoto: { type: 'string', description: 'Base64-encoded selfie/face photo' },
                  dob: { type: 'string', format: 'date', description: 'ISO date such as 1998-04-23' },
                  email: { type: 'string', format: 'email', description: 'Receives the outcome notification' },
                  username: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Queued for review',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    requestId: { type: 'string' },
                    status: { type: 'string', enum: ['pending'] },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenWrite,
          '409': { description: 'A verification request is already pending for this user — includes the existing requestId', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/verifications/{requestId}': {
      get: {
        tags: ['Age Verification'],
        summary: 'Poll verification status',
        description: 'Check a submission\'s review state. `dob` is only exposed once approved — never for pending or rejected requests.',
        operationId: 'getVerificationRequest',
        parameters: [
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'Request status',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    requestId: { type: 'string' },
                    userId: { type: 'string' },
                    status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
                    isVerified: { type: 'boolean' },
                    dob: { type: 'string', format: 'date', description: 'Present only when approved' },
                    submittedAt: { type: 'string', format: 'date-time' },
                    reviewedAt: { type: ['string', 'null'], format: 'date-time' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '404': RESPONSES.notFound,
        },
      },
    },

    // ------------------------------------------------------------------
    // Guild node management
    // ------------------------------------------------------------------
    '/api/v2/guilds/{guildId}/settings': {
      get: {
        tags: ['Guild Node Management'],
        summary: 'Get guild settings',
        description: 'Guild node configuration. Unregistered guilds return a sensible default template rather than 404. Secrets (custom bot tokens) are never exposed.',
        operationId: 'getGuildSettings',
        parameters: [
          { name: 'guildId', in: 'path', required: true, schema: { type: 'string' }, description: 'Discord guild snowflake' },
        ],
        responses: {
          '200': {
            description: 'Guild settings',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    guildId: { type: 'string' },
                    name: { type: 'string' },
                    settings: { $ref: '#/components/schemas/GuildSettings' },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
        },
      },
      put: {
        tags: ['Guild Node Management'],
        summary: 'Update guild settings',
        description: 'Merge allowlisted settings keys — anything not in the allowlist is silently dropped, so mass-assignment is impossible. Keys may be passed at top level or nested under `settings`. Admin keys only.',
        operationId: 'updateGuildSettings',
        parameters: [
          { name: 'guildId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Display name for the guild node' },
                  settings: { $ref: '#/components/schemas/GuildSettings' },
                },
              },
              example: { settings: { scamLinkProtectionEnabled: true, scamLinkAction: 'timeout', verificationEnabled: true } },
            },
          },
        },
        responses: {
          '200': {
            description: 'Updated guild state',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    guildId: { type: 'string' },
                    name: { type: 'string' },
                    settings: { $ref: '#/components/schemas/GuildSettings' },
                  },
                },
              },
            },
          },
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenAdmin,
        },
      },
    },

    // ------------------------------------------------------------------
    // Scam link defense
    // ------------------------------------------------------------------
    '/api/v2/scam-domains': {
      post: {
        tags: ['Scam Link Defense'],
        summary: 'Submit scam domains',
        description: `Push scam/phishing domains onto the network blocklist — up to 50 per call. Every protected guild blocks them within ~60 seconds of acceptance.

Domains are normalized server-side (protocol, \`www.\`, paths and ports stripped). High-value legitimate platform apexes (discord.com, vercel.app, …) are refuse-listed and returned in \`rejected\` — but **subdomains of those platforms remain submittable** on purpose, since scam pages are commonly hosted on them.`,
        operationId: 'submitScamDomains',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['domains'],
                properties: {
                  domains: { type: 'array', maxItems: 50, items: { type: 'string' }, description: 'Domains or full URLs' },
                  reason: { type: 'string', description: 'Audit reason recorded with the submission' },
                },
              },
              example: { domains: ['fake-steam-login.com', 'https://phish-example.net/claim'], reason: 'Phishing campaign reported in our server' },
            },
          },
        },
        responses: {
          '202': {
            description: 'Submission processed — per-entry outcome in the body',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    submitted: { type: 'integer', description: 'Newly added count' },
                    duplicates: { type: 'integer', description: 'Already present — no-op count' },
                    rejected: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { input: { type: 'string' }, error: { type: 'string' } },
                      },
                      description: 'Per-entry rejection reasons (invalid format, protected platform)',
                    },
                    domains: { type: 'array', items: { type: 'string' }, description: 'Normalized domains newly accepted' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': RESPONSES.forbiddenWrite,
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/scam-domains/check': {
      post: {
        tags: ['Scam Link Defense'],
        summary: 'Check links against the blocklist',
        description: `Two modes in one route:

- **\`links\` mode** — up to 100 links/domains, per-entry verdicts with exact/subdomain match detail
- **\`text\` mode** — free message text; hostnames extracted with zero-width-obfuscation-resistant logic identical to the enforcement scanner, only blocked matches returned

Matching mirrors enforcement exactly: an exact host or any subdomain of a listed domain counts as blocked. Any key tier, including read-only.`,
        operationId: 'checkScamLinks',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  links: { type: 'array', maxItems: 100, items: { type: 'string' }, description: 'Links/domains to check individually' },
                  text: { type: 'string', description: 'Free message text — scanned for blocked hosts (takes precedence over links)' },
                },
                description: 'Provide links or text',
              },
              examples: {
                links: { value: { links: ['https://fake-steam-login.com/claim', 'discord.com'] } },
                text: { value: { text: 'hey check out my nitro giveaway at scam-example.com' } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Verdicts — shape depends on mode',
            content: {
              'application/json': {
                schema: {
                  oneOf: [
                    {
                      type: 'object',
                      title: 'Links mode',
                      properties: {
                        mode: { type: 'string', enum: ['links'] },
                        count: { type: 'integer' },
                        blockedCount: { type: 'integer' },
                        results: {
                          type: 'array',
                          items: { $ref: '#/components/schemas/ScamCheckResult' },
                        },
                      },
                    },
                    {
                      type: 'object',
                      title: 'Text mode',
                      properties: {
                        mode: { type: 'string', enum: ['text'] },
                        hostsScanned: { type: 'integer' },
                        isBlocked: { type: 'boolean', description: 'True when any extracted host is blocked' },
                        blockedCount: { type: 'integer' },
                        blocked: {
                          type: 'array',
                          items: { $ref: '#/components/schemas/ScamCheckResult' },
                          description: 'Only the blocked matches',
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '429': RESPONSES.rateLimited,
        },
      },
    },
    '/api/v2/evidence/analyze': {
      post: {
        tags: ['AI Evidence Analysis'],
        summary: 'Analyze an evidence dump with AI (premium)',
        description: `Premium-only endpoint. Drop a large body of raw evidence — chat logs, moderator notes, Google Drive links, VRChat profile links, Discord IDs, freeform text — and receive a structured case file:

- every **Discord ID** and **VRChat usr_ id** found, classified by role (primary offender, alt, victim, …)
- a catalog of the **evidence links** with what each one shows
- a clear, plain-language **ban reason** ready to use with \`POST /api/v2/bans\`
- a **completeness verdict** listing exactly what information is still missing

**Evidence links are opened server-side and indexed**: Google Drive folders are listed, Google Docs/Sheets are exported to text, web pages are stripped to readable text, and images are passed to the AI as visual input it can actually read. Identifiers discovered *inside* opened documents validate exactly like the dump itself. The \`linkFetch\` response field reports per-link outcomes — links that are private, expired, or unsupported are called out honestly in \`missingInfo\`.

The pipeline is hybrid: Gemini reads the dump for the semantic layer while a deterministic extraction pass guarantees no identifier is missed. Every AI-returned id/URL is cross-checked against the raw input (including fetched link contents) — hallucinated identifiers are impossible by construction.

Requires a **premium** API key (any scope). Premium is granted by BeSafe staff. The network must have Gemini configured in dashboard System Settings — otherwise \`503\` with \`configured: false\`. Rate-limited strictly: every call is a paid AI inference.`,
        operationId: 'analyzeEvidence',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  content: { type: 'string', description: 'The evidence text dump — chat logs, notes, anything. Max 150,000 characters' },
                  links: { type: 'array', maxItems: 50, items: { type: 'string' }, description: 'Evidence URLs (drive folders, screenshots, …) — the first ~10 are opened server-side and their contents indexed: drive folders listed, docs exported, images visually analyzed' },
                  context: { type: 'string', description: 'Optional extra instructions/background from staff, max 2000 characters' },
                  subjectHint: { type: 'string', description: 'Optional hint identifying the primary suspect (name or id), max 200 characters' },
                },
                description: 'Provide content and/or links — at least one is required',
              },
              example: {
                content: 'Mod report 2026-12-28: user CoolDude (discord 123456789012345678, vrchat https://vrchat.com/home/user/usr_c1644b5b-3dca-42ab-9f23-b8a5a6b7c8d9) was caught grooming a 14yo in our server, see drive folder. Alt account 987654321098765432 was used to rejoin after the kick...',
                links: ['https://drive.google.com/drive/folders/1abc evidence screenshots'],
                context: 'Reported by two separate server moderators',
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Structured analysis result',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    model: { type: 'string', description: 'The Gemini model that produced the analysis' },
                    processingMs: { type: 'integer' },
                    linkFetch: {
                      type: 'object',
                      description: 'Server-side link indexing outcomes — which evidence URLs were opened and read',
                      properties: {
                        opened: { type: 'integer' },
                        images: { type: 'integer', description: 'Images passed to the AI as visual input' },
                        failed: { type: 'integer' },
                        notes: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              url: { type: 'string' },
                              ok: { type: 'boolean' },
                              note: { type: 'string', description: 'What happened — e.g. "Google document exported as txt" or the failure reason' },
                            },
                          },
                        },
                      },
                    },
                    analysis: { $ref: '#/components/schemas/EvidenceAnalysis' },
                  },
                },
              },
            },
          },
          '400': RESPONSES.badRequest,
          '401': RESPONSES.unauthorized,
          '403': { description: 'Key is not premium — contact BeSafe staff to upgrade', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          '429': RESPONSES.rateLimited,
          '502': { description: 'Gemini upstream failure', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          '503': { description: 'Gemini not configured on this network, or the model is temporarily overloaded', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      apiKeyHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description: 'Developer API key (`bs_...`)',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'Same key as a Bearer token',
      },
    },
    schemas: {
      Error: ERROR_SCHEMA,
      ScamCheckResult: {
        type: 'object',
        properties: {
          input: { type: 'string', description: 'Original input entry (links mode)' },
          domain: { type: 'string', description: 'Normalized hostname that was evaluated' },
          isBlocked: { type: 'boolean' },
          matchedDomain: { type: ['string', 'null'], description: 'The blocklist entry that matched — parent domain when matchType is subdomain' },
          matchType: { type: ['string', 'null'], enum: ['exact', 'subdomain', null] },
          reason: { type: ['string', 'null'], description: 'Blocklist entry audit reason' },
          since: { type: ['string', 'null'], format: 'date-time', description: 'When the domain was blocklisted' },
          error: { type: 'string', description: 'Present when no hostname could be extracted from the entry' },
        },
      },
      EvidenceAnalysis: {
        type: 'object',
        properties: {
          complete: { type: 'boolean', description: 'True only when an offender identifier, evidence, and a coherent offense picture are all present' },
          missingInfo: { type: 'array', items: { type: 'string' }, description: 'Exactly what is missing for a complete case' },
          reason: { type: 'string', description: 'Plain-language ban reason — ready for POST /api/v2/bans' },
          summary: { type: 'string', description: 'Staff-facing summary of what the evidence shows' },
          offenses: { type: 'array', items: { type: 'string' } },
          severityRecommendation: { type: 'string', enum: ['permanent', 'temporary', 'watch', 'insufficient-evidence'] },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          primarySubject: {
            type: 'object',
            properties: {
              displayName: { type: 'string' },
              discordId: { type: 'string', description: 'Empty when no Discord id was found for the offender' },
              vrchatUserId: { type: 'string', description: 'Empty when no VRChat id was found for the offender' },
            },
          },
          discordAccounts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                username: { type: 'string' },
                role: { type: 'string', enum: ['primary', 'alt', 'associate', 'victim', 'witness', 'unknown'] },
                profileUrl: { type: 'string' },
              },
            },
          },
          vrchatAccounts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                username: { type: 'string' },
                role: { type: 'string', enum: ['primary', 'alt', 'associate', 'victim', 'witness', 'unknown'] },
                profileUrl: { type: 'string' },
              },
            },
          },
          unclassifiedDiscordIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Snowflakes found in the dump that the AI did not classify as user accounts — chat-log exports are full of message/channel ids. Listed for transparency so no id is silently dropped, but NOT offender accounts.',
          },
          evidence: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                type: { type: 'string', enum: ['drive', 'image', 'video', 'document', 'screenshot', 'chat-log', 'profile', 'other'] },
                description: { type: 'string' },
              },
            },
          },
          counts: {
            type: 'object',
            properties: {
              discordAccounts: { type: 'integer' },
              vrchatAccounts: { type: 'integer' },
              evidenceLinks: { type: 'integer' },
              unclassifiedDiscordIds: { type: 'integer' },
            },
          },
        },
      },
      UserProfile: {
        type: 'object',
        properties: {
          found: { type: 'boolean' },
          id: { type: ['string', 'null'] },
          username: { type: 'string' },
          displayName: { type: 'string' },
          avatarUrl: { type: ['string', 'null'] },
          trustIndex: { type: 'string' },
          threatLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
          reputation: {
            type: 'object',
            properties: {
              score: { type: 'integer' },
              vouchCount: { type: 'integer' },
              negativeCount: { type: 'integer' },
              warningsCount: { type: 'integer' },
              isTrusted: { type: 'boolean' },
            },
          },
          ban: {
            type: 'object',
            properties: {
              isBanned: { type: 'boolean' },
              reason: { type: ['string', 'null'] },
              severity: { type: ['string', 'null'] },
              bannedBy: { type: ['string', 'null'] },
              bannedAt: { type: ['string', 'null'], format: 'date-time' },
              evidence: { type: 'array', items: { type: 'string' }, description: 'Up to 25 evidence links' },
              case: {
                type: ['object', 'null'],
                properties: {
                  caseNumber: { type: 'string' },
                  title: { type: 'string' },
                  severity: { type: 'string' },
                  status: { type: 'string' },
                  evidenceCount: { type: 'integer' },
                },
              },
            },
          },
          flags: {
            type: 'object',
            properties: {
              isDangerous: { type: 'boolean' },
              isThreat: { type: 'boolean' },
              isSuspicious: { type: 'boolean' },
              isTrusted: { type: 'boolean' },
              isVerified: { type: 'boolean' },
              isAdult: { type: 'boolean' },
            },
          },
          unbanHistory: { type: 'array', items: { type: 'object' } },
          vrchatAccounts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                vrchatUserId: { type: 'string' },
                vrchatUsername: { type: 'string' },
                isPrimary: { type: 'boolean' },
              },
            },
            description: 'Every known VRChat account — primary first, then alts and case-linked accounts',
          },
          discordAccounts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                discordId: { type: 'string' },
                username: { type: 'string' },
                isPrimary: { type: 'boolean' },
              },
            },
            description: 'Discord identities — the user first, then case-linked accounts. Alts are only knowable through ban-case linkage',
          },
          watchlistUrl: { type: ['string', 'null'] },
          message: { type: 'string', description: 'Present on not-found responses' },
        },
      },
      GuildSettings: {
        type: 'object',
        description: 'Guild node configuration. Only these keys are writable — anything else is dropped.',
        properties: {
          autoBanThreshold: { type: 'integer' },
          warningThreshold: { type: 'integer' },
          tempBanDuration: { type: 'integer' },
          logChannelId: { type: 'string' },
          autoBanEnabled: { type: 'boolean' },
          staffRoleId: { type: 'string' },
          staffChannelId: { type: 'string' },
          verificationEnabled: { type: 'boolean' },
          verificationRoleId: { type: 'string' },
          ageRoleEnabled: { type: 'boolean' },
          ageRoleId: { type: 'string' },
          autoAssignAgeRole: { type: 'boolean' },
          disableAgeVerifyCommand: { type: 'boolean' },
          vrchatBotEnabled: { type: 'boolean' },
          vrchatGroupId: { type: 'string' },
          vrchatAutoBanEnabled: { type: 'boolean' },
          vrchatMutualsCheckEnabled: { type: 'boolean' },
          vrchatMutualsCheckChannelId: { type: 'string' },
          autoUnbanDiscordEnabled: { type: 'boolean' },
          autoUnbanVRChatEnabled: { type: 'boolean' },
          customBanlistId: { type: 'string' },
          banlistSelectionMode: { type: 'string' },
          minAccountAgeDays: { type: 'integer', description: 'Fresh/alt account join policy — minimum account age' },
          altAccountAction: { type: 'string' },
          quarantineRoleId: { type: 'string' },
          raidDetectionEnabled: { type: 'boolean' },
          raidJoinThreshold: { type: 'integer' },
          raidJoinWindowSeconds: { type: 'integer' },
          raidAction: { type: 'string' },
          raidKickNewMembers: { type: 'boolean' },
          raidLockdownMinutes: { type: 'integer' },
          scamLinkProtectionEnabled: { type: 'boolean', description: 'Network scam-link defense — delete/timeout/kick messages linking blocklisted domains' },
          scamLinkAction: { type: 'string', enum: ['delete', 'timeout', 'kick'] },
          modmailEnabled: { type: 'boolean' },
          modmailChannelId: { type: 'string' },
          antiNukeEnabled: { type: 'boolean' },
          antiNukeAction: { type: 'string' },
          antiNukeThreshold: { type: 'integer' },
          antiNukeWindowSeconds: { type: 'integer' },
          vrchatAutoAcceptJoinRequests: { type: 'boolean' },
          vrchatAutoAcceptRequireVerified: { type: 'boolean' },
          securityDigestEnabled: { type: 'boolean' },
          publicListing: { type: 'object', description: 'Server-directory listing configuration' },
        },
      },
    },
  },
} as const;

// The spec object is immutable constant data — serialize once, serve forever.
export function getOpenApiJson(): string {
  return JSON.stringify(openApiSpec, null, 2);
}

let cachedYaml: string | null = null;
export function getOpenApiYaml(): string {
  if (!cachedYaml) {
    // noRefs inlines duplicate structures instead of YAML anchors — some spec
    // importers handle anchors poorly. Line width uncapped so long
    // descriptions stay on logical lines.
    cachedYaml = yaml.dump(openApiSpec, { noRefs: true, lineWidth: -1 });
  }
  return cachedYaml as string;
}
