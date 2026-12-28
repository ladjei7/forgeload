// The one composition behind every starter plan: onboarding, "change training days" and the tests all call this, so
// what the tests check is what people get (SCI-12). Pure: no database, no UI.
//
// Order: experience (which version of each workout), equipment (which version of each lift), the person's own choices,
// goal and time (what fits), areas to go easy on, heavy lifts, focus, and one last fit to the picked time. Everything the
// screen SAYS about the plan is worked out from the finished plan at the end, never from a step a later one can undo.
import { TEMPLATES, forExperience, type PlanTemplate } from './templates.ts';
import { recommendPlan, visitsFor, tailorWork, fitWork, assignHeavy, canGoHeavy, goalRange, templateMinutes, type Experience, type Goal, type Minutes, type Rec } from './recommend.ts';
import { comfortLevel, comfortNotes, comfortWork, type Comfort } from './comfort.ts';
import { areaNotes, areaWork, focusName, focusWork, inFocus, type Area, type Focus } from './personalize.ts';
import { isPosterior, movement, roleOf, type Role } from './movements.ts';
import { RULES } from './rules.ts';
import { replaced, slotLabel, toTemplate, toWork, type Removed, type Slot, type SlotDay, type Work } from './slots.ts';

export type StarterAnswers = {
  days: number; experience: Experience; goal: Goal; minutes: Minutes; comfort: Comfort; focus: Focus[]; areas: Area[];
  /** Another offered plan the person picked instead of the recommendation. */
  templateId?: string | null;
  /** Visits a week, when the person chose something other than the suggestion. */
  visits?: number | null;
  /** Strength only: the lift to put first and train heavy wherever it appears. Follows the assisted pull-up choice, either way. */
  priority?: string | null;
  /** Focus areas to make room for by trading a slot, when the plan has no exercise just for them. */
  trade?: Focus[];
  /** Start with the assisted pull-up machine instead of unassisted pull-ups. */
  assistedPullUps?: boolean;
  /** Evaluation only (SCI-07), never set by the app: false = the template's own sets, not topped up to the picked time. */
  fill?: boolean;
};

/** What one focus choice changed, against the same plan without any focus. */
export type FocusResult = { focus: Focus; sets: number; balanced: number; gain: number; why: 'added' | 'none' | 'cap' | 'time' };
export type StarterPlan = {
  rec: Rec; tpl: PlanTemplate; days: SlotDay[]; removed: Removed[];
  /** Visits a week this plan is meant for, and the total sets a week at that pace. */
  visits: number; setsPerWeek: (visits: number) => number;
  /** What each exercise stands in for, by workout and position; null when it's the plan's own. */
  labels: (string | null)[][];
  comfortNotes: string[]; areaNotes: string[]; focus: FocusResult[]; focusNotes: string[]; rotationNote: string | null; timeNote: string | null;
  /** Lifts that can be put first and heavy in EVERY workout that has them. */
  priorityOptions: string[];
  /** The priority lift this plan really follows: the one asked for, its assisted version, or null when it can't be followed. */
  priority: string | null;
  /** Said whenever `priority` isn't exactly what was asked for. */
  priorityNote: string | null;
  /** Why a big lift in the plan isn't among the options. */
  priorityHeld: string | null;
  /** The trades in this plan as they came out, and the priority lift each one had to leave alone. */
  trades: ActiveTrade[];
  hasPullUps: boolean;
};
export type ActiveTrade = { focus: Focus; swaps: string[]; kept: string | null };

const isNewer = (e: Experience) => e === 'new' || e === 'brand_new';
const setsIn = (days: SlotDay[], ok: (name: string) => boolean = () => true) => days.reduce((n, d) => n + d.slots.reduce((k, s) => k + (ok(s.name) ? s.sets : 0), 0), 0);

/** Assisted and unassisted pull-ups are one lift for the person: choosing the machine must not cost them their priority. */
const asPlanned = (name: string, assisted?: boolean) => (assisted ? (name === 'Pull Up' ? 'Assisted Pull-Up' : name) : name === 'Assisted Pull-Up' ? 'Pull Up' : name);

function assistPullUps(w: Work): Work {
  return { ...w, days: w.days.map(d => ({ ...d, slots: d.slots.map(s => (s.name === 'Pull Up' ? replaced(s, 'choice', 'Assisted Pull-Up', s.base) : s)) })) };
}

