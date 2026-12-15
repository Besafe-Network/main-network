import { SystemConfig } from './models';

// The SystemConfig singleton is read on every VRChat API helper call — and
// scan loops invoke those helpers per group member, turning one document into
// hundreds of identical round trips per minute. It changes only when an admin
// edits settings, so a short TTL cache is safe.
//
// IMPORTANT: the cookie self-healing flow (401 -> clear -> refetch) must NOT
// use this helper — it depends on observing the cleared document immediately.
// Those paths query SystemConfig directly and call invalidateSystemConfigCache
// so the cache never poisons subsequent auth attempts with the dead cookie.

const TTL_MS = 20_000;
let cached: { at: number; config: any | null } | null = null;

export async function fetchSystemConfigCached(): Promise<any | null> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.config;
  const config = await SystemConfig.findOne({ id: 'main' }).lean();
  cached = { at: Date.now(), config: config || null };
  return cached.config;
}

export function invalidateSystemConfigCache(): void {
  cached = null;
}
