// Comfort-aware starter plans for the real app. Plain lookup tables, no scoring.
// The user's answer only picks which version of each exercise a starter plan begins with. Every exercise stays available to swap in later.
// Names below are the exact library names (RepDB free tier, imported) so they resolve without guessing.
import type { PlanTemplate } from './templates.ts';
import { MOVEMENTS, rangeAfterSwap, type Level } from './movements.ts';
import { toTemplate, toWork, replaced, type Step, type Work } from './slots.ts';

export type Comfort = 'machines' | 'mixed' | 'all' | 'unsure';

/** "Not sure" starts with machines and dumbbells. Barbells only when the user chooses them. */
export const comfortLevel = (c: Comfort): Level => (c === 'machines' ? 1 : c === 'all' ? 3 : 2);

/** Equipment tier per exercise (from the shared movement table). */
export const LEVEL: Record<string, Level> = Object.fromEntries(Object.entries(MOVEMENTS).map(([n, m]) => [n, m.level]));

/** Ordered options per exercise, per target level. First one not already in the workout wins. */
const SWAP: Record<string, { 2?: string[]; 1?: string[] }> = {
  'Barbell Bench Press': { 2: ['Dumbbell Bench Press'], 1: ['Machine Chest Press'] },
  'Incline Barbell Bench Press': { 2: ['Incline Dumbbell Press'], 1: ['Cable Chest Press', 'Cable Fly'] },
  'Overhead Press': { 2: ['Dumbbell Shoulder Press'], 1: ['Machine Shoulder Press'] },
  'Barbell Row': { 2: ['Single-Arm Dumbbell Row'], 1: ['Chest-Supported Machine Row'] },
  'Barbell Back Squat': { 2: ['Dumbbell Goblet Squat'], 1: ['Leg Press', 'Hack Squat'] },
  'Romanian Deadlift': { 2: ['Dumbbell Romanian Deadlift'], 1: ['Machine Back Extension'] },
  'Pull Up': { 2: ['Lat Pulldown', 'Close Grip Lat Pulldown'], 1: ['Lat Pulldown', 'Close Grip Lat Pulldown'] },
  'Barbell Curl': { 2: ['Dumbbell Curl'], 1: ['Cable Curl'] },
  'Skull Crusher': { 2: ['Tricep Pushdown'], 1: ['Tricep Pushdown', 'Cable Tricep Pushdown'] },
  'Incline Dumbbell Press': { 1: ['Cable Chest Press', 'Cable Fly'] },
  'Dumbbell Curl': { 1: ['Cable Curl'] }, 'Hammer Curl': { 1: ['Cable Hammer Curl'] }, 'Dumbbell Fly': { 1: ['Cable Fly'] },
  'Lateral Raise': { 1: ['Cable Lateral Raise'] }, Plank: { 1: ['Cable Crunch'] },
  'Dumbbell Shoulder Press': { 1: ['Machine Shoulder Press'] }, 'Dumbbell Bench Press': { 1: ['Machine Chest Press', 'Cable Chest Press'] },
  'Dumbbell Lunge': { 1: ['Hack Squat', 'Leg Press'] }, 'Dumbbell Romanian Deadlift': { 1: ['Machine Back Extension', 'Leg Curl'] },
  'Single-Arm Dumbbell Row': { 1: ['Chest-Supported Machine Row', 'Seated Cable Row'] }, 'Dumbbell Goblet Squat': { 1: ['Leg Press', 'Hack Squat'] },
};

/**
 * Each exercise above the comfort level starts as an easier version, in its own slot. The new exercise keeps the sets and
 * range only when they suit it (a 30-60 second plank never becomes a 30-60 rep crunch, SCI-01).
 */
export function comfortWork(w: Work, level: Level): { work: Work; kept: number } {
  let kept = 0; const removed = [...w.removed];
  const days = w.days.map(d => {
    const easy = (n: string) => (LEVEL[n] ?? 1) <= level;
    const taken = new Set(d.slots.filter(s => easy(s.name)).map(s => s.name));
    const slots: typeof d.slots = [];
    for (const s of d.slots) {
      if (easy(s.name)) { slots.push(s); continue; }
      const pick = (SWAP[s.name]?.[level as 1 | 2] ?? []).find(n => !taken.has(n));
      if (pick) { taken.add(pick); slots.push(replaced(s, 'comfort', pick, rangeAfterSwap(s.name, s.base, pick))); }
      else if (d.slots.length > 3) removed.push({ id: s.id, day: d.name, name: s.name, stage: 'comfort' }); // no allowed option and the day can spare it
      else { kept++; slots.push(s); }
    }
    return { ...d, slots };
  });
  return { work: { days, removed }, kept };
}

export function comfortNotes(comfort: Comfort, kept: number): string[] {
  const level = comfortLevel(comfort), notes: string[] = [];
  if (level < 3) notes.push(level === 1 ? 'You chose mostly machines, so barbell lifts start as machine or cable versions.' : 'Barbell lifts start as dumbbell or machine versions. You can add barbells any time.');
  if (comfort === 'unsure') notes.push('You were not sure, so we started with machines and dumbbells.');
  if (kept) notes.push('A few exercises had no easier version, so they are kept. Swap them if you like.');
  return notes;
}

/** `swaps`: every replacement, by workout and position (never by name: the same exercise can be original elsewhere). */
export type Adapted = { tpl: PlanTemplate; swaps: (Step & { slot: string; day: string })[]; notes: string[] };

export function applyComfort(tpl: PlanTemplate, comfort: Comfort): Adapted {
  const { work, kept } = comfortWork(toWork(tpl), comfortLevel(comfort));
  return { tpl: toTemplate(tpl, work), notes: comfortNotes(comfort, kept),
    swaps: work.days.flatMap(d => d.slots.flatMap(s => s.steps.map(x => ({ ...x, slot: s.id, day: d.name })))) };
}