const EXTRA: Record<Focus, readonly (readonly [machines: string, others: string])[]> = {
  arms: [['Cable Curl', 'Dumbbell Curl'], ['Tricep Pushdown', 'Tricep Pushdown']], shoulders: [['Cable Lateral Raise', 'Lateral Raise']], legs: [['Leg Curl', 'Leg Curl']], chest_back: [['Cable Fly', 'Dumbbell Fly']],
};
const KINDS: Role[][] = [['press_h', 'press_v'], ['row', 'pull_v'], ['knee', 'lunge'], ['hinge', 'leg_curl']];
/**
 * The person's choice: one exercise for a focus the plan has nothing for, from the last workout back. It takes the place of
 * the last exercise there whose kind of work the plan still has elsewhere, and never of the priority lift (`safe`, slot ids).
 * Short sessions make one trade, longer ones two.
 */
function tradeSlots(w: Work, trade: Focus[], minutes: Minutes, machines: boolean, safe: Set<string>): Work {
  const days = [...w.days];
  for (const f of trade) {
    if (days.some(d => d.slots.some(s => inFocus(s.name, [f])))) continue;
    EXTRA[f].slice(0, minutes === 25 ? 1 : 2).forEach((pair, n) => {
      const i = days.length - 1 - n, d = days[i], to = pair[machines ? 0 : 1];
      if (!d || d.slots.some(s => s.name === to)) return;
      const spare = (s: Slot) => !safe.has(s.id) && !s.steps.some(x => x.stage === 'coverage' || x.stage === 'choice')
        && KINDS.every(k => !k.includes(roleOf(s.name)!) || days.some(x => x.slots.some(y => y.id !== s.id && k.includes(roleOf(y.name)!))));
      const at = d.slots.map(spare).lastIndexOf(true);
      if (at >= 0) days[i] = { ...d, slots: d.slots.map((s, j) => (j === at ? replaced(s, 'choice', to, movement(to)!.range) : s)) };
    });
  }
  return { ...w, days };
}

function compose(a: StarterAnswers, base: PlanTemplate, focus: Focus[]): { work: Work; kept: number } {
  const newer = isNewer(a.experience), level = comfortLevel(a.comfort);
  const eased = comfortWork(toWork(base), level);
  const own = a.assistedPullUps ? assistPullUps(eased.work) : eased.work;
  const tailored = tailorWork(own, a.goal, a.minutes, { newer, fill: a.fill });
  // Which slots hold the priority lift is read from the same plan without the trade: an area to go easy on can put it there later.
  const safe = new Set(a.trade?.length && a.priority ? compose({ ...a, trade: [] }, base, focus).work.days.flatMap(d => d.slots.filter(s => s.name === a.priority).map(s => s.id)) : []);
  const room = a.trade?.length ? tradeSlots(tailored, a.trade, a.minutes, level === 1, safe) : tailored;
  const gentle = areaWork(room, a.areas, level, (n, r) => goalRange(n, r, a.goal));
  const heavy = a.areas.length || a.priority ? { ...gentle, days: assignHeavy(gentle.days, a.goal, a.priority) } : gentle;
  return { work: fitWork(focusWork(heavy, focus), a.minutes, n => inFocus(n, focus), { newer, fill: a.fill }), kept: eased.kept };
}

const heavyOptions = (days: SlotDay[]) => {
  const slots = days.flatMap(d => d.slots), names = [...new Set(slots.filter(s => movement(s.name)?.heavy && !s.flagged).map(s => s.name))];
  const ok = (n: string) => slots.every(s => s.name !== n || canGoHeavy(s));
  return { can: names.filter(ok), held: names.filter(n => !ok(n)) };
};

export function buildStarterPlan(input: StarterAnswers): StarterPlan {
  const wanted = input.goal === 'strength' && input.priority ? asPlanned(input.priority, input.assistedPullUps) : null;
  const p = build({ ...input, priority: wanted });
  if (!input.priority || input.goal !== 'strength') return p;
  if (wanted && p.priorityOptions.includes(wanted)) {
    return wanted === input.priority ? p : { ...p, priorityNote: `${wanted} takes over from ${input.priority} as your priority lift: first, and heavy, in every workout that has it.` };
  }
  // Asked for a lift this plan can't put first and heavy: build it without one and say so, never half-keep the promise.
  const plain = build({ ...input, priority: null }), there = plain.days.some(d => d.slots.some(s => s.name === wanted));
  return { ...plain, priorityNote: `${wanted} can't be your priority lift here: ${there ? 'it stays at moderate reps in this plan' : "it isn't in this plan"}. No lift has priority now. You can pick another.` };
}

