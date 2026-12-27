import { workingSet, defaultRestSeconds, type PrevSet } from './progression.ts';
import { recommend, buildProfile, type ExerciseProfile, type Recommendation } from './engine/index.ts';
import type { Unit } from './units.ts';
import { RULES } from './rules.ts';
import { liveHistory, historyUnavailable, measureUnknown, type LiveRow } from './liveHistory.ts';

export type HistEntry = { id?: string | null; sessionId?: string | null; planExerciseId?: string | null; name: string; exerciseId: string | null; at: string; is_deload?: boolean | null; sets: { set_number: number; reps: number; weight: number; set_type?: string | null; skipped?: boolean | null }[]; prescription?: { sets: number; repMin: number; repMax: number } | null };
export type PlanExLite = { id?: string; name: string; exerciseId: string | null; sets: number; repMin: number; repMax: number };
export type ExSummary = { name: string; sets: number; repMin: number; repMax: number; last: PrevSet[] | null; lastShown: PrevSet | null; target: Recommendation };

/** HistEntry (Home's shape) as a live-history row. Entries without ids get stable ones from their position. */
export function toLiveRows(hist: HistEntry[]): LiveRow[] {
  return hist.map((h, i) => ({ id: h.id ?? `h${String(i).padStart(6, '0')}`, workout_session_id: h.sessionId ?? `s${h.at}`, plan_exercise_id: h.planExerciseId ?? null,
    exercise_name: h.name, exercise_id: h.exerciseId, target_sets: h.prescription?.sets ?? null, target_rep_min: h.prescription?.repMin ?? null, target_rep_max: h.prescription?.repMax ?? null,
    workout_sessions: { completed_at: h.at, is_deload: h.is_deload ?? false }, exercise_sets: h.sets }));
}

/** Sets of the session next time builds on (most recent non-deload), in stored pounds. Same rule as Train. */
export function lastSets(hist: HistEntry[], ex: { name: string; exerciseId: string | null }): PrevSet[] | null {
  return liveHistory([{ id: 'x', exercise_name: ex.name, exercise_id: ex.exerciseId }], toLiveRows(hist), 'lb').prev.x;
}

/**
 * Up-next summary: the same history path (lib/liveHistory) and engine as the workout screen. Weights in `hist`
 * are stored pounds; `profileFor` gives each exercise's profile (equipment, step), defaulting to plain weight x reps.
 * `failed`: past workouts could not be read, so no target is guessed.
 */
export function summarize(plan: PlanExLite[], hist: HistEntry[], unit: Unit = 'lb', profileFor: (p: PlanExLite) => ExerciseProfile = () => buildProfile(null, unit), failed = false, unclear: (p: PlanExLite) => boolean = () => false): ExSummary[] {
  const blocks = plan.map((p, i) => ({ id: p.id ?? `plan-${i}`, exercise_name: p.name, exercise_id: p.exerciseId, rep_min: p.repMin, rep_max: p.repMax }));
  const live = liveHistory(blocks, toLiveRows(hist), unit);
  return plan.map((p, i) => {
    const id = blocks[i].id;
    const last = live.prev[id];
    const rx = { sets: p.sets, repMin: p.repMin, repMax: p.repMax };
    const target = failed ? historyUnavailable(rx, profileFor(p)) : unclear(p) ? measureUnknown(rx, profileFor(p)) : recommend(live.sessions[id] ?? [], rx, profileFor(p));
    return { name: p.name, sets: p.sets, repMin: p.repMin, repMax: p.repMax, last, lastShown: last ? workingSet(last) : null, target };
  });
}

/** Short target for a list: "70×9,8,8", "BW×12,12,12", "60 assist×9,8", "hold 45,40s", "your call". */
export function compactTarget(t: Recommendation): string {
  const reps = t.repsBySet ? t.repsBySet.join(',') + (t.measure === 'seconds' ? 's' : '') : '';
  if (t.action === 'review') return 'your call';
  if (t.action === 'harder_variation') return `harder ×${reps}`;
  if (t.weight === null) return `×${reps}`;
  if (t.weight === 0) return t.measure === 'seconds' ? `hold ${reps}` : `BW×${reps}`;
  return `${t.weight}${t.load === 'assisted' ? ' assist' : ''}×${reps}`;
}

/** Short "last time" for a list, measured like the target: "205×10", "60 assist×8", "40s", "BW×12". */
export function compactLast(s: PrevSet, t: Pick<Recommendation, 'measure' | 'load'>): string {
  const reps = `${s.reps}${t.measure === 'seconds' ? 's' : ''}`;
  if (s.weight === 0) return t.measure === 'seconds' ? reps : `BW×${reps}`;
  return `${s.weight}${t.load === 'assisted' ? ' assist' : ''}×${reps}`;
}

/** Monday 00:00 local of the week containing d. */
export function weekStart(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/** Seven booleans, Monday first: did the user complete a workout that local day? */
export function weekDots(completedAt: string[], now: Date): boolean[] {
  const start = weekStart(now).getTime(), day = 24 * 3600 * 1000;
  const dots = Array<boolean>(7).fill(false);
  for (const iso of completedAt) {
    const t = new Date(iso); const local = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
    const i = Math.round((local - start) / day);
    if (i >= 0 && i < 7) dots[i] = true;
  }
  return dots;
}

export const todayIndex = (now: Date) => (now.getDay() + 6) % 7;

/** Rough minutes for a planned workout: work time plus the default rest after each set except the last. Shown as "about". */
export function estimateMinutes(plan: { sets: number; repMax: number }[]): number {
  const est = RULES.durationEstimate;
  let sec = 0, sets = 0;
  for (const p of plan) { sets += p.sets; sec += est.secondsSetupPerExercise + p.sets * (est.secondsPerSetWork + defaultRestSeconds(p.repMax)); }
  if (sets === 0) return 0;
  const last = plan[plan.length - 1];
  sec -= defaultRestSeconds(last.repMax); // no rest after the final set
  sec += est.secondsWarmup;
  return Math.max(5, Math.round(sec / 60 / 5) * 5);
}

/** "Workout 2 of 4" in the rotation. Position of the next day, 1-based. */
export function rotationPosition(dayIds: string[], nextId: string | null): { n: number; of: number } | null {
  const i = nextId ? dayIds.indexOf(nextId) : -1;
  return i < 0 ? null : { n: i + 1, of: dayIds.length };
}
