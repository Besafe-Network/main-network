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
    // Databases created before hashed storage carry NON-sparse unique indexes on
    // the plaintext key fields (key_1 / apiKey_1). Those indexes treat a missing
    // field as null, so after at most one hash-only document exists every further
    // insert fails with E11000 — and the per-document migration saves below fail
    // the same way. Mongoose never drops or rebuilds existing indexes, so the
    // stale indexes have to be removed explicitly. IndexNotFound is expected on
    // fresh databases and after the first successful cleanup.
    for (const [model, indexName] of [[ApiKey, 'key_1'], [EnterpriseEndpoint, 'apiKey_1']] as const) {
      try {
        await model.collection.dropIndex(indexName);
        console.log(`[Security] Dropped stale non-sparse unique index ${indexName} on ${model.collection.name}.`);
      } catch (err: any) {
        if (err?.codeName !== 'IndexNotFound' && err?.code !== 27) {
          console.warn(`[Security] Could not drop index ${indexName}:`, err?.message || err);
        }
      }
    }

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
