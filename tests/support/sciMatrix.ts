// The audited program matrix (tests/fixtures/sci-audited-matrix.json.gz), how its answers map to the builder, extra
// combinations it didn't cover, and why a prescription differs from the audit.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildStarterPlan, type StarterAnswers, type StarterPlan } from '../../app/lib/starterPlan.ts';
import { AREAS, detectAreas, type Focus } from '../../app/lib/personalize.ts';
import { movement } from '../../app/lib/movements.ts';
import type { Experience, Goal, Minutes } from '../../app/lib/recommend.ts';
import type { Comfort } from '../../app/lib/comfort.ts';

/** [visits, experience, goal, minutes, comfort, focus areas, injury note, alternative plan or null] */
export type Answers = [number, Experience, Goal, Minutes, Comfort, Focus[], string, string | null];
export type Cycle = [workout: string, exercises: [string, number, number, number][]][];
export const audited = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../fixtures/sci-audited-matrix.json.gz', import.meta.url))).toString()) as
  { rows: [Answers, string, number][]; cycles: Cycle[]; profiles: [string, Answers, Cycle][] };

export const asAnswers = (a: Answers): StarterAnswers => ({ days: a[0], experience: a[1], goal: a[2], minutes: a[3], comfort: a[4], focus: a[5], areas: detectAreas(a[6]), templateId: a[7] });
export const buildFrom = (a: Answers): StarterPlan => buildStarterPlan(asAnswers(a));
export const shape = (p: StarterPlan): Cycle => p.tpl.days.map(d => [d.name, d.exercises]);

/** Combinations the audit didn't have: two areas at once, with and without focus; the strength choices; other visits. */
export function extraCases(): StarterAnswers[] {
  const out: StarterAnswers[] = [], ids = AREAS.map(a => a.id);
  for (const days of [1, 3, 4, 5, 6]) for (const experience of ['new', 'some'] as Experience[]) for (const goal of ['muscle', 'strength'] as Goal[]) for (const minutes of [25, 40, 55, 75] as Minutes[]) for (const comfort of ['machines', 'mixed', 'all'] as Comfort[]) {
    const base = { days, experience, goal, minutes, comfort, templateId: null };
    ids.forEach((x, i) => ids.slice(i + 1).forEach(y => out.push({ ...base, areas: [x, y], focus: (i % 2 ? ['arms', 'legs'] : []) as Focus[] })));
    out.push({ ...base, areas: ['shoulders'], focus: ['arms'] }, { ...base, areas: [], focus: ['arms', 'shoulders'], trade: ['arms', 'shoulders'] }, { ...base, areas: [...ids], focus: [] });
    if (goal === 'strength') for (const priority of ['Barbell Bench Press', 'Leg Press', 'Lat Pulldown']) out.push({ ...base, areas: [], focus: [], priority, assistedPullUps: true });
  }
  return out;
}
export function* allCases(): Generator<StarterAnswers> { for (const [a] of audited.rows) yield asAnswers(a); yield* extraCases(); }

/** Which findings explain a prescription that differs from the audited one. Empty = nobody can say, which fails the test. */
export function whyChanged(a: Answers, p: StarterPlan, was: Cycle): string[] {
  const why = new Set<string>(), steps = p.days.flatMap(d => d.slots.flatMap(s => s.steps));
  if (was.some(d => d[1].some(e => movement(e[0])?.measure === 'reps' && e[3] >= 30))) why.add('SCI-01 seconds became reps');
  if (a[6] === 'no knee pain, shoulder pain') why.add('SCI-03 negated area');
  if (steps.some(s => s.stage === 'coverage')) why.add('SCI-04 hamstring slot');
  if (p.areaNotes.length && (steps.some(s => s.stage === 'area') || p.removed.some(r => r.stage === 'area'))) {
    const old = JSON.stringify(was.map(d => d[1].map(e => [e[0], e[2], e[3]]))), now = JSON.stringify(p.tpl.days.map(d => d.exercises.map(e => [e[0], e[2], e[3]])));
    if (old !== now) why.add('SCI-05 area swap: movement, equipment or reps');
  }
  if (a[2] === 'strength') { const h = (c: Cycle) => c.map(d => d[1].filter(e => e[3] <= 6).map(e => e[0]).sort().join('|')).join('/'); if (h(was) !== h(shape(p))) why.add('SCI-09 heavy sets by role'); }
  return [...why].sort();
}
