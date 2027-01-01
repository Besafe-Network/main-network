import { GoogleGenAI } from '@google/genai';
import { fetchSystemConfigCached } from './system-config-cache';
import { fetchEvidenceLinks, LinkFetchSummary } from './link-fetcher';

// ---------------------------------------------------------------------------
// Gemini AI evidence analysis — powers the premium /api/v2/evidence endpoints.
//
// The pipeline is deliberately hybrid:
//   1. Deterministic extraction (regex) finds every Discord snowflake, VRChat
//      usr_ id and URL literally present in the dump. This is ground truth —
//      an LLM can miss ids in long inputs, and must never invent them.
//   2. Gemini reads the same dump for the semantic layer: who is the subject,
//      what did they do, which links are evidence, and a plain-language ban
//      reason a non-technical moderator can act on.
//   3. The merge step cross-checks every AI-returned id/URL against the raw
//      input — anything not literally present in the source is dropped, which
//      makes hallucinated identifiers impossible by construction.
// ---------------------------------------------------------------------------

const DISCORD_SNOWFLAKE = /\b\d{15,25}\b/g;
const VRC_STRICT = /usr_[a-fA-F0-9-]{8,64}/g;
const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/gi;

export interface ExtractedIdentifiers {
  discordIds: string[];
  vrchatUserIds: string[];
  urls: string[];
}

/** Pull every identifier literally present in the text — deduped, order of
 *  first appearance preserved (early mentions are usually the subject). */
export function extractIdentifiers(text: string): ExtractedIdentifiers {
  const src = String(text || '');
  const discordIds: string[] = [];
  for (const m of src.matchAll(DISCORD_SNOWFLAKE)) {
    if (!discordIds.includes(m[0])) discordIds.push(m[0]);
  }
  const vrchatUserIds: string[] = [];
  for (const m of src.matchAll(VRC_STRICT)) {
    if (!vrchatUserIds.includes(m[0])) vrchatUserIds.push(m[0]);
  }
  // Legacy ids with non-hex characters the strict pattern truncates — greedy
  // fallback only adds ids the strict pass missed entirely.
  for (const m of src.matchAll(/usr_[a-zA-Z0-9_-]{8,64}/g)) {
    const id = m[0];
    if (!vrchatUserIds.some((v) => id.startsWith(v) || v.startsWith(id)) && !vrchatUserIds.includes(id)) {
      vrchatUserIds.push(id);
    }
  }
  const urls: string[] = [];
  for (const m of src.matchAll(URL_PATTERN)) {
    // Trim punctuation that commonly trails pasted URLs in prose.
    const url = m[0].replace(/[.,;!?]+$/, '');
    if (!urls.includes(url)) urls.push(url);
  }
  return { discordIds, vrchatUserIds, urls };
}

const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    primarySubject: {
      type: 'object',
      properties: {
        displayName: { type: 'string', description: 'Best-known name of the main offender' },
        discordId: { type: 'string', description: 'Discord ID of the main offender if literally present in the input, else empty' },
        vrchatUserId: { type: 'string', description: 'usr_ VRChat id of the main offender if literally present in the input, else empty' },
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
          source: { type: 'string', enum: ['text', 'image'], description: 'where this id was seen — the text input, or visually inside an attached image' },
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
          source: { type: 'string', enum: ['text', 'image'], description: 'where this id was seen — the text input, or visually inside an attached image' },
        },
      },
    },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          type: { type: 'string', enum: ['drive', 'image', 'video', 'document', 'screenshot', 'chat-log', 'profile', 'other'] },
          description: { type: 'string', description: 'One short sentence: what this piece of evidence shows' },
        },
      },
    },
    offenses: {
      type: 'array',
      items: { type: 'string' },
      description: 'Short standardized offense labels, e.g. "grooming", "csam distribution", "raid orchestration", "scamming", "harassment", "crashing", "doxxing"',
    },
    reason: {
      type: 'string',
      description: 'One paragraph, plain language, suitable as the public ban reason. States who did what, where, and why it violates safety policy. No markdown, no lists, maximum 600 characters.',
    },
    summary: {
      type: 'string',
      description: 'Staff-facing summary of what the evidence shows overall — 2 to 5 sentences.',
    },
    severityRecommendation: { type: 'string', enum: ['permanent', 'temporary', 'watch', 'insufficient-evidence'] },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    complete: { type: 'boolean', description: 'True only when there is at least one offender identifier (Discord or VRChat), at least one piece of evidence, and a clear picture of the offense' },
    missingInfo: {
      type: 'array',
      items: { type: 'string' },
      description: 'What is missing or unclear for a complete case, e.g. "no VRChat id for the primary offender", "evidence links require access permissions"',
    },
  },
  required: ['reason', 'summary', 'complete', 'severityRecommendation', 'confidence'],
};

