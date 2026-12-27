// The history Home and Train both build today's targets from (FL-03). Pure: unit tested without a database.
//
// One rule for which past logs belong to an exercise, one newest-first order with deterministic ties, and one
// per-block split (a lift done twice in a workout learns each block from its own past block, FL-01). The query
// side (historyQuery.ts) asks for the newest logs of each exercise; nothing here depends on the order rows arrive.
import { historyForBlock, identityOf, normalizeName, type Occ } from './occurrence.ts';
import { bestOf, countsForRecords, type MeasureKind } from './measure.ts';
import { toSessions, type DbLog } from './engine/fromDb.ts';
import { show, type Unit } from './units.ts';
import type { PastSession, Recommendation, ExerciseProfile, Prescription } from './engine/types.ts';
import { restFor } from './engine/rest.ts';

/** Newest logs per exercise used for targets and "previous" (the engine looks at far fewer). */
export const HISTORY_PER_EXERCISE = 40;

type Sess = { id?: string | null; completed_at: string | null; is_deload?: boolean | null };
export type LiveSet = { set_number: number; reps: number; weight: number; set_type?: string | null; skipped?: boolean | null; rir?: number | null };
export type LiveRow = {
  id: string; workout_session_id: string; plan_exercise_id?: string | null;
  exercise_name: string; exercise_id: string | null; effort?: string | null;
  target_sets?: number | null; target_rep_min?: number | null; target_rep_max?: number | null;
  workout_sessions: Sess | Sess[] | null; exercise_sets: LiveSet[] | null;
};
export type Block = Occ; // { id, exercise_name, exercise_id }
export type PrevLine = { reps: number; weight: number };

const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
export const completedAt = (r: Pick<LiveRow, 'workout_sessions'>) => one(r.workout_sessions)?.completed_at ?? '';

/**
 * Does this past log belong to the plan exercise? A library exercise matches logs with its own id, and old logs
 * with no id under the same name (saved before the exercise was linked). A log linked to a DIFFERENT library
 * exercise never matches, even with the same name. A plan exercise without a library id matches by name.
 */
export function sameExercise(ex: { exercise_name: string; exercise_id: string | null }, row: { exercise_name: string; exercise_id: string | null }): boolean {
  if (ex.exercise_id) return row.exercise_id === ex.exercise_id || (!row.exercise_id && normalizeName(row.exercise_name) === normalizeName(ex.exercise_name));
  return normalizeName(row.exercise_name) === normalizeName(ex.exercise_name);
}

/**
 * A value inside a PostgREST or=() filter, double-quoted (names may contain commas or parentheses). Wildcards in a
 * name (% _ *) can only widen the candidates the database returns; sameExercise() decides exactly, in memory.
 */
const lit = (s: string) => `"${s.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The database filter for sameExercise(): candidate rows (sameExercise() still decides, in memory). */
export function identityFilter(ex: { exercise_name: string; exercise_id: string | null }): string {
  return ex.exercise_id
    ? `exercise_id.eq.${ex.exercise_id},and(exercise_id.is.null,exercise_name.ilike.${lit(ex.exercise_name)})`
    : `exercise_name.ilike.${lit(ex.exercise_name)}`;
}

/** Completed logs, each once, newest first; ties by workout id then log id (both descending) so order never varies. */
export function newestFirst<R extends LiveRow>(rows: R[]): R[] {
  const seen = new Set<string>();
  return rows.filter(r => completedAt(r) && !seen.has(r.id) && seen.add(r.id))
    .sort((a, b) => completedAt(b).localeCompare(completedAt(a)) || b.workout_session_id.localeCompare(a.workout_session_id) || b.id.localeCompare(a.id));
}

const counts = (s: LiveSet) => !s.skipped && s.reps > 0 && s.set_type !== 'warmup' && s.set_type !== 'drop';

export type LiveHistory = {
  sessions: Record<string, PastSession[]>;   // by block id, newest first, in the person's unit
  prev: Record<string, PrevLine[] | null>;   // by block id: last non-deload session's working sets, in set order
  lastEffortAt: Record<string, string>;      // by block id: when effort was last answered for this exercise
};

/** Splits newest-first history into what each block of today's workout learns from. */
export function liveHistory(blocks: Block[], rows: LiveRow[], unit: Unit): LiveHistory {
  const ordered = newestFirst(rows);
  const out: LiveHistory = { sessions: {}, prev: {}, lastEffortAt: {} };
  for (const b of blocks) {
    const mine = historyForBlock(b, blocks, ordered.filter(r => sameExercise(b, r)));
    out.sessions[b.id] = toSessions(mine as unknown as DbLog[], unit);
    const latest = mine.find(r => !one(r.workout_sessions)?.is_deload && (r.exercise_sets ?? []).some(counts));
    out.prev[b.id] = latest ? [...(latest.exercise_sets ?? [])].filter(counts).sort((x, y) => x.set_number - y.set_number).map(x => ({ reps: x.reps, weight: show(x.weight, unit) })) : null;
    const asked = ordered.find(r => r.effort && sameExercise(b, r));
    if (asked) out.lastEffortAt[b.id] = completedAt(asked);
  }
  return out;
}

/** What Train and Home show when past workouts could not be read: no number, and why. Never "first time". */
export function historyUnavailable(rx: Prescription, profile: ExerciseProfile): Recommendation {
  return { strategy: 'double', version: 'unavailable', action: 'review', weight: null, repsBySet: null, measure: profile.measure, restSeconds: restFor(profile, rx), basedOn: null,
    short: 'Past workouts didn’t load: no target this time.',
    reason: 'Your past workouts couldn’t be loaded, so there is no target this time. Log as usual; your sets are saved normally. Reload to try again.',
    details: [] };
}

/** The exercise's details didn't load and its range could be reps or seconds: no number, and why (SCI-01). */
export function measureUnknown(rx: Prescription, profile: ExerciseProfile): Recommendation {
  return { ...historyUnavailable(rx, profile), version: 'unknown-measure',
    short: 'Exercise details didn’t load: no target this time.',
    reason: `Forgeload couldn’t load whether ${rx.repMin}-${rx.repMax} means reps or seconds for this exercise, so there is no target this time. Log as usual, or reload to try again.` };
}

export type Best = { weight: number; reps: number }; // stored pounds; reps = seconds for timed kinds
/**
 * The best set so far for each exercise in today's workout (by identity, every block of it counts), using the
 * exercise's own measure: never a deload, never a warm-up, drop or skipped set (same sets Progress counts).
 */
export function bestSoFar(blocks: Block[], rows: LiveRow[], kindOf: (b: Block) => MeasureKind): Record<string, Best> {
  const out: Record<string, Best> = {};
  const ordered = newestFirst(rows);
  for (const b of blocks) {
    const key = identityOf(b);
    if (key in out) continue;
    const sets = ordered.filter(r => sameExercise(b, r) && !one(r.workout_sessions)?.is_deload)
      .flatMap(r => (r.exercise_sets ?? []).filter(countsForRecords).map(s => ({ weight: s.weight, reps: s.reps })));
    const best = bestOf(kindOf(b), sets);
    if (best) out[key] = best;
  }
  return out;
}
