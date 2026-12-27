// A starter plan while it is being built: every exercise keeps the workout and position it started in, so each change can
// be explained where it happened (SCI-10). Before this, "Instead of X" was looked up by exercise name across the whole
// plan, so an exercise that was always there could claim to replace something from another workout.
import type { PlanTemplate, TemplateEx } from './templates.ts';
import { HEAVY, isPosterior, swapKind, type Range, type SwapKind } from './movements.ts';

/** comfort: equipment answer. coverage: keeps a movement the short plan would lose. area: an area to go easy on. choice: the person asked. time: didn't fit. */
export type Stage = 'comfort' | 'coverage' | 'area' | 'choice' | 'time';
export type Step = { stage: Stage; from: string; to: string; kind: SwapKind };
export type Slot = {
  id: string;          // workout number and position in the original template: "1.3"
  origin: string;      // the exercise the template had here
  name: string; sets: number;
  base: Range;         // the range without strength work
  heavy: boolean;      // done as heavy 4-6 sets (strength goal)
  steady?: boolean;    // never made heavy: put here for balance, or kept although it loads an area to go easy on
  flagged?: boolean;   // loads an area to go easy on, and nothing better was available
  steps: Step[];       // every replacement in this slot, in order
};
export type SlotDay = { name: string; slots: Slot[] };
export type Removed = { id: string; day: string; name: string; stage: Stage; /** An option outside the equipment answer, if there is one. */ alternative?: string };
export type Work = { days: SlotDay[]; removed: Removed[] };

export const toWork = (tpl: PlanTemplate): Work => ({ removed: [], days: tpl.days.map((d, i) => ({ name: d.name,
  slots: d.exercises.map(([name, sets, lo, hi], j) => ({ id: `${i + 1}.${j + 1}`, origin: name, name, sets, base: [lo, hi], heavy: false, steps: [] })) })) });

export const rangeOf = (s: Slot): Range => (s.heavy ? HEAVY : s.base);
export const exOf = (s: Slot): TemplateEx => [s.name, s.sets, rangeOf(s)[0], rangeOf(s)[1]];
export const toTemplate = (tpl: PlanTemplate, w: Work): PlanTemplate => ({ ...tpl, days: w.days.map((d, i) => ({ ...tpl.days[i], name: d.name, exercises: d.slots.map(exOf) })) });

export const replaced = (s: Slot, stage: Stage, to: string, base: Range): Slot =>
  ({ ...s, name: to, base, heavy: false, steps: [...s.steps, { stage, from: s.name, to, kind: swapKind(s.name, to) }] });

/** What to say under an exercise that isn't the one the template had there. Null when it is. */
export function slotLabel(s: Slot): string | null {
  if (s.name === s.origin || !s.steps.length) return null;
  if (s.steps.some(x => x.stage === 'coverage') && !isPosterior(s.origin)) return `Here so your hamstrings get trained too. Takes the place of ${s.origin} in this workout.`;
  if (s.steps.at(-1)!.stage === 'choice') return `Your choice, in place of ${s.steps.at(-1)!.from}`;
  if (swapKind(s.origin, s.name) === 'same') return `Instead of ${s.origin}`;
  return `In place of ${s.origin}. It's a different movement.`;
}
