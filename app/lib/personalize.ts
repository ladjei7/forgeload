// Starter-plan personalization beyond equipment comfort: areas to go easy on, and focus areas.
// Plain lookup tables, pure functions (unit tested). Runs after applyComfort, before the plan is saved.
// Names are template names or names already used by comfort.ts; all resolve to reviewed library exercises.
import type { PlanTemplate } from './templates.ts';
import { MOVEMENTS, movement, rangeAfterSwap, roleOf, swapKind, type Level, type Range, type Role } from './movements.ts';
import { replaced, toTemplate, toWork, type Slot, type Work } from './slots.ts';

export type Area = 'shoulders' | 'lower_back' | 'knees' | 'wrists' | 'elbows' | 'hips' | 'ankles' | 'neck';
export type Focus = 'legs' | 'chest_back' | 'arms' | 'shoulders';

export const AREAS: { id: Area; title: string }[] = [
  { id: 'shoulders', title: 'Shoulders' }, { id: 'lower_back', title: 'Lower back' }, { id: 'knees', title: 'Knees' },
  { id: 'wrists', title: 'Wrists' }, { id: 'elbows', title: 'Elbows' }, { id: 'hips', title: 'Hips' },
  { id: 'ankles', title: 'Ankles and feet' }, { id: 'neck', title: 'Neck' },
];

/** Words people use for each area. Order matters only for display. */
const AREA_WORDS: [Area, RegExp][] = [
  ['shoulders', /shoulder|rotator|labrum|\bac joint|collar ?bone|clavicle|impingement|delt\b/],
  ['lower_back', /\bback\b|spine|spinal|\bdis[ck]|sciatica|lumbar|herniat|\bsi joint|sacroiliac/],
  ['knees', /knee|\bacl\b|\bmcl\b|\bpcl\b|menisc|patell/],
  ['wrists', /wrist|carpal/],
  ['elbows', /elbow|tendinitis in my arm|\bulnar/],
  ['hips', /\bhips?\b|groin|hip flexor/],
  ['ankles', /ankle|achilles|\bfoot\b|\bfeet\b|plantar|\bheel/],
  ['neck', /\bneck\b|cervical/],
];

/** "No knee pain", "never had back trouble", "knees are fine": the area is named to say there is nothing wrong with it. */
const NEGATED = /\b(no|never|without|don'?t have|do not have|haven'?t|zero|free of)\b/, FINE = /\b(is|are|feels?|now)\s+(totally |completely |all |just |now )?(fine|ok|okay|good|healed|better now|pain[- ]free)\b/;

/**
 * Body areas mentioned in the person's own words ("bad left knee", "rotator cuff surgery"). Only a suggestion: the
 * question shows what was read, and the person confirms or changes it before anything in the plan does (SCI-03).
 * `areas` are the ones that seem to be a problem; `mentioned` also has areas named only to rule them out ("no knee pain").
 * "None" and similar mean nothing. Anything unrecognised is kept as text but changes no exercises.
 */
export function readAreas(text: string): { areas: Area[]; mentioned: Area[] } {
  const t = text.toLowerCase().replace(/[\u2019]/g, "'");
  if (/^\s*(no|none|nothing|nope|n\/?a|not really|no injuries?)\s*[.!]?\s*$/.test(t)) return { areas: [], mentioned: [] };
  const yes = new Set<Area>(), all = new Set<Area>();
  // Read phrase by phrase, so "no knee pain, shoulder pain" rules out only the knee. "No knee or back pain" rules out both.
  for (const part of t.split(/[,;.!?\n]+|\bbut\b|\bhowever\b|\bthough\b|\bexcept\b|\bjust\b(?= (?:a|my|some|the)\b)/)) {
    const p = ` ${part} `, no = p.search(NEGATED), fine = FINE.test(p); // "no" only counts before the area: "my knee has no cartilage" is a problem
    for (const [a, re] of AREA_WORDS) { const at = p.search(re); if (at >= 0) { all.add(a); if (!fine && (no < 0 || no > at)) yes.add(a); } }
  }
  const order = (s: Set<Area>) => AREA_WORDS.map(([a]) => a).filter(a => s.has(a));
  return { areas: order(yes), mentioned: order(all) };
}
export const detectAreas = (text: string): Area[] => readAreas(text).areas;
export const FOCUSES: { id: Focus; title: string; sub: string }[] = [
  { id: 'legs', title: 'Legs and glutes', sub: 'Squats, presses, hinges, curls' },
  { id: 'chest_back', title: 'Chest and back', sub: 'Presses, rows, pulldowns' },
  { id: 'arms', title: 'Arms', sub: 'Biceps and triceps' },
  { id: 'shoulders', title: 'Shoulders', sub: 'Raises and presses' },
];

