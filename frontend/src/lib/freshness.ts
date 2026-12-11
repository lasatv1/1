/** Feed freshness. Matches the backend's STALE_AFTER (app/api/routes.py): 3 hours. */
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000;

/** A source is stale when it reports "ok" but has not synced recently (or never). Sources that are
 * not configured, unavailable or demo are not "stale": their status already explains them. */
export function isStale(source: { status: string; lastSync?: string | null }, now = Date.now()): boolean {
  if (source.status !== 'ok') return false;
  if (!source.lastSync) return true;
  const t = Date.parse(source.lastSync);
  return Number.isNaN(t) || now - t > STALE_AFTER_MS;
}
