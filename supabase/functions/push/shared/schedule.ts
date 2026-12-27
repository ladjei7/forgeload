// Scheduling rules: Flexible Rotation (default) and the optional Weekly Schedule.
// Pure functions on local dates ('YYYY-MM-DD' in the user's time zone). No database, no UI.
//
// Definitions (spec section 3.1):
//  - Scheduled session: in Weekly mode, a (weekday -> workout day) slot that falls on a date.
//  - Completed session: a session with completed_at set and at least one saved set. Counted on the
//    LOCAL date of completion, so a 11:30 pm workout counts for that day.
//  - Partially completed: started, never finished. NOT completed. Resume or discard comes first.
//  - Skipped: the user explicitly skipped it (a decision). Never inferred.
//  - Rescheduled: the user moved it to another date (a decision with a new date).
//  - Missed: a scheduled slot whose date has fully passed (date < today) with no completion of that
//    workout anywhere in the same training week and no decision about it. Never inferred from
//    "hasn't opened the app in days".
//  - Rest day: any date without a slot. Nothing is ever missed on a rest day.

export type Mode = 'rotation' | 'weekly';
/** weekday: 0 = Monday ... 6 = Sunday. */
export type Slot = { weekday: number; dayId: string };
/** since: the date the weekly schedule was turned on or last changed. Nothing before it can be missed. */
export type Schedule = { mode: Mode; weekStart: number; slots: Slot[]; since?: string };
export type Completion = { dayId: string; date: string };
export type Decision = { date: string; dayId: string; action: 'skipped' | 'rescheduled' | 'dismissed' | 'did_today_instead'; to?: string };
export type Occurrence = { date: string; dayId: string };

// ---- date helpers (local calendar math on Y-M-D strings; no time zone surprises) ----
const toDate = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
/** 0 = Monday ... 6 = Sunday */
export const weekdayOf = (s: string) => (toDate(s).getUTCDay() + 6) % 7;
export function weekStartOf(s: string, weekStart = 0): string { return addDays(s, -((weekdayOf(s) - weekStart + 7) % 7)); }