/** Which areas an exercise loads the most (conservative; only the clear cases). */
const LOADS: Record<string, Area[]> = {
  'Barbell Bench Press': ['shoulders', 'wrists'], 'Incline Barbell Bench Press': ['shoulders', 'wrists'],
  'Overhead Press': ['shoulders', 'lower_back'], 'Dumbbell Shoulder Press': ['shoulders'], 'Machine Shoulder Press': ['shoulders'],
  'Dumbbell Fly': ['shoulders'], 'Pull Up': ['shoulders', 'elbows'],
  'Barbell Row': ['lower_back'], 'Romanian Deadlift': ['lower_back'], 'Dumbbell Romanian Deadlift': ['lower_back'], 'Machine Back Extension': ['lower_back'],
  'Barbell Back Squat': ['knees', 'lower_back'], 'Dumbbell Goblet Squat': ['knees'], 'Hack Squat': ['knees'], 'Leg Extension': ['knees'],
  'Barbell Curl': ['wrists', 'elbows'], 'Skull Crusher': ['elbows', 'wrists'],
};
// Hips, ankles and neck: the clear cases only.
for (const [n, a] of [
  ['Barbell Back Squat', ['hips', 'ankles', 'neck']], ['Dumbbell Goblet Squat', ['hips', 'ankles']], ['Hack Squat', ['hips']],
  ['Romanian Deadlift', ['hips']], ['Dumbbell Romanian Deadlift', ['hips']], ['Dumbbell Lunge', ['knees', 'hips', 'ankles']],
  ['Standing Calf Raise', ['ankles']], ['Overhead Press', ['neck']],
] as [string, Area[]][]) LOADS[n] = [...new Set([...(LOADS[n] ?? []), ...a])];

/**
 * Reviewed gentler options, in order of preference. Every other starter exercise for the same movement is considered after
 * these. Nothing here stands in for a hip hinge except a leg curl, which keeps the hamstring work but not the hinge: a leg
 * extension or calf raise was never a replacement for a deadlift (SCI-05).
 */
const GENTLER: Record<string, string[]> = {
  'Barbell Bench Press': ['Machine Chest Press', 'Cable Chest Press', 'Dumbbell Bench Press'],
  'Incline Barbell Bench Press': ['Cable Chest Press', 'Machine Chest Press', 'Incline Dumbbell Press'],
  'Overhead Press': ['Machine Shoulder Press', 'Cable Lateral Raise', 'Lateral Raise'],
  'Dumbbell Shoulder Press': ['Cable Lateral Raise', 'Lateral Raise'],
  'Machine Shoulder Press': ['Cable Lateral Raise', 'Lateral Raise'],
  'Dumbbell Fly': ['Cable Chest Press', 'Machine Chest Press'],
  'Pull Up': ['Lat Pulldown', 'Close Grip Lat Pulldown'],
  'Barbell Row': ['Chest-Supported Machine Row', 'Seated Cable Row'],
  'Romanian Deadlift': ['Leg Curl'], 'Dumbbell Romanian Deadlift': ['Leg Curl'], 'Machine Back Extension': ['Leg Curl'],
  'Barbell Back Squat': ['Leg Press', 'Hack Squat', 'Leg Curl'], 'Dumbbell Goblet Squat': ['Leg Press', 'Hack Squat', 'Leg Curl'], 'Hack Squat': ['Leg Press', 'Leg Curl'],
  'Leg Extension': ['Leg Curl'], 'Dumbbell Lunge': ['Leg Press', 'Leg Extension', 'Leg Curl'],
  'Barbell Curl': ['Hammer Curl', 'Cable Hammer Curl'], 'Skull Crusher': ['Tricep Pushdown', 'Cable Tricep Pushdown'],
};

