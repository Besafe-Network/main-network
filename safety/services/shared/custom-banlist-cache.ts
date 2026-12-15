import { CustomBanlist } from './models';

// Custom banlists are read on every member join and every VRChat scan pass,
// but they change only when an owner manually edits entries. Pulling the full
// document (entries array and all) from MongoDB on every join is the single
// heaviest repeated read in the network, so we cache per banlist id.
//
// Writes go through the dashboard/API routes, which call invalidateCustomBanlistCache
// so enforcement picks up edits immediately instead of waiting out the TTL.
// Cross-process edits (dashboard writes, bot reads) fall back to the TTL —
// 60 seconds of staleness worst case, which matches the scan cadence.

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; list: any | null }>();

export async function fetchCustomBanlistCached(id: string): Promise<any | null> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.list;
  const list = await CustomBanlist.findById(id).lean().catch(() => null);
  cache.set(id, { at: Date.now(), list: list || null });
  return list;
}

export function invalidateCustomBanlistCache(id?: string): void {
  if (id) cache.delete(id);
  else cache.clear();
}
