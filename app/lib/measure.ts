// What "better" means for each kind of exercise (FL-04, FL-12). Pure: shared by Progress, records, the workout
// finish summary and History so they all agree. Weights are stored pounds here; callers convert to show them.
//
//   load      external weight x reps (barbell, dumbbell per hand, machine): strength estimate (Epley, reps capped at 12)
//   bodyweight reps with no weight: more reps
//   added     weight added to bodyweight (belt, vest): more added weight, then more reps
//   assisted  machine or band assistance: LESS assistance is better, then more reps. More help is never a record.
//   time      a hold in seconds: longer
//   loaded_time  a hold with a weight: heavier, then longer
import { show, label, type Unit } from './units.ts';

export type MeasureKind = 'load' | 'bodyweight' | 'added' | 'assisted' | 'time' | 'loaded_time';
export type MSet = { weight: number; reps: number }; // reps = seconds for time kinds

/** Which sets count anywhere a best, a record or a chart is shown: done (reps over 0, not skipped), not a warm-up, not a drop set. */
export const countsForRecords = (s: { reps?: number | null; skipped?: boolean | null; set_type?: string | null }) =>
  !s.skipped && (s.reps ?? 0) > 0 && s.set_type !== 'warmup' && s.set_type !== 'drop';

export function strength(weight: number, reps: number): number {
  if (reps <= 0 || weight <= 0) return 0;
  return Math.round(weight * (1 + Math.min(reps, 12) / 30));
}

/**
 * The kind, from the library's tracking type when known. Custom and older exercises without one: weight logged
 * means load, none means bodyweight (as before).
 */
export function measureOf(tracking: string | null | undefined, sets: { weight?: number | null }[] = []): MeasureKind {
  const weighted = sets.some(s => (s.weight ?? 0) > 0);
  switch (tracking) {
    case 'assisted_reps': return 'assisted';
    case 'added_weight_reps': return 'added';
    case 'bodyweight_reps': return weighted ? 'added' : 'bodyweight';
    case 'duration': case 'distance_duration': return weighted ? 'loaded_time' : 'time';
    case 'weight_duration': return 'loaded_time';
    case 'weight_reps': return 'load';
    default: return weighted ? 'load' : 'bodyweight';
  }
}

/** Tracking types Train can log. Train shows any other type (distance_duration, or one it doesn't know) but never
 *  logs it, so nothing is saved as weight × reps by mistake (UX-14). No type (older custom lifts) logs as before. */
export const LOGGABLE_TRACKING: ReadonlySet<string> = new Set(['weight_reps', 'bodyweight_reps', 'added_weight_reps', 'assisted_reps', 'duration', 'weight_duration']);
export function unloggable(tracking: string | null | undefined): boolean {
  return !!tracking && !LOGGABLE_TRACKING.has(tracking);
}
export function unloggableReason(tracking: string): string {
  return tracking === 'distance_duration' ? 'distance and time' : `its tracking type ("${tracking}")`;
}

/** Comparable score, compared left to right. Higher is better in every position. */
export function score(kind: MeasureKind, s: MSet): number[] {
  switch (kind) {
    case 'load': return [strength(s.weight, s.reps), s.weight];
    case 'bodyweight': return [s.reps];
    case 'added': return [s.weight, s.reps];
    case 'assisted': return [-s.weight, s.reps];
    case 'time': return [s.reps];
    case 'loaded_time': return [s.weight, s.reps];
  }
}
export function compare(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; }
  return 0;
}
export const better = (kind: MeasureKind, a: MSet, b: MSet) => compare(score(kind, a), score(kind, b)) > 0;

/** The best of these sets for this kind (the earliest on a tie), or null. */
export function bestOf<T extends MSet>(kind: MeasureKind, sets: T[]): T | null {
  let best: T | null = null;
  for (const s of sets) if (!best || better(kind, s, best)) best = s;
  return best;
}

/** The single number a chart plots, and whether lower is better there (assistance). */
export function chartValue(kind: MeasureKind, s: MSet): number {
  switch (kind) {
    case 'load': return strength(s.weight, s.reps);
    case 'added': case 'assisted': return s.weight;
    default: return s.reps;
  }
}
export const lowerIsBetter = (kind: MeasureKind) => kind === 'assisted';
/** What the chart's line means, for its label. */
export function chartMeaning(kind: MeasureKind, unit: Unit): string {
  switch (kind) {
    case 'load': return 'strength estimate (weight and reps together)';
    case 'bodyweight': return 'reps';
    case 'added': return `added weight (${label(unit)})`;
    case 'assisted': return `assistance (${label(unit)}, lower is better)`;
    case 'time': return 'seconds';
    case 'loaded_time': return 'seconds held';
  }
}

/** "135 lb × 8", "12 reps", "+25 lb × 8", "40 lb assist × 8", "40 s", "20 lb × 30 s". Weight in stored pounds. */
export function setText(kind: MeasureKind, s: MSet, unit: Unit = 'lb'): string {
  const w = `${show(s.weight, unit)} ${label(unit)}`;
  switch (kind) {
    case 'load': return s.weight > 0 ? `${w} × ${s.reps}` : `${s.reps} reps`;
    case 'bodyweight': return `${s.reps} reps`;
    case 'added': return s.weight > 0 ? `+${w} × ${s.reps}` : `${s.reps} reps`;
    case 'assisted': return s.weight > 0 ? `${w} assist × ${s.reps}` : `${s.reps} reps, no assistance`;
    case 'time': return `${s.reps} s`;
    case 'loaded_time': return s.weight > 0 ? `${w} × ${s.reps} s` : `${s.reps} s`;
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * How the best compares with the first time, in words: "+20 lb", "+3 reps", "20 lb less assistance",
 * "+10 seconds". `workUp` (load only): rise in the weight worked at, so a step up in weight is credited even
 * when the best set's estimate didn't rise. Null when there's nothing to celebrate.
 */
export function gainText(kind: MeasureKind, first: MSet, best: MSet, unit: Unit = 'lb', workUp = 0): string | null {
  const dW = r1(show(best.weight, unit) - show(first.weight, unit)), dR = best.reps - first.reps;
  const u = label(unit);
  const improved = better(kind, best, first);
  switch (kind) {
    case 'load': {
      const up = Math.max(r1(workUp), improved ? dW : 0);
      if (up > 0) return `+${up} ${u}`;
      if (!improved) return null;
      return best.weight === first.weight ? `+${dR} reps` : 'More reps';
    }
    case 'bodyweight': return improved ? `+${dR} reps` : null;
    case 'added': return !improved ? null : dW > 0 ? `+${dW} ${u} added` : `+${dR} reps`;
    case 'assisted': return !improved ? null : dW < 0 ? `${r1(-dW)} ${u} less assistance` : `+${dR} reps`;
    case 'time': return improved ? `+${dR} seconds` : null;
    case 'loaded_time': return !improved ? null : dW > 0 ? `+${dW} ${u}` : `+${dR} seconds`;
  }
}

/** One workout's work, for History's comparison with last time; null when a total would mislead. */
export function workload(kind: MeasureKind, sets: MSet[], perHand: boolean): { value: number; what: string } | null {
  switch (kind) {
    case 'load': return { value: sets.reduce((n, s) => n + s.weight * s.reps, 0), what: perHand ? 'total weight moved (per hand)' : 'total weight moved' };
    case 'bodyweight': return { value: sets.reduce((n, s) => n + s.reps, 0), what: 'total reps' };
    case 'time': return { value: sets.reduce((n, s) => n + s.reps, 0), what: 'total seconds' };
    default: return null; // assistance, added load and loaded holds don't add up to one meaningful total
  }
}