/**
 * Exercises that stay in the plan and still use an area, though less: named, so the plan never reads as cleared for it.
 */
const ALSO_USES: Record<Area, Role[]> = {
  shoulders: ['press_h', 'press_v', 'fly', 'raise', 'rear_delt', 'row', 'pull_v'], lower_back: ['knee', 'lunge', 'hinge', 'back_ext', 'row'],
  knees: ['knee', 'lunge', 'leg_ext', 'leg_curl'], wrists: ['press_h', 'press_v', 'row', 'curl', 'triceps'], elbows: ['press_h', 'press_v', 'row', 'pull_v', 'curl', 'triceps'],
  hips: ['knee', 'lunge', 'hinge', 'back_ext', 'leg_curl'], ankles: ['knee', 'lunge', 'calf'], neck: ['press_v', 'raise', 'rear_delt', 'trunk'],
};

const FOCUS_ROLES: Record<Focus, Role[]> = {
  legs: ['knee', 'lunge', 'leg_ext', 'hinge', 'leg_curl', 'calf'], chest_back: ['press_h', 'fly', 'row', 'pull_v'], arms: ['curl', 'triceps'], shoulders: ['press_v', 'raise', 'rear_delt'],
};

const loads = (name: string, areas: Area[]) => (LOADS[name] ?? []).some(a => areas.includes(a));

/** Options for a flagged exercise, best first: the same movement, then the same muscle, then the other reviewed ones. */
function optionsFor(name: string, areas: Area[]): string[] {
  const role = roleOf(name);
  const same = Object.keys(MOVEMENTS).filter(n => n !== name && n !== 'Assisted Pull-Up' && role !== null && MOVEMENTS[n].role === role);
  const rank = { same: 0, muscle: 1, different: 2 } as const;
  return [...new Set([...(GENTLER[name] ?? []), ...same])].filter(n => !loads(n, areas))
    .map((n, i) => ({ n, i, r: rank[swapKind(name, n)] })).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.n);
}

/**
 * Swap exercises that load a chosen area most for gentler options, slot by slot. Only options within the person's equipment
 * answer are used (an option outside it is offered in words, never put in). The new exercise gets its own reps when the old
 * ones don't suit it. With no option, the exercise is left out if the workout can spare it, and the plan says so.
 */
export function areaWork(w: Work, areas: Area[], level: Level = 3, tune: (name: string, r: Range) => Range = (_, r) => r): Work {
  if (!areas.length) return w;
  const removed = [...w.removed];
  const days = w.days.map(d => {
    const taken = new Set(d.slots.filter(s => !loads(s.name, areas)).map(s => s.name));
    const slots: Slot[] = []; let dropped = 0;
    for (const s of d.slots) {
      if (!loads(s.name, areas)) { slots.push(s); continue; }
      const open = optionsFor(s.name, areas).filter(n => !taken.has(n));
      const pick = open.find(n => (movement(n)?.level ?? 1) <= level);
      if (pick) { taken.add(pick); slots.push(replaced(s, 'area', pick, tune(pick, rangeAfterSwap(s.name, s.base, pick)))); }
      else if (d.slots.length - dropped > 3) { dropped++; removed.push({ id: s.id, day: d.name, name: s.name, stage: 'area', ...(open[0] ? { alternative: open[0] } : {}) }); }
      else slots.push({ ...s, flagged: true, heavy: false });
    }
    return { ...d, slots };
  });
  return { days, removed };
}

/** Named exceptions: supported, so not worth a warning. */
const SUPPORTED: Record<string, Area[]> = { 'Chest-Supported Machine Row': ['lower_back'] };
const listOf = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const uniq = (xs: string[]) => [...new Set(xs)];
export const areaNames = (areas: Area[]) => AREAS.filter(a => areas.includes(a.id)).map(a => a.title.toLowerCase());

/**
 * What the areas to go easy on did to the finished plan: changed, left out, kept, and what still uses the area. Counted
 * from the plan itself, so it can't say "nothing changed" when exercises were left out (SCI-03).
 */
