import { show, type Unit } from './units.ts';
import { workingWeight } from './progression.ts';
import { strength, measureOf, bestOf, better, chartValue, countsForRecords, setText, gainText, type MeasureKind, type MSet } from './measure.ts';

// Progress numbers, computed from finished workouts. Pure functions only (unit tested).
//
// Each lift is measured its own way (lib/measure.ts): external loads by a strength estimate (Epley, reps capped at
// 12), bodyweight by reps, added load by the weight added, assistance by how LITTLE was needed, holds by seconds.
// The same sets count everywhere: done, not skipped, not a warm-up or drop set.

export type PSet = { reps: number | null; weight: number | null; set_type?: string | null; skipped?: boolean | null };
export type PLog = { exercise_name: string; exercise_id?: string | null; exercise_sets: PSet[] | null };
/** is_deload: a planned light session. Shown on the chart, never a record, never sets the best or the starting point. */
export type PSession = { id: string; completed_at: string; is_deload?: boolean | null; exercise_logs: PLog[] | null };

/**
 * One workout of one lift. weight/reps: the best set, measured the lift's own way (lib/measure.ts). value: what the
 * chart plots. workWeight: the weight actually worked at (most sets). weightUp: workWeight is higher than at the
 * previous non-deload workout (external loads only), so a dip in the estimate right after it is a planned step up.
 */
export type Point = { sessionId: string; date: Date; weight: number; reps: number; value: number; record: boolean; deload: boolean; workWeight: number; weightUp: boolean };
export type LiftProgress = {
  key: string; name: string; kind: MeasureKind;
  points: Point[];            // oldest first, one per workout
  best: Point;                // best ever (never a deload unless there's nothing else)
  first: Point;
};
export type Summary = { workouts: number; thisMonth: number; weekStreak: number; recordsLast30: number };

export { strength };

/** Monday 00:00 local time of the week containing d. */
export function weekStartOf(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - dow);
  return x;
}

/**
 * Lifts over time. `trackingOf(exerciseId)`: the library's tracking type (assisted, timed...), when known; without
 * it a lift with weight is an external load and one without is bodyweight reps (as before).
 */
export function liftProgress(sessions: PSession[], trackingOf: (exerciseId: string) => string | null | undefined = () => null): LiftProgress[] {
  const ordered = [...sessions].sort((a, b) => +new Date(a.completed_at) - +new Date(b.completed_at) || a.id.localeCompare(b.id));
  const lifts = new Map<string, { name: string; id: string | null; pts: { sessionId: string; date: Date; deload: boolean; sets: MSet[] }[] }>();
  for (const s of ordered) {
    const date = new Date(s.completed_at);
    for (const log of s.exercise_logs ?? []) {
      const sets = (log.exercise_sets ?? []).filter(countsForRecords).map(x => ({ weight: x.weight ?? 0, reps: x.reps ?? 0 }));
      if (!sets.length) continue;
      const key = log.exercise_id ?? log.exercise_name.trim().toLowerCase();
      const entry = lifts.get(key) ?? { name: log.exercise_name, id: log.exercise_id ?? null, pts: [] };
      entry.name = log.exercise_name; // latest name wins
      const same = entry.pts.find(p => p.sessionId === s.id);
      if (same) same.sets.push(...sets); // the same exercise twice in one workout: one point, its best set
      else entry.pts.push({ sessionId: s.id, date, deload: !!s.is_deload, sets });
      lifts.set(key, entry);
    }
  }
  const out: LiftProgress[] = [];
  for (const [key, e] of lifts) {
    const kind = measureOf(e.id ? trackingOf(e.id) : null, e.pts.flatMap(p => p.sets));
    let top: MSet | null = null; let lastWork: number | null = null;
    const points: Point[] = e.pts.map(p => {
      const bestSet = bestOf(kind, p.sets)!;
      const workWeight = workingWeight(p.sets);
      const base = { sessionId: p.sessionId, date: p.date, weight: bestSet.weight, reps: bestSet.reps, value: chartValue(kind, bestSet), deload: p.deload, workWeight };
      if (p.deload) return { ...base, record: false, weightUp: false }; // never a record, never moves the bar
      const record = top !== null && better(kind, bestSet, top); // the first time is a starting point, not a record
      const weightUp = kind === 'load' && lastWork !== null && workWeight > lastWork; // vs the last NON-deload workout
      if (!top || better(kind, bestSet, top)) top = bestSet;
      lastWork = workWeight;
      return { ...base, record, weightUp };
    });
    const real = points.filter(p => !p.deload);
    const pool = real.length ? real : points;
    const best = pool.reduce((a, b) => (better(kind, b, a) ? b : a), pool[0]);
    out.push({ key, name: e.name, kind, points, best, first: pool[0] });
  }
  // Most recently trained first.
  return out.sort((a, b) => +b.points[b.points.length - 1].date - +a.points[a.points.length - 1].date);
}

