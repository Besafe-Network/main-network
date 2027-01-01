import dns from 'dns/promises';
import net from 'net';

// ---------------------------------------------------------------------------
// Evidence link fetcher — opens URLs requesters drop into evidence dumps so
// the AI reads their actual content instead of guessing from surrounding text.
//
// This is a server-side fetch of attacker-influenced URLs, so SSRF hardening
// is not optional:
//   - every hostname is DNS-resolved and ALL resolved addresses are checked
//     against loopback/private/link-local/reserved ranges before connecting
//   - redirects are followed manually (max 3) and every hop is re-validated
//   - only http(s) on ports 80/443, 12s timeout, strict size caps
// Residual risk: DNS rebinding between validation and connect is theoretically
// possible; mitigation would require connect-time IP pinning, which undici does
// not expose cleanly. The fetched content is only ever fed to the AI as data,
// never rendered or executed.
// ---------------------------------------------------------------------------

export interface FetchedLinkContent {
  url: string;
  ok: boolean;
  kind: 'text' | 'image' | 'inventory' | 'none';
  /** Extracted readable text — capped. Present for text/inventory kinds. */
  text?: string;
  /** base64 image payload for multimodal AI input */
  imageBase64?: string;
  imageMimeType?: string;
  /** One-line human note: what happened, e.g. "Google Doc exported as text" or the failure reason */
  note: string;
  /** Drive folder expansion — every file inside, individually fetched */
  children?: FetchedLinkContent[];
}

const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 12000;
const MAX_TEXT_BYTES = 512 * 1024; // raw download cap for text-ish content
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // Gemini inline image practical cap
const TEXT_CHARS_PER_LINK = 20000;

const BLOCKED_HOSTNAMES = new Set([
  'localhost', 'metadata.google.internal', 'metadata', 'kubernetes.default',
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // 0/8, loopback, rfc1918
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast/reserved/broadcast
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === '::1' || norm === '::') return true;
  if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // unique-local
  if (/^fe[89ab]/.test(norm)) return true; // link-local fe80::/10
  // IPv4-mapped IPv6 (::ffff:1.2.3.4) — check the embedded v4 address
  const mapped = norm.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpv4(mapped[1]);
  return false;
}

function isBlockedIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  return true; // unparseable — refuse
}

async function resolveAndValidate(hostname: string): Promise<string | null> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (BLOCKED_HOSTNAMES.has(host)) return 'blocked hostname';
  if (host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.localhost')) return 'internal hostname suffix';
  // Literal IP hosts skip DNS but still get range-checked
  if (net.isIP(host)) return isBlockedIp(host) ? 'private/reserved IP' : null;
  let addresses: string[] = [];
  try {
    const results = await dns.lookup(host, { all: true, verbatim: true });
    addresses = results.map((r) => r.address);
  } catch {
    return 'DNS resolution failed';
  }
  if (!addresses.length) return 'DNS resolution failed';
  for (const addr of addresses) {
    if (isBlockedIp(addr)) return 'resolves to private/reserved address';
  }
  return null;
}

interface FetchResult {
  status: number;
  contentType: string;
  buffer: Buffer;
  finalUrl: string;
}

async function fetchValidated(initialUrl: string): Promise<FetchResult> {
  let url = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('invalid URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('only http(s) URLs are supported');
    const port = parsed.port ? parseInt(parsed.port, 10) : parsed.protocol === 'https:' ? 443 : 80;
    if (port !== 80 && port !== 443) throw new Error('non-standard ports are not allowed');

    const blockReason = await resolveAndValidate(parsed.hostname);
    if (blockReason) throw new Error(`refused: ${blockReason}`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'BeSafe-Network-Evidence-Indexer/1.0 (+https://besafe.network)',
          Accept: 'text/html,text/plain,text/markdown,text/csv,application/json,image/png,image/jpeg,image/webp,image/gif,*/*;q=0.5',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`redirect (${res.status}) without location`);
      url = new URL(location, url).toString();
      continue;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isImage = /^image\/(png|jpe?g|webp|gif)/.test(contentType);
    const cap = isImage ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES;
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value?.byteLength || 0;
        if (received > cap) {
          await reader.cancel().catch(() => null);
          break;
        }
        chunks.push(value);
      }
    }
    const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    return { status: res.status, contentType, buffer, finalUrl: url };
  }
  throw new Error('too many redirects');
}

