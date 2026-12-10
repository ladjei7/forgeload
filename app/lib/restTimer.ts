// The rest timer saved on this device. Pure, unit tested.
export type Rest = { end: number; total: number; paused?: number };

/**
 * What to restore after a reload or reopening the app (FL-16). A paused timer is restored with the time it had
 * left whenever it was paused, even long after its old end time (paused time doesn't run out). A running timer is
 * restored only while it still has time left. Anything malformed is dropped.
 */
export function restoreRest(raw: string | null, now: number): Rest | null {
  if (!raw) return null;
  let r: unknown;
  try { r = JSON.parse(raw); } catch { return null; }
  if (!r || typeof r !== 'object') return null;
  const { end, total, paused } = r as Record<string, unknown>;
  if (typeof end !== 'number' || typeof total !== 'number' || !Number.isFinite(end) || !(total > 0)) return null;
  if (paused !== undefined) {
    if (typeof paused !== 'number' || !Number.isFinite(paused) || paused <= 0) return null; // paused at 0: nothing left to resume
    return { end, total, paused: Math.min(paused, 3600) };
  }
  return end > now ? { end, total } : null;
}