function build(a: StarterAnswers): StarterPlan {
  const rec = recommendPlan(a.days, a.experience);
  const found = TEMPLATES.find(t => t.id === (a.templateId || rec.primary)) ?? TEMPLATES.find(t => t.id === rec.primary)!;
  const base = forExperience(found, a.experience), newer = isNewer(a.experience), focus = a.focus.slice(0, 2);
  const { work, kept } = compose(a, base, focus);
  // Focus promises are checked against the same plan without a focus, after every trim (SCI-06).
  const plain = focus.length ? compose({ ...a, trade: [] }, base, []).work : work;
  const results = focus.map((f): FocusResult => {
    const ok = (n: string) => inFocus(n, [f]), sets = setsIn(work.days, ok), balanced = setsIn(plain.days, ok), gain = sets - balanced;
    const capped = newer && work.days.filter(d => d.slots.some(s => ok(s.name))).every(d => setsIn([d]) >= 20 || d.slots.filter(s => ok(s.name)).every(s => s.sets >= 4));
    return { focus: f, sets, balanced, gain, why: gain > 0 ? 'added' : balanced === 0 ? 'none' : capped ? 'cap' : 'time' };
  });
  const visits = a.visits ?? visitsFor(rec, a.days, found.id), tpl = toTemplate(base, work);
  const options = a.goal === 'strength' ? heavyOptions(work.days) : { can: [], held: [] };
  return {
    rec, tpl, days: work.days, removed: work.removed, visits,
    setsPerWeek: v => Math.round(setsIn(work.days) / work.days.length * v),
    labels: work.days.map(d => d.slots.map(slotLabel)),
    comfortNotes: comfortNotes(a.comfort, kept), areaNotes: areaNotes(work, a.areas),
    focus: results, focusNotes: focusNotes(results, work.days.length, a.minutes), rotationNote: rotationNote(work.days, visits), timeNote: timeNote(tpl, a.minutes),
    priorityOptions: options.can, priority: a.priority ?? null, priorityNote: null,
    priorityHeld: options.held.length ? `${options.held.join(' and ')} ${options.held.length === 1 ? "isn't" : "aren't"} listed: ${options.held.length === 1 ? "it's" : "they're"} in this short plan so your hamstrings get trained, and ${options.held.length === 1 ? 'stays' : 'stay'} at moderate reps.` : null,
    trades: activeTrades(a, base, focus, work),
    hasPullUps: base.days.some(d => d.exercises.some(e => e[0] === 'Pull Up')) && comfortLevel(a.comfort) === 3 && work.days.some(d => d.slots.some(s => s.name === 'Pull Up' || s.name === 'Assisted Pull-Up')),
  };
}

/** Workouts that come out clearly shorter than the time picked. Better said than filled with sets nobody asked for. */
function timeNote(tpl: PlanTemplate, minutes: Minutes): string | null {
  const [lo] = RULES.sessionTargets[minutes] ?? [45, 60];
  const short = tpl.days.map(d => ({ name: d.name, m: templateMinutes(d.exercises) })).filter(x => x.m < lo - 5);
  return short.length ? `Shorter than you asked for: ${short.map(x => `${x.name}, about ${x.m} minutes`).join('; ')}. That's fine. Add an exercise on the Plan tab if you want more.` : null;
}

const nSets = (n: number) => `${n} ${n === 1 ? 'set' : 'sets'}`;
function focusNotes(rs: FocusResult[], workouts: number, minutes: Minutes): string[] {
  return rs.map(r => {
    const name = focusName(r.focus), Name = name[0].toUpperCase() + name.slice(1);
    if (r.why === 'added') return `${Name}: ${r.gain} more ${r.gain === 1 ? 'set' : 'sets'} across the ${workouts} workouts than the balanced plan (${r.sets} instead of ${r.balanced}).`;
    if (r.why === 'none') return `${Name}: no extra sets. ${minutes === 25 ? `With 3 exercises a workout, there's no room for an exercise just for ${name}` : `These workouts don't have an exercise just for ${name}`}${name === 'arms' ? '; rows, pulldowns and presses still work them' : name === 'shoulders' ? '; presses still work them' : ''}.`;
    if (r.why === 'cap') return `${Name}: no extra sets. You already do ${nSets(r.sets)}, and while you're new we cap each workout at 20 sets and each exercise at 4.`;
    return `${Name}: no extra sets. You already do ${nSets(r.sets)}, and more wouldn't fit your time.`;
  });
}