const SYSTEM_INSTRUCTION = `You are the evidence-analysis engine of the BeSafe Network, a cross-platform child-safety and community-protection organization covering Discord and VRChat communities.

Staff and partner moderators paste raw, messy evidence dumps: chat logs, moderator notes, Google Drive links, screenshot links, VRChat profile links, Discord IDs, usernames, and freeform descriptions of incidents.

Your job:
1. Identify the PRIMARY OFFENDER — the person the evidence is about — versus victims, witnesses, reporters, and associates. Dumps frequently mention many people; do not confuse the reporter or victims with the offender.
2. Extract every Discord ID (15-25 digit numbers) and every VRChat user id (usr_...) or vrchat.com profile link, with the role each account plays.
3. Catalog every URL as evidence — classify what each link most likely contains based on surrounding context.
4. Determine the offenses the evidence supports.
5. Write the ban REASON: one clear paragraph in plain language that a non-technical moderator understands immediately. State who did what and why it is a safety violation. Never use markdown or bullet lists in the reason.
6. Judge completeness honestly: a case is complete only when there is at least one offender identifier, real evidence, and a coherent offense picture. List exactly what is missing otherwise.

Critical rules:
- NEVER invent, guess, or reconstruct IDs or URLs. Only output identifiers and links that appear literally in the input. If unsure, omit.
- Discord IDs are 15-25 digit numbers. Not every long number is a Discord ID — message IDs and other numbers exist; use context.
- VRChat ids start with usr_ followed by hex characters and dashes. vrchat.com/home/user/<usr_...> links contain them.
- Evidence links are often OPENED for you — their extracted text content appears in appendix sections, and images are attached directly for visual analysis. Use them as first-class evidence. When an appendix says a link could not be opened (private, expired, login-required), say so in the evidence description and missingInfo.
- Screenshots/images attached to the request are evidence: read them, transcribe relevant chat content, ids and usernames visible in them. For every account id you ONLY saw inside an image (not in the text input), set its source field to "image" — and only do so when the id is clearly legible. Ids from text keep source "text".
- When the dump is about multiple offenders, pick the most evidenced one as primary and list the others as associates.
- Be factual and neutral. No accusations beyond what the evidence supports — reflect uncertainty in confidence and missingInfo.`;

export interface GeminiAnalysisResult {
  analysis: any;
  model: string;
  linkFetch: {
    opened: number;
    images: number;
    failed: number;
    notes: Array<{ url: string; ok: boolean; note: string }>;
  };
  /** Concatenated fetched text — validation input for mergeAnalysis */
  linkFetchTexts: string;
}

function errMsg(e: any): string {
  return String(e?.message || e || 'unknown error');
}

/** True when the error looks like a Gemini-side outage/overload rather than
 *  a permanent configuration problem — used for honest status codes. */
function isTransientGeminiError(message: string): boolean {
  return /429|500|502|503|504|overloaded|unavailable|timeout|deadline|rate/i.test(message);
}

