// Which exercises get the optional "How challenging was that?" question in a workout.
//
// At most MAX_CHECKINS per workout. Picks are deterministic (same inputs, same picks) and use only
// data from before this workout, so they don't change mid-workout or after a reload.
//
// Order:
//   1. New exercises (no usable history yet).
//   2. Recent substitutions (swapped today, or swapped into the plan in the last SWAP_DAYS days).
//   3. Repeated below-target performance (under the bottom of the range in the last 2+ workouts at the
//      same weight), unless it was already asked in its most recent workout.
//   4. Rotation: the exercise that has gone the most workouts without being asked. Ties are broken by a
//      hash of the session id, so equal exercises take turns across workouts.
//
// Answers are plain language (Easy, Manageable, Very hard, Not sure). They are NOT reps in reserve, and
// nothing here, or in the progression engine, turns them into a number or changes a target.
import { eligible, sessionsBelowMin } from './engine/history.ts';
import { readWorking } from './engine/sets.ts';
import type { PastSession, Prescription } from './engine/types.ts';

export const MAX_CHECKINS = 2;
export const SWAP_DAYS = 14;

export type CheckInCandidate = {
  id: string;                 // plan exercise id (stable for the whole workout, even after a swap)
  key: string;                // exercise identity for history (library id, or name)
  rx: Prescription;
  history: PastSession[];     // past completed workouts of this exercise (not today's)
  lastAskedAt?: string | null;  // last time it was asked or answered, ISO (null = never)
  swapped?: boolean;          // swapped today, or swapped into the plan recently
};

export type CheckInReason = 'new' | 'swapped' | 'below_target' | 'rotation';

/** FNV-1a: small, stable string hash for tie-breaks. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Workouts of this exercise since it was last asked (all of them if never). */
export function workoutsSinceAsked(c: CheckInCandidate): number {
  const past = eligible(c.history, Number.MAX_SAFE_INTEGER);
  return c.lastAskedAt ? past.filter(s => s.at > c.lastAskedAt!).length : past.length;
}

/** Under the bottom of the range in at least the last 2 workouts at the same weight. */
export function repeatedlyBelowTarget(c: CheckInCandidate): boolean {
  const past = eligible(c.history);
  const latest = past.at(0);
  if (!latest) return false;
  const r = readWorking(latest.sets);
  return r.kind === 'ok' && sessionsBelowMin(past, c.rx, r.weight) >= 2;
}

export function reasonFor(c: CheckInCandidate): CheckInReason {
  if (eligible(c.history).length === 0) return 'new';
  if (c.swapped) return 'swapped';
  if (repeatedlyBelowTarget(c) && workoutsSinceAsked(c) >= 1) return 'below_target';
  return 'rotation';
}

const RANK: Record<CheckInReason, number> = { new: 3, swapped: 2, below_target: 1, rotation: 0 };

/** The plan exercise ids to ask about in this workout, best first. Deterministic. */
export function pickCheckIns(sessionId: string, candidates: CheckInCandidate[], max = MAX_CHECKINS): { id: string; reason: CheckInReason }[] {
  if (max <= 0) return [];
  return candidates
    .filter(c => c.rx.sets > 0)
    .map(c => ({ id: c.id, reason: reasonFor(c), since: workoutsSinceAsked(c), tie: hash(`${sessionId}:${c.key}`) }))
    .sort((a, b) => RANK[b.reason] - RANK[a.reason] || b.since - a.since || a.tie - b.tie || a.id.localeCompare(b.id))
    .slice(0, max)
    .map(({ id, reason }) => ({ id, reason }));
}

/** Plan-level swaps from the behavior log: library ids swapped in within the last `days` days. */
export function recentlySwappedIn(events: { kind: string; payload: Record<string, unknown>; created_at: string }[], now = Date.now(), days = SWAP_DAYS): Set<string> {
  const since = now - days * 86400000;
  const out = new Set<string>();
  for (const e of events) {
    if (e.kind !== 'swap' || Date.parse(e.created_at) < since) continue;
    const to = e.payload?.to as { id?: string | null } | undefined;
    if (to?.id) out.add(to.id);
  }
  return out;
}