export function areaNotes(w: Work, areas: Area[]): string[] {
  if (!areas.length) return [];
  const names = areaNames(areas), them = names.length === 1 && /back|neck/.test(names[0]) ? 'it' : 'them';
  const slots = w.days.flatMap(d => d.slots.map(s => ({ d: d.name, s })));
  const swaps = slots.flatMap(({ d, s }) => s.steps.filter(x => x.stage === 'area').map(x => ({ d, ...x })));
  const group = (rows: { d: string; text: string }[]) => uniq(rows.map(r => r.text)).map(t => `${t} (${listOf(uniq(rows.filter(r => r.text === t).map(r => r.d)))})`);
  const gone = w.removed.filter(r => r.stage === 'area'), kept = slots.filter(x => x.s.flagged);
  const out: string[] = [];
  if (swaps.length) out.push(`Because you mentioned your ${listOf(names)}, these changed: ${group(swaps.map(x => ({ d: x.d, text: `${x.from} is now ${x.to}${x.kind === 'same' ? '' : ', a different movement'}` }))).join('; ')}.`);
  if (gone.length) {
    out.push(`${swaps.length ? 'Left out' : `Because you mentioned your ${listOf(names)}, these were left out`}, with no gentler version that fits this plan: ${group(gone.map(r => ({ d: r.day, text: r.name }))).join('; ')}.`);
    const alt = uniq(gone.filter(r => r.alternative).map(r => `${r.alternative} in place of ${r.name}`));
    if (alt.length) out.push(`Outside your equipment choice, you could add ${listOf(alt)} on the Plan tab.`);
    const lost = uniq(gone.map(r => roleOf(r.name)).filter((r): r is Role => !!r && r === 'hinge' && !slots.some(x => roleOf(x.s.name) === r)));
    if (lost.length) out.push('That leaves no hip hinge (like a deadlift) in this plan.');
  }
  if (kept.length) out.push(`Kept, because the workout would be too short without ${kept.length === 1 ? 'it' : 'them'}: ${group(kept.map(x => ({ d: x.d, text: x.s.name }))).join('; ')}. Go light, or swap ${kept.length === 1 ? 'it' : 'them'}.`);
  if (!swaps.length && !gone.length && !kept.length) out.push(`You mentioned your ${listOf(names)}. None of the exercises in this plan are on our short list of ones that load ${them} most, so nothing changed.`);
  const uses = (n: string) => areas.some(a => ALSO_USES[a].includes(roleOf(n)!) && !SUPPORTED[n]?.includes(a));
  const still = uniq(slots.filter(x => !x.s.flagged && uses(x.s.name)).map(x => x.s.name));
  if (still.length) out.push(`Still in the plan, and still using your ${listOf(names)}: ${listOf(still.length > 5 ? [...still.slice(0, 4), `${still.length - 4} more`] : still)}. Start light and see how they feel.`);
  out.push("This is not a safety check. If something hurts (not just effort), stop and swap it, and see a doctor or physical therapist if pain continues. Rest comes first. Forgeload doesn't diagnose or treat injuries.");
  return out;
}

export type Personalized = { tpl: PlanTemplate; notes: string[] };
export function applyAreas(tpl: PlanTemplate, areas: Area[], level: Level = 3): Personalized {
  if (!areas.length) return { tpl, notes: [] };
  const w = areaWork(toWork(tpl), areas, level);
  return { tpl: toTemplate(tpl, w), notes: areaNotes(w, areas) };
}

/** True when an exercise trains one of the chosen focus areas directly. */
export function inFocus(name: string, focus: Focus[]): boolean {
  const role = roleOf(name);
  return role !== null && focus.slice(0, 2).some(f => FOCUS_ROLES[f].includes(role));
}

/** One extra set for exercises in the focus areas, at most 2 extra sets per workout and 5 sets per exercise. */
export function focusWork(w: Work, focus: Focus[]): Work {
  if (!focus.length) return w;
  return { ...w, days: w.days.map(d => {
    let extra = 0;
    return { ...d, slots: d.slots.map(s => (extra < 2 && inFocus(s.name, focus) && s.sets < 5 ? (extra++, { ...s, sets: s.sets + 1 }) : s)) };
  }) };
}
export const applyFocus = (tpl: PlanTemplate, focus: Focus[]): Personalized => ({ tpl: toTemplate(tpl, focusWork(toWork(tpl), focus)), notes: [] });
export const focusName = (f: Focus) => FOCUSES.find(x => x.id === f)!.title.toLowerCase();