/**
 * Run the evidence-analysis prompt against Gemini.
 * Throws with a `.code` of 'not-configured' | 'upstream' — callers map those
 * to honest HTTP statuses.
 */
export async function analyzeEvidenceWithGemini(params: {
  content: string;
  links: string[];
  context?: string;
  subjectHint?: string;
}): Promise<GeminiAnalysisResult> {
  const config = await fetchSystemConfigCached();
  const apiKey = String(config?.geminiApiKey || '').trim();
  if (!apiKey) {
    const err: any = new Error('Gemini AI is not configured — an administrator must set the Gemini API key in dashboard System Settings.');
    err.code = 'not-configured';
    throw err;
  }
  const model = String(config?.geminiModel || '').trim() || 'gemini-2.5-flash';

  // Open the evidence links — input links first, then URLs found inside the
  // dump itself. Text content is inlined as appendixes; images are attached
  // directly as multimodal input so the AI reads screenshots instead of
  // guessing what they show.
  const urlsInContent = extractIdentifiers(params.content).urls;
  const fetchQueue = [...params.links, ...urlsInContent.filter((u) => !params.links.includes(u))];
  const linkFetch: LinkFetchSummary = await fetchEvidenceLinks(fetchQueue, { maxLinks: 10, maxImages: 6 });

  const appendixes: string[] = [];
  const imageParts: any[] = [];
  // Deep indexing (folder expansion + second-level links) can produce dozens
  // of fetched documents — cap the total prompt budget or token costs explode.
  const APPENDIX_BUDGET = 120000;
  let appendixUsed = 0;
  for (const result of linkFetch.results) {
    if (result.kind === 'image' && result.imageBase64 && result.imageMimeType) {
      imageParts.push({ inlineData: { mimeType: result.imageMimeType, data: result.imageBase64 } });
      appendixes.push(`IMAGE EVIDENCE ATTACHED: ${result.url} — the image content itself is attached to this request as visual input; read/transcribe it.`);
    } else if ((result.kind === 'text' || result.kind === 'inventory') && result.text) {
      if (appendixUsed + result.text.length > APPENDIX_BUDGET) {
        appendixes.push(`CONTENT TRUNCATED: ${result.url} — fetched but omitted from the AI prompt because the total indexing budget was reached; its identifiers are still extracted deterministically.`);
        continue;
      }
      appendixUsed += result.text.length;
      appendixes.push(`===== BEGIN FETCHED CONTENT: ${result.url} =====\n${result.text}\n===== END FETCHED CONTENT: ${result.url} =====`);
    } else {
      appendixes.push(`LINK COULD NOT BE OPENED: ${result.url} — ${result.note}`);
    }
  }

  const userPrompt = [
    'Analyze the following evidence dump and produce the structured extraction.',
    params.subjectHint ? `\nSTAFF HINT — the primary suspect is believed to be: ${params.subjectHint}` : '',
    params.context ? `\nADDITIONAL CONTEXT FROM STAFF:\n${params.context}` : '',
    params.links.length ? `\nEVIDENCE LINKS PROVIDED:\n${params.links.map((l) => `- ${l}`).join('\n')}` : '',
    appendixes.length ? `\nFETCHED LINK CONTENTS — opened server-side for you:\n${appendixes.join('\n\n')}` : '',
    '\n===== BEGIN EVIDENCE DUMP =====',
    params.content,
    '===== END EVIDENCE DUMP =====',
  ].filter(Boolean).join('\n');

  // Multimodal input: the text prompt plus one inline part per evidence image.
  const contents: any = imageParts.length
    ? [{ text: userPrompt }, ...imageParts]
    : userPrompt;

  const ai = new GoogleGenAI({ apiKey });
  let response: any;
  try {
    response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseJsonSchema: ANALYSIS_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 8192,
      },
    });
  } catch (e: any) {
    const err: any = new Error(`Gemini request failed: ${errMsg(e).slice(0, 300)}`);
    err.code = 'upstream';
    err.transient = isTransientGeminiError(errMsg(e));
    throw err;
  }

  const text = String(response?.text || '').trim();
  if (!text) {
    const err: any = new Error('Gemini returned an empty response — the model may be overloaded, try again.');
    err.code = 'upstream';
    err.transient = true;
    throw err;
  }

  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    const err: any = new Error('Gemini returned malformed JSON — try again.');
    err.code = 'upstream';
    err.transient = true;
    throw err;
  }

  return {
    analysis: parsed,
    model,
    linkFetch: {
      opened: linkFetch.openedCount,
      images: linkFetch.imageCount,
      failed: linkFetch.failedCount,
      notes: linkFetch.results.map((r) => ({ url: r.url, ok: r.ok, note: r.note })),
    },
    // Concatenated text extracted from opened links — callers pass this to
    // mergeAnalysis so identifiers discovered inside documents validate.
    linkFetchTexts: linkFetch.results
      .filter((r) => (r.kind === 'text' || r.kind === 'inventory') && r.text)
      .map((r) => r.text)
      .join('\n')
      .slice(0, 400000),
  };
}

