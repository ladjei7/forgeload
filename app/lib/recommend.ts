// Starter-plan recommendation from the onboarding answers. Plain rules, no hidden scoring, and the
// reasoning is returned in words so the person can see why. These are common starting points,
// not a claim that one split beats another.

/** brand_new: never trained. new: beginner. some: intermediate. experienced: advanced. */
export type Experience = 'brand_new' | 'new' | 'some' | 'experienced';
const isNew = (e: Experience) => e === 'new' || e === 'brand_new';
/**
 * Three different numbers, kept apart (SCI-08): the days someone CAN train (their answer), the visits a week we suggest
 * starting with (`visits`), and how many workouts the plan rotates through (the template).
 */
export type Rec = { primary: string; alternatives: string[]; why: string; visits: number };

export function recommendPlan(daysPerWeek: number, experience: Experience): Rec {
  const d = Math.min(6, Math.max(1, Math.round(daysPerWeek)));
  return { ...planFor(d, experience), visits: isNew(experience) ? Math.min(4, d) : d };
}

/** Visits a week to plan for: the suggestion for the suggested plan, the days the person has for any other they pick. */
export const visitsFor = (rec: Rec, days: number, templateId?: string | null) => (!templateId || templateId === rec.primary ? rec.visits : days);

function planFor(d: number, experience: Experience): Omit<Rec, 'visits'> {

  if (d === 1) {
    return {
      primary: 'fbeod', alternatives: [],
      why: 'With 1 day a week, a full body workout trains everything each time. The plan rotates through 3 workouts, so each week you pick up where you left off.',
    };
  }

  if (d <= 3) {
    return {
      primary: 'fbeod',
      alternatives: d === 3 && !isNew(experience) ? ['ul2'] : [],
      why: d === 2
        ? 'With 2 days a week, training your whole body each session gives every muscle regular work. The plan has 3 workouts and just continues where you left off, so you are never behind.'
        : 'With 3 days a week, a full body workout each time trains most muscles several times a week with rest days between.',
    };
  }
  if (d === 4) {
    return {
      primary: 'ul2',
      alternatives: ['ap'],
      why: 'Four days fits an upper/lower split well: each muscle gets trained twice a week with a day or two to recover. Anterior/posterior is a similar alternative.',
    };
  }
  if (d === 5) {
    return isNew(experience)
      ? { primary: 'ul2', alternatives: ['ppl-ul'], why: 'You can train 5 days, but newer lifters often do well starting with 4 and adding a day once recovery feels easy. The 5 day plan is listed if you want it now.' }
      : { primary: 'ppl-ul', alternatives: ['ul2'], why: 'Five days: push, pull and legs, then upper and lower. Most muscles get about two hits a week.' };
  }
  return isNew(experience)
    ? { primary: 'ul2', alternatives: ['ppl'], why: 'Six days a week is a lot to start with. Newer lifters usually progress well on 4 days and recover better. The 6 day plan is listed if you want it anyway.' }
    : { primary: 'ppl', alternatives: ['ppl-arnold'], why: 'Six days: push, pull, legs, repeated twice a week. A good fit if you recover well and can be consistent.' };
}

// ---- Tailoring: the goal and session length change the plan itself ----
import type { PlanTemplate, TemplateEx } from './templates.ts';
import { isPosterior, isTimed, movement, roleOf, type Range, type Role } from './movements.ts';
import { rangeOf, replaced, toTemplate, toWork, type Slot, type SlotDay, type Work } from './slots.ts';
import { estimateMinutes } from './homeSummary.ts';
import { RULES } from './rules.ts';

/** fat_loss: lose fat while keeping or building muscle. fitness: general fitness. 'both' is kept for older saved answers. */
export type Goal = 'muscle' | 'strength' | 'fat_loss' | 'fitness' | 'both';
/** 25 = 20-30 min, 40 = 30-45, 55 = 45-60, 75 = more than 60. 45, 60, 90 are older saved answers. */
export type Minutes = 25 | 40 | 55 | 75 | 45 | 60 | 90;

