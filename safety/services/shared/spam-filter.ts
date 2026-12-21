// ---------------------------------------------------------------------------
// Spam/scanner detection for the public API-key application flow.
//
// The application endpoint is unauthenticated by design — which makes it a
// magnet for automated vulnerability scanners and fuzzers. Their signatures
// are consistent: template-injection probes (${...}, {{...}}, format
// specifiers), reserved TLDs (example.invalid), single-character fields,
// repetitive filler, and URLs in identity fields.
//
// Two-tier design:
//   validateApplicationFields — hard input validation. Honest 400s; a real
//     user with a malformed email deserves to know.
//   scoreApplicationSpam — heuristic scoring for submissions that pass
//     validation but smell automated. These are rejected outright at the
//     door: nothing is stored, nothing enters the review queue.
// ---------------------------------------------------------------------------

export interface ApplicationFields {
  projectName: string;
  contactEmail: string;
  intendedUse: string;
  ownerDiscordId?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Hard validation — failure means an honest 400 with a specific message. */
export function validateApplicationFields(f: ApplicationFields): string | null {
  if (!f.projectName || !f.contactEmail || !f.intendedUse) {
    return 'Missing required application fields (projectName, contactEmail, intendedUse)';
  }
  if (!EMAIL_RE.test(f.contactEmail)) return 'Invalid contactEmail address format.';
  if (f.contactEmail.length > 254) return 'contactEmail is too long.';
  if (f.projectName.length > 100) return 'projectName must be 100 characters or fewer.';
  if (f.intendedUse.length > 2000) return 'intendedUse must be 2000 characters or fewer.';
  if (f.intendedUse.trim().length < 10) return 'intendedUse is too short — describe what your integration actually does (minimum 10 characters).';
  if (f.ownerDiscordId && f.ownerDiscordId.length > 40) return 'ownerDiscordId is too long.';
  return null;
}

// Template-injection and format-string probes — the hallmark of scanner
// traffic. Weighted highest because legitimate prose essentially never
// contains them in combination with other junk signals.
const INJECTION_RE = /\$\{|\{\{|\}\}|\$\$\$|%\(|\$\(|<%|%[sdxnfju]\b/i;

// Reserved/example infrastructure that no real applicant references. The
// boundary before 'example' is load-bearing: without it, substrings inside
// legitimate hyphenated words (club-example-venue.net) false-positive.
const RESERVED_TLD_RE = /\.(invalid|test|example|localhost|local|internal)\b|\bexample\.(com|net|org)/i;

// URLs inside identity fields — project names and emails are never URLs.
const URLISH_RE = /^https?:\/\//i;

// Long mono-character runs — filler padding (AAAAAA..., ------).
const REPETITIVE_RE = /(.)\1{15,}/;

// JSON/template artifacts as the whole field: "name", {}, [], ''.
const ARTIFACT_RE = /^[\s"'`]*(\{\s*\}|\[\s*\]|name|test|null|undefined|none|na)?[\s"'`]*$/i;

interface Signal {
  weight: number;
  label: string;
}

/**
 * Score a validated application for scanner-likeness. Returns the score and
 * the matched signals for forensics. Threshold lives in the caller so tuning
 * is visible at the decision point.
 */
export function scoreApplicationSpam(f: ApplicationFields): { score: number; signals: string[] } {
  const fields: Array<[string, string]> = [
    ['projectName', f.projectName],
    ['contactEmail', f.contactEmail],
    ['intendedUse', f.intendedUse],
    ['ownerDiscordId', f.ownerDiscordId || ''],
  ];

  const signals: Signal[] = [];
  const add = (weight: number, label: string) => signals.push({ weight, label });

  let injectionHits = 0;
  for (const [name, value] of fields) {
    if (!value) continue;
    if (INJECTION_RE.test(value)) injectionHits++;
    if (RESERVED_TLD_RE.test(value)) {
      // Identity fields referencing reserved infrastructure are never legit —
      // full weight. Prose can mention these innocently ("our .test
      // environment"), so intendedUse only contributes a partial signal.
      add(name === 'intendedUse' ? 2 : 4, `reserved-tld:${name}`);
    }
    // A URL IS the project name or email address — never legitimate, this
    // alone condemns.
    if ((name === 'projectName' || name === 'contactEmail') && URLISH_RE.test(value.trim())) {
      add(4, `url-in-${name}`);
    }
  }
  if (injectionHits >= 2) add(5, 'injection-patterns-multi');
  else if (injectionHits === 1) add(3, 'injection-pattern');

  // Purpose-text quality — real users write sentences, scanners emit junk.
  const purpose = f.intendedUse.trim();
  if (REPETITIVE_RE.test(purpose)) add(3, 'repetitive-filler');
  if (purpose.length <= 12 && ARTIFACT_RE.test(purpose)) add(3, 'artifact-purpose');
  // No vowels across a long-ish string — keyboard-mash signature.
  const letters = purpose.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 12 && !/[aeiou]/i.test(letters)) add(2, 'no-vowels-purpose');

  // Identity quality.
  if (f.projectName.trim().length <= 2) add(2, 'tiny-project-name');
  if (REPETITIVE_RE.test(f.projectName)) add(2, 'repetitive-project-name');
  const emailLocal = f.contactEmail.split('@')[0] || '';
  if (emailLocal.length <= 1) add(2, 'single-char-email');
  if (RESERVED_TLD_RE.test(f.contactEmail.split('@')[1] || '')) add(4, 'reserved-email-domain');

  const score = signals.reduce((sum, s) => sum + s.weight, 0);
  return { score, signals: signals.map((s) => s.label) };
}

/** Decision threshold — tuned so a single weak signal never condemns, but any
 *  strong signal (or two weak ones) does. */
export const SPAM_SCORE_THRESHOLD = 4;
