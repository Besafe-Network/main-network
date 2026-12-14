import cryptoNode from 'crypto';

let ephemeralSecret: string | null = null;
let warned = false;

/**
 * Returns the JWT signing secret. Never falls back to a public hardcoded value.
 * In production, JWT_SECRET must be configured or this throws.
 * In development, an ephemeral random secret is generated per process so
 * tokens are never signed with a known key (sessions reset on restart).
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.trim()) return secret;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is not set. Refusing to operate with an insecure default secret.');
  }

  if (!ephemeralSecret) {
    ephemeralSecret = cryptoNode.randomBytes(32).toString('hex');
  }
  if (!warned) {
    warned = true;
    console.warn('[Security] JWT_SECRET is not set — using an ephemeral random secret. All sessions will invalidate on restart. Set JWT_SECRET in your .env to persist sessions.');
  }
  return ephemeralSecret;
}