/** HTML → crude readable text. Not a sanitizer — output is AI input data only. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

function driveFolderId(url: string): string | null {
  const m = url.match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders|folderview\?id=)\/?([\w-]{10,})/i)
    || url.match(/drive\.google\.com\/embeddedfolderview\?id=([\w-]{10,})/i);
  return m ? m[1] : null;
}

function googleDocId(url: string): { id: string; kind: 'document' | 'spreadsheets' | 'presentation' } | null {
  const m = url.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([\w-]{10,})/i);
  return m ? { id: m[2], kind: m[1].toLowerCase() as any } : null;
}

function driveFileId(url: string): string | null {
  const m = url.match(/drive\.google\.com\/file\/d\/([\w-]{10,})/i)
    || url.match(/drive\.google\.com\/(?:uc|open)\?[^&]*(?:&[^#]*)?id=([\w-]{10,})/i)
    || url.match(/drive\.google\.com\/uc\?export=download&id=([\w-]{10,})/i);
  return m ? m[1] : null;
}

/**
 * Individual Drive file: try the direct-download endpoint — works for
 * publicly shared images, text files, and small documents. Private files get
 * an HTML login interstitial, detected and reported honestly.
 */
async function fetchDriveFile(url: string, fileId: string): Promise<FetchedLinkContent> {
  const downloadUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  try {
    const res = await fetchValidated(downloadUrl);
    if (/^image\/(png|jpe?g|webp|gif)/.test(res.contentType) && res.buffer.length) {
      return {
        url,
        ok: true,
        kind: 'image',
        imageBase64: res.buffer.toString('base64'),
        imageMimeType: res.contentType.split(';')[0],
        note: `Drive image fetched (${(res.buffer.length / 1024).toFixed(0)} KB) — passed to AI for visual analysis`,
      };
    }
    const body = res.buffer.toString('utf8');
    if (/^\s*<!doctype html/i.test(body) || /^\s*<html/i.test(body)) {
      if (/sign in|accounts\.google|ServiceLogin/i.test(body)) {
        return { url, ok: false, kind: 'none', note: 'Drive file is not publicly shared — ask the reporter to set link sharing to "anyone with the link"' };
      }
      // Google Docs-native files can't be binary-downloaded — try the docs export path
      const asDoc = await fetchGoogleDoc(url, { id: fileId, kind: 'document' });
      if (asDoc.ok) return { ...asDoc, note: 'Drive document exported as text' };
      return { url, ok: false, kind: 'none', note: 'Drive file preview only — binary content not publicly downloadable' };
    }
    if (/text\/|application\/(json|xml|csv)/.test(res.contentType) || res.contentType === '') {
      return { url, ok: true, kind: 'text', text: cap(body), note: 'Drive text file downloaded' };
    }
    return { url, ok: false, kind: 'none', note: `Drive file type not extractable (${res.contentType.split(';')[0] || 'binary'})` };
  } catch (e: any) {
    return { url, ok: false, kind: 'none', note: `Drive file: ${String(e?.message || e).slice(0, 120)}` };
  }
}

function cap(text: string): string {
  return text.length > TEXT_CHARS_PER_LINK ? `${text.slice(0, TEXT_CHARS_PER_LINK)}\n[...truncated]` : text;
}

async function fetchGoogleDoc(url: string, doc: { id: string; kind: string }): Promise<FetchedLinkContent> {
  const format = doc.kind === 'spreadsheets' ? 'csv' : 'txt';
  const exportUrl = `https://docs.google.com/${doc.kind}/d/${doc.id}/export?format=${format}`;
  try {
    const res = await fetchValidated(exportUrl);
    if (res.status !== 200) throw new Error(`export returned HTTP ${res.status}`);
    // Docs export can serve an HTML interstitial for private files — detect it
    const body = res.buffer.toString('utf8');
    if (/^\s*<!doctype html/i.test(body) || /^\s*<html/i.test(body)) {
      if (/sign in|accounts\.google|ServiceLogin/i.test(body)) throw new Error('document is not publicly shared');
      throw new Error('export returned HTML instead of text — document may not be publicly shared');
    }
    return { url, ok: true, kind: 'text', text: cap(body), note: `Google ${doc.kind} exported as ${format}` };
  } catch (e: any) {
    return { url, ok: false, kind: 'none', note: `Google ${doc.kind}: ${String(e?.message || e).slice(0, 120)}` };
  }
}