export function summary(sessions: PSession[], lifts: LiftProgress[], now = new Date()): Summary {
  const dates = sessions.map(s => new Date(s.completed_at));
  const thisMonth = dates.filter(d => d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()).length;
  // Consecutive weeks with at least one workout, counting back from this week (or last week, so the
  // streak doesn't read 0 on a Monday morning before the first workout of the week).
  const weeks = new Set(dates.map(d => +weekStartOf(d)));
  let cursor = weekStartOf(now);
  if (!weeks.has(+cursor)) cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 7);
  let weekStreak = 0;
  while (weeks.has(+cursor)) { weekStreak++; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 7); }
  const since = +now - 30 * 864e5;
  const recordsLast30 = lifts.reduce((n, l) => n + l.points.filter(p => p.record && +p.date >= since).length, 0);
  return { workouts: sessions.length, thisMonth, weekStreak, recordsLast30 };
}

/** Records from the last `days` days, newest first, each with the previous best for comparison. */
export function recentRecords(lifts: LiftProgress[], now = new Date(), days = 30) {
  const since = +now - days * 864e5;
  const out: { lift: LiftProgress; point: Point; previous: Point }[] = [];
  for (const l of lifts) {
    l.points.forEach((p, i) => {
      if (!p.record || +p.date < since) return;
      const previous = l.points.slice(0, i).filter(q => !q.deload).reduce((a, b) => (better(l.kind, b, a) ? b : a));
      out.push({ lift: l, point: p, previous });
    });
  }
  return out.sort((a, b) => +b.point.date - +a.point.date);
}

/** Weights are stored in pounds; shown in the person's unit, the lift's own way ("40 lb assist × 8", "40 s"). */
export function setLabel(p: { weight: number; reps: number }, unit: Unit = 'lb', kind?: MeasureKind): string {
  return setText(kind ?? (p.weight > 0 ? 'load' : 'bodyweight'), p, unit);
}

/**
 * How a lift has improved since the first time, in words anyone can read at a glance: "+20 lb", "+3 reps",
 * "20 lb less assistance", "+10 seconds". For external loads a step up in working weight is credited on its own
 * (double progression trades reps for weight), so a step up never reads as a loss. Null when nothing to celebrate.
 */
export function improvement(l: LiftProgress, unit: Unit = 'lb'): string | null {
  const real = l.points.filter(p => !p.deload);
  if (real.length < 2) return null;
  const workUp = l.kind === 'load' ? show(Math.max(...real.map(p => p.workWeight)), unit) - show(real[0].workWeight, unit) : 0;
  return gainText(l.kind, l.first, l.best, unit, workUp);
}

/** One plain sentence for the top of Progress. */
export function headline(lifts: LiftProgress[], s: Summary): string {
  if (s.workouts === 0) return '';
  if (s.workouts === 1) return 'Your first workout is in. These are your starting numbers: beat any of them next time and it counts as a record.';
  const tracked = lifts.filter(l => l.points.filter(p => !p.deload).length > 1);
  const up = tracked.filter(l => improvement(l) !== null).length; // a weight increase counts as stronger
  if (!tracked.length) return `${s.workouts} workouts done. Repeat an exercise and you'll see it improve here.`;
  if (!up) return `${s.workouts} workouts done. Records come from beating your best set, one rep or one small jump at a time.`;
  return `You're stronger on ${up} of ${tracked.length} ${tracked.length === 1 ? 'lift' : 'lifts'} since you started.`;
}
