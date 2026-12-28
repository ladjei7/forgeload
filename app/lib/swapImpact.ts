// What a lasting swap would do to the plan, worked out before it happens (SCI-11). Pure: unit tested without a database.
// It never blocks a swap: the person sees which workouts change, which kind of movement they'd lose, and, when the new
// exercise is measured differently (seconds, reps) or can't take heavy sets, a range to check first.
import { HEAVY, ROLE_NAME, movement, roleOf, type Range } from './movements.ts';

export type SwapEnd = { name: string; tracking?: string | null };
/** A plan row the swap would change. */
export type SwapRow = { id: string; day: string; sets: number; repMin: number; repMax: number };
/** Every row of the plan, to tell whether a movement is still trained somewhere. Null when it couldn't be read. */
export type PlanNames = { id: string; day: string; name: string }[] | null;
export type SwapImpact = {
  days: string[];
  /** The kind of movement that goes, and the workouts that still have it. `left` is null when the plan couldn't be read. */
  lost: { role: string; now: string | null; left: string[] | null } | null;
  /** A new range to check before saving. Null when the old one still makes sense. */
  range: { min: number; max: number; why: 'units' | 'heavy' } | null;
  from: 'reps' | 'seconds'; to: 'reps' | 'seconds';
};

const TIMED = new Set(['duration', 'weight_duration', 'distance_duration']);
const unitOf = (e: SwapEnd, max?: number): 'reps' | 'seconds' => {
  if (e.tracking) return TIMED.has(e.tracking) ? 'seconds' : 'reps';
  const m = movement(e.name); return m ? m.measure : max !== undefined && max >= 30 ? 'seconds' : 'reps';
};

export function swapImpact(from: SwapEnd, to: SwapEnd, rows: SwapRow[], plan: PlanNames): SwapImpact {
  const max = Math.max(...rows.map(r => r.repMax), 0), a = unitOf(from, max), b = unitOf(to), m = movement(to.name);
  const own = (fallback: Range): Range => (m && m.measure === b ? m.range : fallback);
  let range: SwapImpact['range'] = null;
  if (a !== b) { const [min, mx] = own(b === 'seconds' ? [30, 60] : [8, 12]); range = { min, max: mx, why: 'units' }; }
  else if (b === 'reps' && rows.some(r => r.repMax <= HEAVY[1]) && m && !m.heavy) range = { min: m.range[0], max: m.range[1], why: 'heavy' };
  const role = roleOf(from.name), next = roleOf(to.name), ids = new Set(rows.map(r => r.id));
  return {
    days: [...new Set(rows.map(r => r.day))], from: a, to: b, range,
    lost: role && role !== next ? { role: ROLE_NAME[role], now: next ? ROLE_NAME[next] : null, left: plan && [...new Set(plan.filter(p => !ids.has(p.id) && roleOf(p.name) === role).map(p => p.day))] } : null,
  };
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const an = (s: string) => `${/^[aeiou]/.test(s) ? 'an' : 'a'} ${s}`, thing = (s: string) => (/work$/.test(s) ? s : an(s));
/** The same, in words. */
export function impactLines(i: SwapImpact, from: string, to: string): string[] {
  const out = [`Changes ${list(i.days)}.`];
  if (i.lost) {
    const kind = i.lost.now ? `${from} is ${thing(i.lost.role)}; ${to} is ${thing(i.lost.now)}.` : `${from} is ${thing(i.lost.role)}; ${to} may train something else.`;
    out.push(`${kind} ${i.lost.left === null ? `Check that your plan still has ${thing(i.lost.role)} somewhere.` : i.lost.left.length ? `You still have ${thing(i.lost.role)} in ${list(i.lost.left)}.` : `After this, your plan has no ${i.lost.role}.`}`);
  }
  if (i.range?.why === 'units') out.push(`${from} is counted in ${i.from}, ${to} in ${i.to}, so the old range doesn't carry over. Check the new one:`);
  if (i.range?.why === 'heavy') out.push(`Your ${from} sets are heavy (6 reps or fewer), which doesn't suit ${to}. Check the new range:`);
  return out;
}
