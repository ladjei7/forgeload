// SCI-07: how much volume filling the picked time adds, against the same plans at their base dose. An evaluation, not a
// setting: nothing in the app uses the base-dose option. Prints Markdown tables for docs/sci/sci-07-volume-evaluation.md.
//   node scripts/sci-volume.ts
import { audited, asAnswers, type Answers } from '../tests/support/sciMatrix.ts';
import { buildStarterPlan, type StarterPlan } from '../app/lib/starterPlan.ts';
import { movement, type Muscle, type Role } from '../app/lib/movements.ts';
import { templateMinutes } from '../app/lib/recommend.ts';

// Half credit to helpers, as in the audit's second ledger (and the "fractional" counting in the per-session research).
const HELP: Partial<Record<Role, Muscle[]>> = { press_h: ['triceps', 'shoulders'], press_v: ['triceps'], row: ['biceps', 'shoulders'], pull_v: ['biceps'], rear_delt: ['back'] };
const perDay = (p: StarterPlan) => p.tpl.days.map(d => { const m: Record<string, number> = {}; for (const [n, s] of d.exercises) { const x = movement(n)!; m[x.muscle] = (m[x.muscle] ?? 0) + s; for (const h of HELP[x.role] ?? []) m[h] = (m[h] ?? 0) + s / 2; } return m; });
const sets = (p: StarterPlan) => p.tpl.days.map(d => d.exercises.reduce((n, e) => n + e[1], 0));
const MUSCLES: Muscle[] = ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'quads', 'hamstrings', 'calves'];
const weekly = (p: StarterPlan, m: string) => Math.round(perDay(p).reduce((n, d) => n + (d[m] ?? 0), 0) / p.tpl.days.length * p.visits * 10) / 10;
const both = (a: Answers, visits?: number) => { const s = { ...asAnswers(a), ...(visits ? { visits } : {}) }; return [buildStarterPlan(s), buildStarterPlan({ ...s, fill: false })] as const; };
/** Longer rest that fills the same 60 minutes: seconds more after each set but the last. */
const spare = (p: StarterPlan) => { const t = p.tpl.days.map(d => templateMinutes(d.exercises)), n = sets(p); return Math.round(t.reduce((k, m, i) => k + Math.max(0, 60 - m) * 60 / (n[i] - 1), 0) / t.length); };

console.log('### Named profiles\n\n| Profile | Version | Sets per workout | Sets a week | Estimated minutes | ' + MUSCLES.join(' | ') + ' |\n|---|---|---|---|---|' + MUSCLES.map(() => '---').join('|') + '|');
for (const [n, visits] of [[7, 6], [10, 4], [10, 6], [6, 5], [30, 6], [16, 4], [5, 4]] as [number, number][]) {
  const [name, a] = audited.profiles[n - 1], [now, base] = both(a, visits);
  for (const [v, p] of [['Now', now], ['Base dose', base]] as const) console.log(`| P${String(n).padStart(2, '0')} ${name}, ${visits} visits | ${v} | ${sets(p).join('/')} | ${p.setsPerWeek(visits)} | ${p.tpl.days.map(d => templateMinutes(d.exercises)).join('/')} | ${MUSCLES.map(m => weekly(p, m)).join(' | ')} |`);
}
console.log('\n### Every balanced, no-area plan, by session length\n\n| Session | Sets a workout, median (now / base) | Most sets in one workout (now / base) | Workouts with more than 11 fractional sets for one muscle (now / base) | Estimated minutes, median (now / base) |\n|---|---|---|---|---|');
const rows = audited.rows.slice(0, 16416).filter(([a]) => !a[5].length && !a[6]);
const med = (x: number[]) => [...x].sort((p, q) => p - q)[Math.floor(x.length / 2)];
for (const m of [25, 40, 55, 75]) {
  const s: number[][] = [[], []], over = [0, 0], min: number[][] = [[], []];
  for (const [a] of rows) if (a[3] === m) both(a).forEach((p, i) => { s[i].push(...sets(p)); min[i].push(...p.tpl.days.map(d => templateMinutes(d.exercises))); over[i] += perDay(p).filter(d => Object.values(d).some(v => v > 11)).length; });
  console.log(`| ${{ 25: '20-30', 40: '30-45', 55: '45-60', 75: 'over 60' }[m]} | ${med(s[0])} / ${med(s[1])} | ${Math.max(...s[0])} / ${Math.max(...s[1])} | ${over[0]} / ${over[1]} of ${s[0].length} | ${med(min[0])} / ${med(min[1])} |`);
}
const focused = audited.rows.slice(0, 16416).filter(([a]) => a[5].length && !a[6] && a[3] === 75), f = [0, 0]; let n = 0;
for (const [a] of focused) both(a).forEach((p, i) => { if (!i) n += p.tpl.days.length; f[i] += perDay(p).filter(d => Object.values(d).some(v => v > 11)).length; });
console.log(`\nWith a focus, over 60 minutes: ${f[0]} / ${f[1]} of ${n} workouts pass 11 fractional sets for one muscle.`);
const [p7, b7] = both(audited.profiles[6][1]); console.log(`\nP07 most fractional sets for one muscle in one workout: ${Math.max(...perDay(p7).flatMap(d => Object.values(d)))} now, ${Math.max(...perDay(b7).flatMap(d => Object.values(d)))} at base dose. Base dose leaves room for about ${spare(b7)} s more rest after each set within 60 minutes.`);