/** When there are fewer visits than workouts, what comes up how often. Null when every workout happens every week. */
export function rotationNote(days: SlotDay[], visits: number): string | null {
  const n = days.length;
  if (visits >= n) return null;
  const every = n / visits, often = (inWorkouts: number) => { const w = Math.round(n / inWorkouts / visits * 10) / 10; return w <= 1 ? 'at least once a week' : `about once every ${w === 2 ? '2 weeks' : `${Number.isInteger(w) ? w : w.toFixed(1)} weeks`}`; };
  const back = days.filter(d => d.slots.some(s => isPosterior(s.name)));
  const names = [...new Set(back.flatMap(d => d.slots.filter(s => isPosterior(s.name)).map(s => s.name)))];
  return `You have ${n} workouts and ${visits} ${visits === 1 ? 'visit' : 'visits'} a week, so you go through them in order (${days.map(d => d.name).join(', then ')}) and each one comes round every ${Number.isInteger(every) ? every : every.toFixed(1)} weeks. `
    + (names.length ? `Hamstring work (${names.join(', ')}) is in ${back.length} of the ${n}, ${often(back.length)}.` : '');
}

/** Only what `tradeSlots` did: assisted pull-ups are the person's choice too, and are back work, but not a trade. */
const tradesIn = (days: SlotDay[], f: Focus) => days.flatMap(d => d.slots.flatMap(s => { const x = s.steps.find(y => y.stage === 'choice' && EXTRA[f].some(e => e.includes(y.to))); return x ? [{ id: s.id, from: x.from, text: `${x.from} for ${s.name} in ${d.name}` }] : []; }));

/** The trades made, and whether the priority lift changed one: compared with the same trade when no lift has priority. */
function activeTrades(a: StarterAnswers, base: PlanTemplate, focus: Focus[], work: Work): ActiveTrade[] {
  if (!a.trade?.length) return [];
  const free = a.priority ? compose({ ...a, priority: null }, base, focus).work.days : work.days;
  return a.trade.map(f => {
    const now = tradesIn(work.days, f), ids = new Set(now.map(x => x.id));
    return { focus: f, swaps: now.map(x => x.text), kept: a.priority && tradesIn(free, f).some(x => !ids.has(x.id)) ? a.priority : null };
  });
}

export type TradeOffer = {
  swaps: string[]; gain: number;
  /** The priority lift this trade leaves alone, when it would otherwise have been traded, and the trade that would replace it. */
  conflict: { priority: string; instead: string[] } | null;
};
/** What trading a slot for this focus would change, in words, checked by building that plan. Never the priority lift. Null if it can't help. */
export function tradeForFocus(a: StarterAnswers, f: Focus): TradeOffer | null {
  const trade = [...new Set([...(a.trade ?? []), f])], made = (x: StarterAnswers) => { const p = buildStarterPlan({ ...x, trade }); return { gain: p.focus.find(y => y.focus === f)?.gain ?? 0, t: p.trades.find(y => y.focus === f)! }; };
  const { gain, t } = made(a);
  if (gain <= 0 || !t.swaps.length) return null;
  return { swaps: t.swaps, gain, conflict: t.kept ? { priority: t.kept, instead: made({ ...a, priority: null }).t.swaps } : null };
}

/** The shortest session length that would give this focus extra sets, checked by building that plan. Null if none does. */
export function timeForFocus(a: StarterAnswers, f: Focus): { minutes: Minutes; gain: number } | null {
  for (const m of [25, 40, 55, 75] as Minutes[]) {
    if (m <= a.minutes) continue;
    // Against what they'd have now: a longer session adds sets by itself, and that is part of the trade.
    const now = setsIn(buildStarterPlan(a).days, n => inFocus(n, [f])), then = buildStarterPlan({ ...a, minutes: m });
    if (then.focus.find(r => r.focus === f)!.gain > 0) return { minutes: m, gain: setsIn(then.days, n => inFocus(n, [f])) - now };
  }
  return null;
}