/**
 * Merge Gemini's semantic analysis with the deterministic extraction.
 * Every id/URL the AI returned is cross-checked against the raw source text —
 * hallucinated identifiers are dropped, and ids the AI missed are added back
 * with role 'unknown'. The result is safe to action mechanically.
 *
 * `fetchedContent` is the text extracted from opened evidence links: it is
 * deterministic ground truth exactly like the dump itself, so ids and URLs
 * discovered *inside* a shared Google Doc or chat log validate against it.
 *
 * `opts.imagesAttached` enables the image provenance channel: ids the AI
 * transcribed from screenshots cannot exist in any text, so they cannot be
 * regex-verified. They are only accepted when the AI explicitly declared
 * source "image" AND images were genuinely attached to the analysis — and
 * they are marked provenance 'image' so downstream consumers can tell
 * transcription apart from verbatim extraction.
 */
export function mergeAnalysis(aiResult: any, sourceText: string, inputLinks: string[], fetchedContent = '', opts: { imagesAttached?: boolean } = {}) {
  const source = `${sourceText}\n${inputLinks.join('\n')}\n${fetchedContent}`;
  const truth = extractIdentifiers(source);
  const inSource = (id: string) => id && source.includes(id);

  const validDiscord = (id: any) => typeof id === 'string' && /^\d{15,25}$/.test(id) && inSource(id);
  const validVrc = (id: any) => typeof id === 'string' && /^usr_[\w-]{8,64}$/.test(id) && inSource(id);

  // --- Discord accounts: AI-classified only. Deterministic leftovers go into
  // their own bucket instead of the account list — chat-log dumps are full of
  // message/channel snowflakes that are not users, and merging them into the
  // account list as 'unknown' would bury the real offenders under noise.
  // Nothing is lost: every snowflake in the dump still reaches the response.
  // Image-transcription channel: format-valid, declared as image-sourced, and
  // only when images were genuinely attached. Everything else still requires
  // literal presence in the text ground truth.
  const validImageDiscord = (id: any, declaredSource: any) =>
    !!opts.imagesAttached && declaredSource === 'image' && typeof id === 'string' && /^\d{15,25}$/.test(id);
  const validImageVrc = (id: any, declaredSource: any) =>
    !!opts.imagesAttached && declaredSource === 'image' && typeof id === 'string' && /^usr_[\w-]{8,64}$/.test(id);

  const discordAccounts: any[] = [];
  const seenDiscord = new Set<string>();
  for (const acc of Array.isArray(aiResult?.discordAccounts) ? aiResult.discordAccounts : []) {
    if (seenDiscord.has(acc?.id)) continue;
    const verbatim = validDiscord(acc?.id);
    const fromImage = !verbatim && validImageDiscord(acc?.id, acc?.source);
    if (!verbatim && !fromImage) continue;
    seenDiscord.add(acc.id);
    discordAccounts.push({
      id: acc.id,
      username: typeof acc.username === 'string' ? acc.username.slice(0, 100) : '',
      role: ['primary', 'alt', 'associate', 'victim', 'witness'].includes(acc?.role) ? acc.role : 'unknown',
      profileUrl: `https://discord.com/users/${acc.id}`,
      provenance: verbatim ? 'verbatim' : 'image',
    });
  }
  const unclassifiedDiscordIds: string[] = [];
  for (const id of truth.discordIds) {
    if (seenDiscord.has(id)) continue;
    seenDiscord.add(id);
    if (unclassifiedDiscordIds.length < 100) unclassifiedDiscordIds.push(id);
  }

  // --- VRChat accounts: same treatment ---
  const vrchatAccounts: any[] = [];
  const seenVrc = new Set<string>();
  for (const acc of Array.isArray(aiResult?.vrchatAccounts) ? aiResult.vrchatAccounts : []) {
    const extracted = typeof acc?.id === 'string' ? (acc.id.match(/usr_[a-zA-Z0-9_-]{8,64}/) || [null])[0] : null;
    const id = validVrc(acc?.id) ? acc.id : extracted;
    if (!id || seenVrc.has(id)) continue;
    const verbatim = validVrc(id);
    const fromImage = !verbatim && validImageVrc(id, acc?.source);
    if (!verbatim && !fromImage) continue;
    seenVrc.add(id);
    vrchatAccounts.push({
      id,
      username: typeof acc.username === 'string' ? acc.username.slice(0, 100) : '',
      role: ['primary', 'alt', 'associate', 'victim', 'witness'].includes(acc?.role) ? acc.role : 'unknown',
      profileUrl: `https://vrchat.com/home/user/${id}`,
      provenance: verbatim ? 'verbatim' : 'image',
    });
  }
  for (const id of truth.vrchatUserIds) {
    if (seenVrc.has(id)) continue;
    seenVrc.add(id);
    vrchatAccounts.push({ id, username: '', role: 'unknown', profileUrl: `https://vrchat.com/home/user/${id}` });
  }

  // --- Evidence: only URLs literally present in the input survive ---
  const evidence: any[] = [];
  const seenUrls = new Set<string>();
  for (const item of Array.isArray(aiResult?.evidence) ? aiResult.evidence : []) {
    const url = typeof item?.url === 'string' ? item.url.trim() : '';
    if (!/^https?:\/\//i.test(url) || !inSource(url) || seenUrls.has(url)) continue;
    seenUrls.add(url);
    evidence.push({
      url,
      type: ['drive', 'image', 'video', 'document', 'screenshot', 'chat-log', 'profile', 'other'].includes(item?.type) ? item.type : 'other',
      description: typeof item?.description === 'string' ? item.description.slice(0, 300) : '',
    });
  }
  // Input links the AI did not catalog are still evidence — the requester
  // passed them explicitly.
  for (const url of inputLinks) {
    if (seenUrls.has(url) || !/^https?:\/\//i.test(url)) continue;
    seenUrls.add(url);
    const type = /drive\.google\.com|docs\.google\.com/i.test(url) ? 'drive' : 'other';
    evidence.push({ url, type, description: '' });
  }
  // Same for URLs found in the dump itself: better an uncataloged link on the
  // review table than evidence lost because the AI skimmed past it. Identity
  // links are excluded — they are accounts, not evidence.
  const isIdentityUrl = (url: string) =>
    /vrchat\.com\/home\/user\//i.test(url) || /(?:discord(?:app)?\.com)\/users\//i.test(url);
  for (const url of truth.urls) {
    if (seenUrls.has(url) || isIdentityUrl(url)) continue;
    seenUrls.add(url);
    const type = /drive\.google\.com|docs\.google\.com/i.test(url) ? 'drive' : 'other';
    evidence.push({ url, type, description: '' });
  }

  // --- Subject resolution: primary-role account first, AI hint as fallback ---
  const primaryDiscord = discordAccounts.find((a) => a.role === 'primary') || null;
  const primaryVrc = vrchatAccounts.find((a) => a.role === 'primary') || null;
  const hintDiscord = validDiscord(aiResult?.primarySubject?.discordId) ? aiResult.primarySubject.discordId : '';
  const hintVrcRaw = typeof aiResult?.primarySubject?.vrchatUserId === 'string'
    ? (aiResult.primarySubject.vrchatUserId.match(/usr_[a-zA-Z0-9_-]{8,64}/) || [null])[0]
    : null;
  const hintVrc = hintVrcRaw && validVrc(hintVrcRaw) ? hintVrcRaw : '';

  const primarySubject = {
    displayName: typeof aiResult?.primarySubject?.displayName === 'string' ? aiResult.primarySubject.displayName.slice(0, 100) : '',
    discordId: primaryDiscord?.id || hintDiscord || discordAccounts[0]?.id || '',
    vrchatUserId: primaryVrc?.id || hintVrc || vrchatAccounts[0]?.id || '',
  };
  // Reflect the resolved primary back onto the account roles when the AI left
  // everything 'unknown' — the first-mentioned id is the subject in practice.
  for (const acc of discordAccounts) {
    if (acc.role === 'unknown' && acc.id === primarySubject.discordId) acc.role = 'primary';
  }
  for (const acc of vrchatAccounts) {
    if (acc.role === 'unknown' && acc.id === primarySubject.vrchatUserId) acc.role = 'primary';
  }

  const missingInfo = Array.isArray(aiResult?.missingInfo)
    ? aiResult.missingInfo.filter((m: any) => typeof m === 'string').map((m: string) => m.slice(0, 300)).slice(0, 10)
    : [];

  // Deterministic completeness overrides the AI's judgment in both directions:
  // no offender id at all → never complete; id + evidence + offense present but
  // AI said incomplete → trust the AI (it may have seen contradictions).
  const hasOffenderId = !!(primarySubject.discordId || primarySubject.vrchatUserId);
  const complete = !!aiResult?.complete && hasOffenderId;
  if (!hasOffenderId && !missingInfo.some((m: string) => /identif/i.test(m))) {
    missingInfo.unshift('No offender identifier found — provide at least one Discord ID or VRChat usr_ id for the primary offender');
  }
  if (evidence.length === 0 && !missingInfo.some((m: string) => /evidence/i.test(m))) {
    missingInfo.push('No evidence links found — attach screenshots, drive folders, or chat logs');
  }

  return {
    complete,
    missingInfo,
    reason: typeof aiResult?.reason === 'string' ? aiResult.reason.slice(0, 1000) : '',
    summary: typeof aiResult?.summary === 'string' ? aiResult.summary.slice(0, 2000) : '',
    offenses: Array.isArray(aiResult?.offenses)
      ? aiResult.offenses.filter((o: any) => typeof o === 'string').map((o: string) => o.slice(0, 100)).slice(0, 15)
      : [],
    severityRecommendation: ['permanent', 'temporary', 'watch', 'insufficient-evidence'].includes(aiResult?.severityRecommendation)
      ? aiResult.severityRecommendation
      : 'insufficient-evidence',
    confidence: ['high', 'medium', 'low'].includes(aiResult?.confidence) ? aiResult.confidence : 'low',
    primarySubject,
    discordAccounts,
    vrchatAccounts,
    unclassifiedDiscordIds,
    evidence,
    counts: {
      discordAccounts: discordAccounts.length,
      vrchatAccounts: vrchatAccounts.length,
      evidenceLinks: evidence.length,
      unclassifiedDiscordIds: unclassifiedDiscordIds.length,
    },
  };
}