export const GOAL_NOTE: Record<Goal, string> = {
  muscle: 'Moderate rep ranges (about 6 to 15) across the board, the usual choice for building muscle.',
  strength: 'Up to two big lifts in each workout use heavier 4 to 6 rep sets, and they come first. Everything else stays moderate.',
  both: 'One big lift in each workout uses a heavier 5 to 8 rep range. Everything else stays moderate.',
  fat_loss: 'Moderate rep ranges, the same as for building muscle. Lifting helps you keep muscle while you lose fat; your eating does most of the fat loss.',
  fitness: 'Moderate to higher reps (about 8 to 15) so sessions build strength and work capacity without very heavy sets.',
};
export const TIME_NOTE: Record<Minutes, string> = {
  25: 'Short sessions: 3 exercises a day, about 20 to 30 minutes including a short warm-up.',
  40: '4 exercises a day, about 30 to 45 minutes including warm-up.',
  55: 'Every exercise in the plan, about 45 to 60 minutes including warm-up.',
  75: 'Every exercise plus extra sets on your main lifts, about 60 to 80 minutes including warm-up.',
  45: 'Short sessions: 4 exercises a day, so each workout fits in roughly 45 minutes.',
  60: 'The standard 5 exercises a day, roughly an hour.',
  90: 'All the exercises in each workout, with plenty of rest between sets.',
};

const minutesOf = (slots: Slot[]) => estimateMinutes(slots.map(s => ({ sets: s.sets, repMax: isTimed(s.name, rangeOf(s)[1]) ? 15 : rangeOf(s)[1] })));
/** Estimated minutes for a finished workout, warm-up included. Timed holds count as an ordinary set, not as 60 reps. */
export const templateMinutes = (ex: TemplateEx[]) => estimateMinutes(ex.map(e => ({ sets: e[1], repMax: isTimed(e[0], e[3]) ? 15 : e[3] })));

/** `fill: false` keeps the base dose instead of adding sets to reach the picked time. Used only by scripts/sci-volume.ts (SCI-07). */
export type FitOpts = { newer?: boolean; fill?: boolean };

/** The goal's rep range for an exercise that isn't getting heavy sets. */
export function goalRange(name: string, r: Range, goal: Goal): Range {
  if (isTimed(name, r[1])) return r;
  // Building muscle (or keeping it while losing fat): nothing below 6 reps, so the note's "6 to 15" is true.
  if ((goal === 'muscle' || goal === 'fat_loss') && r[0] < 6) return [6, Math.max(10, r[1])];
  if (goal === 'fitness') { const lo = Math.max(8, r[0]); return [lo, Math.max(15, lo + 4)]; }
  return r;
}

const PUSH: Role[] = ['press_h', 'press_v'], PULL: Role[] = ['row', 'pull_v'];
const family = (name: string) => { const r = roleOf(name); return r && PUSH.includes(r) ? 'push' : r && PULL.includes(r) ? 'pull' : r === 'hinge' ? 'hinge' : 'squat'; };

/**
 * May this exercise get heavy sets here? The ONE rule, used both to hand them out and to offer a priority lift: a lift
 * offered under any other rule could be a promise the plan doesn't keep. Not a lift that loads an area to go easy on, and
 * not one put here so the hamstrings get trained (`steady`): a short beginner plan has it once, at moderate reps.
 * An exercise we have no details for counts as eligible (older saved names), as before.
 */
export const canGoHeavy = (s: Slot) => !s.steady && !s.flagged && (movement(s.name)?.heavy ?? !isTimed(s.name, s.base[1]));

/**
 * Strength: which lifts get the heavy 4-6 sets (SCI-09). Chosen by what the exercise is, not its place in the list:
 *  - only big multi-joint lifts, never a raise, curl, extension or lunge, and never one that loads an area to go easy on;
 *  - the first one in the workout, then the one whose kind of work (push, pull, squat, hinge) has had the least heavy work so
 *    far in the plan; within one kind, a different movement first (overhead press before a second chest press);
 *  - a priority lift, when chosen, is always first.
 * Heavy lifts move to the front of the workout, where strength work does best. Everything else keeps its own range.
 */
