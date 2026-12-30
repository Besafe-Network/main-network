import rateLimit from 'express-rate-limit';

const json429 = { error: 'Too many requests. Please try again later.' };

const makeLimiter = (windowMs: number, max: number) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: json429,
  });

/** Credential-based login: strict brute-force protection. */
export const loginLimiter = makeLimiter(15 * 60 * 1000, 10);

/** Password reset / recovery flows. */
export const passwordResetLimiter = makeLimiter(60 * 60 * 1000, 8);

/** Age-verification document submissions (large payloads, PII). */
export const verificationLimiter = makeLimiter(60 * 60 * 1000, 10);

/** Public report / appeal submissions. */
export const submissionLimiter = makeLimiter(60 * 60 * 1000, 30);

/** First-admin setup endpoint. */
export const setupLimiter = makeLimiter(60 * 60 * 1000, 10);

/** API-key applications — unauthenticated by design, scanner magnet. A real
 *  project applies once; eight per hour per IP is generous headroom. */
export const keyApplicationLimiter = makeLimiter(60 * 60 * 1000, 8);

/** Premium AI evidence analysis — every call is a paid Gemini inference over a
 *  potentially huge document, so abuse has a real dollar cost. Twenty per hour
 *  per IP is generous for legitimate incident-response workflows. */
export const aiAnalysisLimiter = makeLimiter(60 * 60 * 1000, 20);
