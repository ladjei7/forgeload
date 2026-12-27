// What each starter exercise is FOR (SCI-01, 04, 05, 09, 11). One local table, no database: the movement it trains, how
// it is measured, the reps it is normally done for, the equipment tier, and whether heavy 4-6 rep work suits it.
// Every step that builds or changes a plan reads this, so a replacement can't inherit seconds as reps, or heavy sets
// meant for another lift. Programming judgments, not injury or safety advice.

export type Role = 'knee' | 'lunge' | 'leg_ext' | 'hinge' | 'back_ext' | 'leg_curl' | 'calf' | 'press_h' | 'fly' | 'press_v' | 'raise' | 'rear_delt' | 'row' | 'pull_v' | 'curl' | 'triceps' | 'trunk';
export type Muscle = 'quads' | 'hamstrings' | 'calves' | 'chest' | 'back' | 'shoulders' | 'biceps' | 'triceps' | 'abs';
export type Measure = 'reps' | 'seconds';
export type Range = readonly [min: number, max: number];
export type Level = 1 | 2 | 3; // 1 machines and cables, 2 dumbbells and bodyweight, 3 barbells and hanging bodyweight
export type Movement = {
  role: Role; muscle: Muscle; level: Level; measure: Measure;
  /** Its own usual prescription, used when a replacement can't sensibly keep the one it replaces. */
  range: Range;
  /** Ranges that make sense for it. A replacement keeps the old range only when it fits in here. */
  band: Range;
  /** Can take the heavy strength sets (4-6 reps): big multi-joint lifts only. */
  heavy: boolean;
};

const mv = (role: Role, muscle: Muscle, level: Level, range: Range, band: Range, heavy = false, measure: Measure = 'reps'): Movement => ({ role, muscle, level, measure, range, band, heavy });
const BIG: Range = [3, 15], SMALL: Range = [8, 20], RAISE: Range = [10, 20];

export const MOVEMENTS: Record<string, Movement> = {
  'Barbell Back Squat': mv('knee', 'quads', 3, [6, 10], BIG, true), 'Dumbbell Goblet Squat': mv('knee', 'quads', 2, [6, 10], BIG, true),
  'Hack Squat': mv('knee', 'quads', 1, [6, 10], BIG, true), 'Leg Press': mv('knee', 'quads', 1, [8, 12], BIG, true),
  'Dumbbell Lunge': mv('lunge', 'quads', 2, [8, 12], [6, 15]), 'Leg Extension': mv('leg_ext', 'quads', 1, [10, 15], SMALL),
  'Romanian Deadlift': mv('hinge', 'hamstrings', 3, [6, 10], BIG, true), 'Dumbbell Romanian Deadlift': mv('hinge', 'hamstrings', 2, [6, 10], BIG, true),
  // A machine back extension is not a loaded hip hinge: equipment differs from gym to gym, so it never takes heavy sets
  // and never counts as the plan's hamstring work.
  'Machine Back Extension': mv('back_ext', 'back', 1, [10, 15], [6, 20]),
  'Leg Curl': mv('leg_curl', 'hamstrings', 1, [10, 15], SMALL), 'Standing Calf Raise': mv('calf', 'calves', 1, [10, 15], SMALL),
  'Barbell Bench Press': mv('press_h', 'chest', 3, [6, 10], BIG, true), 'Incline Barbell Bench Press': mv('press_h', 'chest', 3, [6, 10], BIG, true),
  'Dumbbell Bench Press': mv('press_h', 'chest', 2, [6, 10], BIG, true), 'Incline Dumbbell Press': mv('press_h', 'chest', 2, [8, 12], BIG, true),
  'Machine Chest Press': mv('press_h', 'chest', 1, [6, 10], BIG, true), 'Cable Chest Press': mv('press_h', 'chest', 1, [8, 12], BIG, true),
  'Dumbbell Fly': mv('fly', 'chest', 2, [10, 15], SMALL), 'Cable Fly': mv('fly', 'chest', 1, [10, 15], SMALL),
  'Overhead Press': mv('press_v', 'shoulders', 3, [6, 10], BIG, true), 'Dumbbell Shoulder Press': mv('press_v', 'shoulders', 2, [8, 12], BIG, true),
  'Machine Shoulder Press': mv('press_v', 'shoulders', 1, [8, 12], BIG, true),
  'Lateral Raise': mv('raise', 'shoulders', 2, [12, 20], RAISE), 'Cable Lateral Raise': mv('raise', 'shoulders', 1, [12, 20], RAISE),
  'Face Pull': mv('rear_delt', 'shoulders', 1, [12, 20], RAISE),
  'Barbell Row': mv('row', 'back', 3, [6, 10], BIG, true), 'Single-Arm Dumbbell Row': mv('row', 'back', 2, [6, 10], BIG, true),
  'Chest-Supported Machine Row': mv('row', 'back', 1, [6, 10], BIG, true), 'Seated Cable Row': mv('row', 'back', 1, [8, 12], BIG, true),
  'Pull Up': mv('pull_v', 'back', 3, [6, 10], BIG, true), 'Assisted Pull-Up': mv('pull_v', 'back', 1, [6, 10], BIG, true),
  'Lat Pulldown': mv('pull_v', 'back', 1, [8, 12], BIG, true), 'Close Grip Lat Pulldown': mv('pull_v', 'back', 1, [8, 12], BIG, true),
  'Barbell Curl': mv('curl', 'biceps', 3, [8, 12], SMALL), 'Dumbbell Curl': mv('curl', 'biceps', 2, [10, 15], SMALL), 'Hammer Curl': mv('curl', 'biceps', 2, [10, 15], SMALL),
  'Cable Curl': mv('curl', 'biceps', 1, [10, 15], SMALL), 'Cable Hammer Curl': mv('curl', 'biceps', 1, [10, 15], SMALL),
  'Skull Crusher': mv('triceps', 'triceps', 3, [10, 15], SMALL), 'Tricep Pushdown': mv('triceps', 'triceps', 1, [10, 15], SMALL), 'Cable Tricep Pushdown': mv('triceps', 'triceps', 1, [10, 15], SMALL),
  Plank: mv('trunk', 'abs', 2, [30, 60], [10, 120], false, 'seconds'), 'Cable Crunch': mv('trunk', 'abs', 1, [10, 15], SMALL),
};