export function assignHeavy(days: SlotDay[], goal: Goal, priority?: string | null): SlotDay[] {
  const per = goal === 'strength' ? 2 : goal === 'both' ? 1 : 0;
  if (!per) return days;
  const done: Record<string, number> = { push: 0, pull: 0, squat: 0, hinge: 0 };
  return days.map(d => {
    const can = d.slots.filter(canGoHeavy);
    const picks: Slot[] = [];
    const first = can.find(s => s.name === priority) ?? can[0];
    if (first) { picks.push(first); done[family(first.name)]++; }
    if (first && per > 1) {
      const rest = can.filter(s => s !== first);
      const score = (s: Slot) => done[family(s.name)] * 2 + (roleOf(s.name) !== null && roleOf(s.name) === roleOf(first.name) ? 1 : 0);
      const second = rest.reduce<Slot | null>((a, b) => (!a || score(b) < score(a) ? b : a), null);
      if (second) { picks.push(second); done[family(second.name)]++; }
    }
    const heavy = (s: Slot) => picks.includes(s);
    const slots = d.slots.map(s => ({ s: { ...s, heavy: goal === 'strength' && heavy(s), base: goal === 'both' && heavy(s) ? [5, 8] as const : s.base }, at: heavy(s) ? picks.indexOf(s) : 9 }));
    return { ...d, slots: slots.sort((a, b) => a.at - b.at).map(x => x.s) }; // stable: the others keep their order
  });
}

/**
 * Short sessions keep the first exercises, which can leave a whole plan without any hamstring work (SCI-04). When it
 * would, one slot changes; no exercise is added. In order: a workout's second squat-type exercise; a machine back
 * extension; otherwise the squat-type exercise of the second workout that has one, so the first keeps it.
 */
function keepHamstrings(kept: SlotDay[], full: SlotDay[]): SlotDay[] {
  if (kept.some(d => d.slots.some(s => isPosterior(s.name)))) return kept;
  const KNEE: (Role | null)[] = ['knee', 'lunge', 'leg_ext'];
  const last = (d: SlotDay, ok: (s: Slot) => boolean) => { const i = d.slots.map(ok).lastIndexOf(true); return i; };
  let day = kept.findIndex(d => d.slots.filter(s => KNEE.includes(roleOf(s.name))).length > 1), at = -1;
  if (day >= 0) at = last(kept[day], s => KNEE.includes(roleOf(s.name)));
  if (day < 0) { day = kept.findIndex(d => d.slots.some(s => roleOf(s.name) === 'back_ext')); if (day >= 0) at = last(kept[day], s => roleOf(s.name) === 'back_ext'); }
  if (day < 0) { const with_ = kept.map((d, i) => (d.slots.some(s => KNEE.includes(roleOf(s.name))) ? i : -1)).filter(i => i >= 0); if (with_.length > 1) { day = with_[1]; at = last(kept[day], s => KNEE.includes(roleOf(s.name))); } }
  if (day < 0 || at < 0) return kept;
  const names = new Set(kept[day].slots.map(s => s.name));
  const options = [...full[day].slots, ...full.flatMap(d => d.slots)].filter(s => isPosterior(s.name) && !names.has(s.name));
  const pick = options[0];
  if (!pick) return kept;
  return kept.map((d, i) => (i !== day ? d : { ...d, slots: d.slots.map((s, j) => (j !== at ? s : { ...replaced(s, 'coverage', pick.name, pick.base), steady: true })) }));
}

/** An exercise the plan can't lose without losing its only work of that kind. */
const isLastOfKind = (days: SlotDay[], s: Slot) => isPosterior(s.name) && !days.some(d => d.slots.some(x => x.id !== s.id && isPosterior(x.name)));

/**
 * Goal sets the rep ranges; session length sets how much work fits. Short sessions keep the first
 * exercises (the main lifts come first). Then sets are added or removed until the estimate, warm-up
 * included, lands in the range the person picked.
 */