/** Scheduled occurrences for the training week containing `date`. */
export function occurrencesForWeek(sch: Schedule, date: string): Occurrence[] {
  if (sch.mode !== 'weekly') return [];
  const start = weekStartOf(date, sch.weekStart);
  const seen = new Set<string>(); const out: Occurrence[] = [];
  for (const sl of sch.slots) {
    const date = addDays(start, (sl.weekday - sch.weekStart + 7) % 7);
    if (sch.since && date < sch.since) continue; // the schedule did not exist yet (or was different)
    const k = `${date}|${sl.dayId}`;
    if (seen.has(k)) continue; // a duplicated slot never creates two occurrences
    seen.add(k); out.push({ date, dayId: sl.dayId });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const sameWeek = (a: string, b: string, ws: number) => weekStartOf(a, ws) === weekStartOf(b, ws);

/** Missed workouts in the training week containing `weekDate`, judged as of `asOf`, oldest first. */
export function missedInWeek(sch: Schedule, weekDate: string, asOf: string, done: Completion[], decisions: Decision[]): Occurrence[] {
  if (sch.mode !== 'weekly') return [];
  const occ = occurrencesForWeek(sch, weekDate);
  const doneThisWeek = done.filter(c => sameWeek(c.date, weekDate, sch.weekStart));
  const used = new Set<number>(); // one completion satisfies one occurrence (two Upper A slots need two Upper A sessions)
  const missed: Occurrence[] = [];
  for (const o of occ) {
    const ci = doneThisWeek.findIndex((c, i) => !used.has(i) && c.dayId === o.dayId);
    if (ci >= 0) { used.add(ci); continue; }
    if (o.date >= asOf) continue; // the day is not over yet; late training still counts
    if (decisions.some(d => d.date === o.date && d.dayId === o.dayId)) continue;
    missed.push(o);
  }
  return missed;
}
export const missedThisWeek = (sch: Schedule, today: string, done: Completion[], decisions: Decision[]) => missedInWeek(sch, today, today, done, decisions);

/** Today's planned workout in Weekly mode, if any and not yet done. */
export function plannedToday(sch: Schedule, today: string, done: Completion[]): string | null {
  if (sch.mode !== 'weekly') return null;
  const o = occurrencesForWeek(sch, today).find(x => x.date === today);
  if (!o) return null;
  return done.some(c => c.date === today && c.dayId === o.dayId) ? null : o.dayId;
}

export type HomePrompt =
  | { kind: 'resume'; sessionId: string }
  | { kind: 'missed'; missed: Occurrence; today: string | null }
  | { kind: 'new_week'; unfinished: Occurrence[] }
  | { kind: 'none' };

/**
 * What Home should lead with. An unfinished workout always wins (resume or discard), and no
 * schedule prompt is ever shown while a workout is active.
 * `promptedKeys` are prompts the user already answered or dismissed, so nothing repeats.
 */
export function homePrompt(p: {
  sch: Schedule; today: string; done: Completion[]; decisions: Decision[];
  activeSessionId: string | null; promptedKeys: string[];
}): HomePrompt {
  if (p.activeSessionId) return { kind: 'resume', sessionId: p.activeSessionId };
  if (p.sch.mode !== 'weekly') return { kind: 'none' };
  const weekKey = `week:${weekStartOf(p.today, p.sch.weekStart)}`;
  if (!p.promptedKeys.includes(weekKey)) {
    const thisWeek = weekStartOf(p.today, p.sch.weekStart);
    const unfinished = missedInWeek(p.sch, addDays(thisWeek, -1), thisWeek, p.done, p.decisions);
    if (unfinished.length) return { kind: 'new_week', unfinished };
  }
  const missed = missedThisWeek(p.sch, p.today, p.done, p.decisions).filter(o => !p.promptedKeys.includes(`missed:${o.date}:${o.dayId}`));
  if (missed.length) return { kind: 'missed', missed: missed[missed.length - 1], today: plannedToday(p.sch, p.today, p.done) };
  return { kind: 'none' };
}

// ---- Flexible Rotation: explicit skips ----
export type RotationEvent = { dayId: string; at: string; kind: 'completed' | 'skipped' };
/** The rotation advances past the latest completed OR explicitly skipped workout. Partial sessions never count. */
export function rotationAnchor(events: RotationEvent[]): string | null {
  const last = [...events].sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  return last ? last.dayId : null;
}

/**
 * Suggest a weekly schedule: `visits` days spread across the week with rest between where possible, workouts in order. The
 * number of visits is the person's, not the number of workouts (SCI-08): someone who trains once a week with a 3-workout
 * plan is never quietly given 3 days. More visits than workouts start the list again; fewer leave some out (`unplanned`).
 */
export function suggestSchedule(dayIds: string[], weekStart = 0, visits: number = dayIds.length): Schedule {
  const n = dayIds.length ? Math.min(Math.max(1, Math.round(visits)), 7) : 0;
  const patterns: Record<number, number[]> = { 1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] };
  const days = patterns[n] ?? [];
  return { mode: 'weekly', weekStart, slots: days.map((w, i) => ({ weekday: (w + weekStart) % 7, dayId: dayIds[i % dayIds.length] })) };
}

/** Workouts a weekly schedule never reaches: fixed days repeat the same workouts every week. */
export const unplanned = (dayIds: string[], slots: Slot[]): string[] => dayIds.filter(id => !slots.some(s => s.dayId === id));

// ---- What's next (shared by Home and the workout screen so they always agree) ----
export type NextPick = {
  dayId: string | null;
  why: 'rotation' | 'planned' | 'moved' | 'rest';
  /** On a rest day: the next planned workout later this week, if any. */
  nextPlanned?: Occurrence;
};

/**
 * Rotation mode: the rotation decides. Weekly mode: a workout the user moved to today, then today's
 * planned workout, otherwise it is a rest day and "train anyway" pulls the next planned workout forward
 * (or the rotation, if nothing else is planned this week).
 */
export function chooseNext(p: { sch: Schedule; today: string; done: Completion[]; decisions: Decision[]; rotationNext: string | null }): NextPick {
  if (p.sch.mode !== 'weekly') return { dayId: p.rotationNext, why: 'rotation' };
  const doneToday = (dayId: string) => p.done.some(c => c.date === p.today && c.dayId === dayId);
  const moved = p.decisions.find(d => d.action === 'rescheduled' && d.to === p.today && !doneToday(d.dayId));
  if (moved) return { dayId: moved.dayId, why: 'moved' };
  const planned = plannedToday(p.sch, p.today, p.done);
  if (planned) return { dayId: planned, why: 'planned' };
  const doneThisWeek = p.done.filter(c => sameWeek(c.date, p.today, p.sch.weekStart)).map(c => c.dayId);
  const nextPlanned = occurrencesForWeek(p.sch, p.today).find(o => o.date > p.today && !doneThisWeek.includes(o.dayId))
    // Nothing left this week (a weekend, say): point at the first planned day of next week.
    ?? occurrencesForWeek(p.sch, addDays(p.today, 7)).find(o => o.date > p.today);
  return { dayId: nextPlanned?.dayId ?? p.rotationNext, why: 'rest', nextPlanned };
}

/** Days left in this training week, today included (for "Move it to another day"). */
export function daysLeftInWeek(today: string, weekStart = 0): string[] {
  const start = weekStartOf(today, weekStart); const out: string[] = [];
  for (let i = 0; i < 7; i++) { const d = addDays(start, i); if (d >= today) out.push(d); }
  return out;
}

/** Local calendar date (YYYY-MM-DD) of a timestamp, in the device's time zone. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