async function fetchDriveFolder(url: string, folderId: string): Promise<FetchedLinkContent> {
  const embedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
  try {
    const res = await fetchValidated(embedUrl);
    if (res.status !== 200) throw new Error(`folder listing returned HTTP ${res.status}`);
    const html = res.buffer.toString('utf8');
    // embeddedfolderview rows: <div class="flip-entry" id="entry-ID"> ... <div class="flip-entry-title">NAME</div>
    const entries: { id: string; name: string }[] = [];
    for (const m of html.matchAll(/flip-entry" id="entry-([\w-]+)[\s\S]{0,500}?flip-entry-title">([^<]+)</g)) {
      entries.push({ id: m[1], name: m[2].trim() });
      if (entries.length >= 40) break;
    }
    if (!entries.length) {
      if (/sign in|accounts\.google/i.test(html)) throw new Error('folder is not publicly shared');
      throw new Error('no files visible — folder may be empty or not publicly shared');
    }
    const listing = entries.map((e, i) => `${i + 1}. ${e.name} — https://drive.google.com/file/d/${e.id}/view`).join('\n');
    const text = `GOOGLE DRIVE FOLDER CONTENTS (${entries.length} files shown):\n${listing}`;

    // Open EVERY file in the folder — screenshots are visually analyzed, text
    // files read, docs exported. Usernames and ids inside folder contents must
    // surface exactly like ids in the dump itself. Capped for cost control;
    // skipped files are still named in the inventory above.
    const FETCH_PER_FOLDER = 10;
    const children = await Promise.all(
      entries.slice(0, FETCH_PER_FOLDER).map(async (entry) => {
        const childUrl = `https://drive.google.com/file/d/${entry.id}/view`;
        const child = await fetchDriveFile(childUrl, entry.id);
        child.note = `${entry.name}: ${child.note}`;
        return child;
      })
    );
    const childOpened = children.filter((c) => c.ok).length;
    const childImages = children.filter((c) => c.kind === 'image').length;
    const note = `Drive folder indexed — ${entries.length} file(s) listed, ${childOpened} opened${childImages ? ` (${childImages} image(s) for visual analysis)` : ''}`;
    return { url, ok: true, kind: 'inventory', text: cap(text), children, note };
  } catch (e: any) {
    return { url, ok: false, kind: 'none', note: `Drive folder: ${String(e?.message || e).slice(0, 120)}` };
  }
}

/** Fetch one URL and classify/extract its content. Never throws. */
export async function fetchLinkContent(url: string): Promise<FetchedLinkContent> {
  try {
    const folderId = driveFolderId(url);
    if (folderId) return await fetchDriveFolder(url, folderId);
    const gdoc = googleDocId(url);
    if (gdoc) return await fetchGoogleDoc(url, gdoc);
    const fileId = driveFileId(url);
    if (fileId) return await fetchDriveFile(url, fileId);

    const res = await fetchValidated(url);
    if (res.status === 401 || res.status === 403) {
      return { url, ok: false, kind: 'none', note: `access denied (HTTP ${res.status}) — link is likely not publicly shared` };
    }
    if (res.status === 404) return { url, ok: false, kind: 'none', note: 'not found (HTTP 404) — link may be expired' };
    if (res.status >= 400) return { url, ok: false, kind: 'none', note: `HTTP ${res.status}` };

    if (/^image\/(png|jpe?g|webp|gif)/.test(res.contentType)) {
      if (!res.buffer.length) return { url, ok: false, kind: 'none', note: 'empty image response' };
      return {
        url,
        ok: true,
        kind: 'image',
        imageBase64: res.buffer.toString('base64'),
        imageMimeType: res.contentType.split(';')[0],
        note: `image fetched (${(res.buffer.length / 1024).toFixed(0)} KB) — passed to AI for visual analysis`,
      };
    }
    if (/text\/html/.test(res.contentType)) {
      const text = cap(htmlToText(res.buffer.toString('utf8')));
      if (text.length < 20) return { url, ok: false, kind: 'none', note: 'page rendered no readable text (may require login or JavaScript)' };
      return { url, ok: true, kind: 'text', text, note: 'web page text extracted' };
    }
    if (/text\/|application\/(json|xml|csv)|\+json|\+xml/.test(res.contentType)) {
      return { url, ok: true, kind: 'text', text: cap(res.buffer.toString('utf8')), note: 'text content fetched' };
    }
    // Extension-based fallback for links with missing/generic content types
    if (/\.(txt|log|md|csv|json)(\?|#|$)/i.test(url)) {
      return { url, ok: true, kind: 'text', text: cap(res.buffer.toString('utf8')), note: 'text file fetched' };
    }
    return { url, ok: false, kind: 'none', note: `unsupported content type (${res.contentType.split(';')[0] || 'unknown'}) — cannot extract` };
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 140);
    return { url, ok: false, kind: 'none', note: msg.includes('abort') ? 'timed out' : msg };
  }
}

export interface LinkFetchSummary {
  results: FetchedLinkContent[];
  openedCount: number;
  imageCount: number;
  failedCount: number;
}

/** Links worth a second-level fetch — documents, images, drive content.
 *  Random web pages are deliberately excluded: depth-1 crawling is for
 *  evidence containers, not the open internet. */
function isDeepIndexableUrl(url: string): boolean {
  return driveFolderId(url) !== null
    || googleDocId(url) !== null
    || driveFileId(url) !== null
    || /\.(png|jpe?g|webp|gif|txt|log|md|csv|json)(\?|#|$)/i.test(url)
    || /cdn\.discordapp\.com|media\.discordapp\.net/i.test(url);
}

/**
 * Fetch a batch of evidence URLs with hard caps — input links first.
 * Deep indexing: drive folder files are opened individually, and links to
 * documents/images found INSIDE fetched content are followed one level deep.
 * Never throws; every failure is captured per-link in the result notes.
 */
export async function fetchEvidenceLinks(urls: string[], { maxLinks = 10, maxImages = 10, maxDeepLinks = 6 }: { maxLinks?: number; maxImages?: number; maxDeepLinks?: number } = {}): Promise<LinkFetchSummary> {
  const deduped: string[] = [];
  for (const u of urls) {
    const url = String(u || '').trim();
    if (/^https?:\/\//i.test(url) && !deduped.includes(url)) deduped.push(url);
    if (deduped.length >= maxLinks) break;
  }
  // Fan out in parallel — total wall time stays near the 12s per-link timeout
  const firstLevel = await Promise.all(deduped.map((u) => fetchLinkContent(u)));

  // Flatten drive-folder children into first-class results — every file in
  // the folder is individually opened, read, and visually analyzed.
  const results: FetchedLinkContent[] = [];
  const seenUrls = new Set<string>(deduped);
  for (const r of firstLevel) {
    const children = r.children;
    delete r.children;
    results.push(r);
    for (const child of children || []) {
      if (seenUrls.has(child.url)) continue;
      seenUrls.add(child.url);
      results.push(child);
    }
  }

  // Depth-1 follow: links to documents/images discovered inside fetched text.
  // This is what "check every link" means for nested evidence — a doc that
  // references screenshots or further drive folders actually gets opened.
  const deepUrls: string[] = [];
  for (const r of results) {
    if ((r.kind !== 'text' && r.kind !== 'inventory') || !r.text) continue;
    for (const m of r.text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
      const url = m[0].replace(/[.,;!?]+$/, '');
      if (seenUrls.has(url) || !isDeepIndexableUrl(url)) continue;
      seenUrls.add(url);
      deepUrls.push(url);
      if (deepUrls.length >= maxDeepLinks) break;
    }
    if (deepUrls.length >= maxDeepLinks) break;
  }
  if (deepUrls.length) {
    const deepResults = await Promise.all(deepUrls.map((u) => fetchLinkContent(u)));
    for (const r of deepResults) {
      r.note = `linked inside evidence: ${r.note}`;
      // Deep folder expansion would explode cost — flatten one level only
      const children = r.children;
      delete r.children;
      results.push(r);
      for (const child of (children || []).slice(0, 5)) {
        if (seenUrls.has(child.url)) continue;
        seenUrls.add(child.url);
        results.push(child);
      }
    }
  }

  // Enforce the image budget: downgrade excess images to notes
  let imageCount = 0;
  for (const r of results) {
    if (r.kind === 'image') {
      imageCount++;
      if (imageCount > maxImages) {
        r.kind = 'none';
        r.ok = false;
        delete r.imageBase64;
        delete r.imageMimeType;
        r.note = 'image skipped — image budget for this analysis exhausted';
      }
    }
  }
  const opened = results.filter((r) => r.ok).length;
  return {
    results,
    openedCount: opened,
    imageCount: results.filter((r) => r.kind === 'image').length,
    failedCount: results.length - opened,
  };
}