/**
 * Library names that ARE the starter exercise when the library has no exact match, best first. Without these, "Lateral
 * Raise" was saved as the shortest name containing both words: Cable Lateral Raise.
 */
export const ALIASES: Record<string, readonly string[]> = {
  'Lateral Raise': ['Dumbbell Lateral Raise'], 'Leg Curl': ['Lying Leg Curl', 'Seated Leg Curl'], 'Pull Up': ['Pull-Up', 'Pullup'],
};

export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const BY_NAME = new Map<string, Movement>([
  ...Object.entries(ALIASES).flatMap(([n, as]) => as.map(a => [normName(a), MOVEMENTS[n]] as [string, Movement])),
  ...Object.entries(MOVEMENTS).map(([n, m]) => [normName(n), m] as [string, Movement]),
]);
/** The movement for an exercise name (starter names and their library aliases), or null when it isn't one of them. */
export const movement = (name: string): Movement | null => BY_NAME.get(normName(name)) ?? null;
export const roleOf = (name: string): Role | null => movement(name)?.role ?? null;

/** Heavier strength sets. */
export const HEAVY: Range = [4, 6];
/** Is this exercise done for time? By name when it's a starter exercise; otherwise a range from 30 up means seconds. */
export const isTimed = (name: string, max: number) => { const m = movement(name); return m ? m.measure === 'seconds' : max >= 30; };

/**
 * The library's tracking type, or, when the exercise has no library link or its details didn't load, "duration" for a
 * known timed hold. Never a guess for anything else: an unlinked Plank 30-60 is seconds, not 60 reps with a weight.
 */
export const trackingOr = (tracking: string | null | undefined, name: string): string | null =>
  tracking ?? (movement(name)?.measure === 'seconds' ? 'duration' : null);

/**
 * Details of a linked exercise didn't load, it isn't a starter exercise, and its range could be seconds: nobody can say
 * whether 30-60 is reps or seconds, so no target should pretend to.
 */
export const measureUnclear = (p: { linked: boolean; tracking: string | null | undefined; name: string; max: number }) =>
  p.linked && !p.tracking && !movement(p.name) && p.max >= 30;

/** The range a replacement gets: the old one when it is the same kind of number and suits the new exercise, else its own. */
export function rangeAfterSwap(from: string, range: Range, to: string): Range {
  const a = movement(from), b = movement(to);
  if (!b) return range;
  const timedBefore = a ? a.measure === 'seconds' : range[1] >= 30;
  if (timedBefore !== (b.measure === 'seconds')) return b.range;
  if (range[1] <= HEAVY[1] && !b.heavy) return b.range;
  return range[0] >= b.band[0] && range[1] <= b.band[1] ? range : b.range;
}

/** same: same movement. muscle: same main muscle, different movement. different: neither. */
export type SwapKind = 'same' | 'muscle' | 'different';
export function swapKind(from: string, to: string): SwapKind {
  const a = movement(from), b = movement(to);
  if (!a || !b) return 'different';
  return a.role === b.role ? 'same' : a.muscle === b.muscle ? 'muscle' : 'different';
}

export const ROLE_NAME: Record<Role, string> = {
  knee: 'squat or leg press', lunge: 'lunge', leg_ext: 'leg extension', hinge: 'hip hinge', back_ext: 'back extension', leg_curl: 'leg curl', calf: 'calf raise',
  press_h: 'chest press', fly: 'chest fly', press_v: 'overhead press', raise: 'lateral raise', rear_delt: 'rear shoulder work', row: 'row', pull_v: 'pull-up or pulldown', curl: 'arm curl', triceps: 'triceps work', trunk: 'core work',
};
/** Works the back of the thigh on purpose: a loaded hip hinge or a leg curl. */
export const isPosterior = (name: string) => { const r = roleOf(name); return r === 'hinge' || r === 'leg_curl'; };
