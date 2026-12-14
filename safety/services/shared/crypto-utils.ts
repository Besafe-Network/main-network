import cryptoNode from 'crypto';

export function generateApiKey(prefix: string = 'bs'): string {
  return `${prefix}_${cryptoNode.randomBytes(24).toString('hex')}`;
}

export function generateLinkCode(prefix: string = 'DASH', length: number = 8): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i++) {
    code += alphabet[cryptoNode.randomInt(0, alphabet.length)];
  }
  return `${prefix}-${code}`;
}

export function generateCodeFromAlphabet(alphabet: string, length: number): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += alphabet[cryptoNode.randomInt(0, alphabet.length)];
  }
  return code;
}

export function randomNumericCode(min: number, max: number): number {
  return cryptoNode.randomInt(min, max + 1);
}

export function hashSecret(secret: string): string {
  return cryptoNode.createHash('sha256').update(secret).digest('hex');
}

/**
 * One-time migration: convert any legacy plaintext API keys in the database
 * to hashed storage (hash + display prefix, plaintext removed).
 */
export async function migratePlaintextApiKeys(ApiKey: any, EnterpriseEndpoint: any) {
  try {
    const legacyKeys = await ApiKey.find({ key: { $exists: true, $ne: null } });
    for (const doc of legacyKeys) {
      if (!doc.key) continue;
      doc.keyHash = hashSecret(doc.key);
      doc.keyPrefix = doc.key.slice(0, 12);
      doc.key = undefined;
      await doc.save().catch(() => null);
    }
    const legacyEndpoints = await EnterpriseEndpoint.find({ apiKey: { $exists: true, $ne: null } });
    for (const doc of legacyEndpoints) {
      if (!doc.apiKey) continue;
      doc.keyHash = hashSecret(doc.apiKey);
      doc.keyPrefix = doc.apiKey.slice(0, 12);
      doc.apiKey = undefined;
      await doc.save().catch(() => null);
    }
    const total = legacyKeys.length + legacyEndpoints.length;
    if (total > 0) {
      console.log(`[Security] Migrated ${total} plaintext API key(s) to hashed storage.`);
    }
  } catch (err) {
    console.error('[Security] API key hash migration failed:', err);
  }
}