export function tailorWork(w: Work, goal: Goal, minutes: Minutes, opts: FitOpts = {}): Work {
  const full = w.days.map(d => ({ ...d, slots: d.slots.map(s => ({ ...s, base: goalRange(s.name, s.base, goal) })) }));
  const n = minutes === 25 ? 3 : minutes === 40 || minutes === 45 ? 4 : Infinity;
  const kept = keepHamstrings(full.map(d => ({ ...d, slots: d.slots.slice(0, n) })), full);
  return fitWork({ ...w, days: assignHeavy(kept, goal) }, minutes, undefined, opts);
}
export const tailorTemplate = (tpl: PlanTemplate, goal: Goal, minutes: Minutes, opts: FitOpts = {}): PlanTemplate => toTemplate(tpl, tailorWork(toWork(tpl), goal, minutes, opts));

/** Add or remove sets until the day's estimate lands in [lo, hi]. `keep` exercises (focus areas) lose sets last. */
function fitDay(input: Slot[], lo: number, hi: number, keep: (name: string) => boolean, opts: FitOpts, needed: (s: Slot) => boolean): Slot[] {
  let ex = [...input];
  const maxEach = opts.newer ? RULES.newer.maxSetsPerExercise : RULES.maxSetsPerExercise;
  const maxTotal = opts.newer ? RULES.newer.maxSessionSets : Infinity;
  const total = () => ex.reduce((n, e) => n + e.sets, 0);
  const add = (i: number, by: number) => { ex = ex.map((e, k) => (k === i ? { ...e, sets: e.sets + by } : e)); };
  // Newer lifters: trim back to the caps first (later exercises lose sets first, never below 2).
  for (let guard = 0; guard < 60; guard++) {
    const i = ex.map((e, k) => k).reverse().find(k => ex[k].sets > maxEach || (total() > maxTotal && ex[k].sets > 2 && ex[k].sets === Math.max(...ex.map(e => e.sets))));
    if (i === undefined) break;
    add(i, -1);
  }
  // Too long: take a set off the exercise with the most sets (later ones first, focus last; never below 2), then drop the last exercise (keep 3).
  for (let guard = 0; guard < 40 && minutesOf(ex) > hi; guard++) {
    const order = ex.map((e, i) => i).filter(i => ex[i].sets > 2).sort((a, b) => Number(keep(ex[a].name)) - Number(keep(ex[b].name)) || ex[b].sets - ex[a].sets || b - a);
    if (order.length) add(order[0], -1);
    else if (ex.length > 3) { const i = ex.map(needed).lastIndexOf(false); ex = ex.filter((_, k) => k !== (i < 0 ? ex.length - 1 : i)); }
    else break;
  }
  // Too short: add a set to the main lifts first, one pass at a time.
  const fixed = (e: Slot) => isTimed(e.name, rangeOf(e)[1]);
  for (let guard = 0; opts.fill !== false && guard < 40 && minutesOf(ex) < lo; guard++) {
    if (total() >= maxTotal) break;
    const open = ex.filter(e => !fixed(e) && e.sets < maxEach);
    if (!open.length) break;
    const fewest = Math.min(...open.map(e => e.sets));
    add(ex.findIndex(e => !fixed(e) && e.sets === fewest && e.sets < maxEach), 1);
  }
  return ex;
}

/** Fit every workout to the picked time. The plan never loses its only hamstring exercise to the clock. */
export function fitWork(w: Work, minutes: Minutes, keep: (name: string) => boolean = () => false, opts: FitOpts = {}): Work {
  const [lo, hi] = RULES.sessionTargets[minutes] ?? [45, 60];
  const days = [...w.days], removed = [...w.removed];
  w.days.forEach((d, i) => {
    const slots = fitDay(d.slots, lo, hi, keep, opts, s => isLastOfKind(days, s));
    for (const s of d.slots) if (!slots.some(x => x.id === s.id)) removed.push({ id: s.id, day: d.name, name: s.name, stage: 'time' });
    days[i] = { ...d, slots };
  });
  return { days, removed };
}

/** Final pass after swaps and focus: every workout lands in the picked time. Focus exercises keep their extra sets if possible. */
export const fitToTime = (tpl: PlanTemplate, minutes: Minutes, keep?: (name: string) => boolean, opts: FitOpts = {}): PlanTemplate => toTemplate(tpl, fitWork(toWork(tpl), minutes, keep, opts));
