// Pure rules for plan writes (no network). Shared by the plan editor, templates and tests.
import { uuidV5 } from './occurrence.ts';

/** The limits the database enforces (migration 024). Reps may be seconds for timed exercises. */
export const RX_LIMITS = { setsMax: 20, repsMax: 600 } as const;

/** Problem with a prescription, in words for the person, or null when it is valid. */
export function prescriptionProblem(sets: number, repMin: number, repMax: number): string | null {
  const whole = (n: number) => Number.isInteger(n);
  if (![sets, repMin, repMax].every(n => Number.isFinite(n) && whole(n))) return 'Check the numbers: use whole numbers for sets and reps.';
  if (sets < 1 || sets > RX_LIMITS.setsMax) return `Check the numbers: sets must be 1 to ${RX_LIMITS.setsMax}.`;
  if (repMin < 1 || repMax > RX_LIMITS.repsMax) return `Check the numbers: reps (or seconds) must be 1 to ${RX_LIMITS.repsMax}.`;
  if (repMin > repMax) return 'Check the numbers: min reps must be at most max reps.';
  return null;
}

/** Reads three text inputs as a prescription. */
export function parsePrescription(sets: string, repMin: string, repMax: string): { sets: number; repMin: number; repMax: number; problem: string | null } {
  const n = (s: string) => (/^\s*\d+\s*$/.test(s) ? parseInt(s, 10) : NaN);
  const r = { sets: n(sets), repMin: n(repMin), repMax: n(repMax) };
  return { ...r, problem: prescriptionProblem(r.sets, r.repMin, r.repMax) };
}

export type NewExercise = { name: string; exercise_id: string | null; sets: number; rep_min: number; rep_max: number };
export type NewDay = { name: string; exercises: NewExercise[] };
export type NewPlan = { requestId: string; name: string; current: boolean; days: NewDay[] };

/** Everything wrong with a whole new plan before it is sent (the database checks the same). */
export function planProblem(p: NewPlan): string | null {
  if (!p.requestId) return 'Missing request id.';
  const name = p.name.trim();
  if (!name || name.length > 80) return 'Plan names are 1 to 80 characters.';
  if (p.days.length > 14) return 'A plan has at most 14 workouts.';
  for (const d of p.days) {
    if (!d.name.trim() || d.name.trim().length > 60) return 'Workout names are 1 to 60 characters.';
    for (const e of d.exercises) {
      if (!e.name.trim()) return 'Every exercise needs a name.';
      const bad = prescriptionProblem(e.sets, e.rep_min, e.rep_max);
      if (bad) return `${e.name}: ${bad}`;
    }
  }
  return null;
}

/**
 * One request id per intended creation. A retry of the same thing (after an error or a lost answer) reuses the id,
 * so the database returns the plan it already made instead of making a second. Success forgets it, so a later,
 * deliberate add of the same thing is a new request.
 */
export function requestIds(make: () => string) {
  const open = new Map<string, string>();
  return {
    for(signature: string): string { let id = open.get(signature); if (!id) { id = make(); open.set(signature, id); } return id; },
    done(signature: string) { open.delete(signature); },
  };
}

/**
 * Guards asynchronous reads that belong to a selected parent (a plan or a workout). Only the answer to the latest
 * request for the parent still on screen is applied; anything older is dropped.
 */
export function latestOnly() {
  let seq = 0;
  return {
    begin(): number { seq += 1; return seq; },
    current(token: number): boolean { return token === seq; },
    cancel() { seq += 1; },
  };
}

/** Ids for the separate-writes path (database without migration 024), derived from the request: a resent or retried
 *  write updates the same rows instead of adding new ones. */
export const fallbackIds = (requestId: string) => ({
  plan: uuidV5(`plan|${requestId}`),
  day: (i: number) => uuidV5(`plan-day|${requestId}|${i}`),
  exercise: (i: number, j: number) => uuidV5(`plan-exercise|${requestId}|${i}|${j}`),
});
