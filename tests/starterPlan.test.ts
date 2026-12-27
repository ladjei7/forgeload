// The shipped starter-plan builder, over the whole audited program matrix (SCI-12). The matrix is what `main` produced at
// c5f01c9: 16,416 primary cases, 528 offered alternatives, 30 named profiles. Every case is built again here with the
// code onboarding runs, checked against rules that must always hold, and every change from the audit must have a reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { audited, buildFrom, asAnswers, allCases, extraCases, whyChanged, shape, type Answers } from './support/sciMatrix.ts';
import { buildStarterPlan, rotationNote, timeForFocus, tradeForFocus, type StarterAnswers } from '../app/lib/starterPlan.ts';
import { TEMPLATES, forExperience, blurbFor } from '../app/lib/templates.ts';
import { comfortLevel } from '../app/lib/comfort.ts';
import { inFocus, readAreas } from '../app/lib/personalize.ts';
import { isPosterior, movement, roleOf, type Role } from '../app/lib/movements.ts';
import { recommendPlan, templateMinutes } from '../app/lib/recommend.ts';
import { RULES } from '../app/lib/rules.ts';

const P = (n: number) => { const [name, a, days] = audited.profiles[n - 1]; return { name, a, was: days, now: buildFrom(a) }; };
const ex = (n: number, day: string) => P(n).now.tpl.days.find(d => d.name === day)!.exercises;
const line = (e: readonly (string | number)[]) => `${e[0]} ${e[1]}x${e[2]}-${e[3]}`;

test('the audited matrix is whole: 16,944 cases, 30 named profiles', () => {
  assert.equal(audited.rows.length, 16944); assert.equal(audited.profiles.length, 30); assert.equal(audited.rows.slice(0, 16416).filter(([a]) => !a[5].length && !a[6]).length, 864);
});

test('building is repeatable and never changes the templates', () => {
  const before = JSON.stringify(TEMPLATES);
  for (const [a] of audited.rows.slice(0, 3000)) assert.deepEqual(shape(buildFrom(a)), shape(buildFrom(a)));
  assert.equal(JSON.stringify(TEMPLATES), before);
});

test('rules that hold for every case: matrix, alternatives, and every pair of areas with focus (SCI-01, 04, 05, 09, 10)', () => {
  const groups: Role[][] = [['press_h', 'press_v'], ['row', 'pull_v'], ['knee', 'lunge']];
  let n = 0;
  for (const s of allCases()) {
    const p = buildStarterPlan(s), at = JSON.stringify(s), level = comfortLevel(s.comfort); n++;
    p.days.forEach((d, i) => {
      const names = d.slots.map(x => x.name);
      assert.equal(new Set(names).size, names.length, `the same exercise twice in ${d.name}: ${at}`);
      assert.ok(names.length >= 3, `${d.name} has fewer than 3 exercises: ${at}`);
      assert.ok(templateMinutes(p.tpl.days[i].exercises) <= RULES.sessionTargets[s.minutes][1], `${d.name} is too long: ${at}`);
      if (s.experience === 'new') assert.ok(d.slots.reduce((k, x) => k + x.sets, 0) <= 20 && d.slots.every(x => x.sets <= 4), `newer lifter over the caps: ${at}`);
      d.slots.forEach((x, j) => {
        const m = movement(x.name)!, [, sets, lo, hi] = p.tpl.days[i].exercises[j];
        assert.ok(m, `${x.name} has no movement details: ${at}`);
        assert.equal(m.measure === 'seconds', hi >= 30, `${x.name} ${lo}-${hi} has the wrong unit: ${at}`);
        assert.ok(lo >= m.band[0] && hi <= m.band[1] && lo <= hi && sets >= 2 && sets <= 5, `${x.name} ${sets}x${lo}-${hi} doesn't suit it: ${at}`);
        assert.ok(m.level <= level, `${x.name} is outside the equipment answer: ${at}`);
        assert.ok(hi > 6 || m.heavy, `heavy sets on ${x.name}: ${at}`);
        assert.equal(p.labels[i][j] === null, x.name === x.origin, `label for ${x.name}: ${at}`);
        // The slot still points at the exercise the template really had in that workout and position.
        const [day, pos] = x.id.split('.').map(Number); const t = forExperience(TEMPLATES.find(y => y.id === p.tpl.id)!, s.experience);
        assert.equal(t.days[day - 1].exercises[pos - 1][0], x.origin); assert.equal(day, i + 1);
      });
    });
    const all = p.days.flatMap(d => d.slots.map(x => x.name));
    assert.ok(all.some(isPosterior), `no hamstring exercise in the whole plan: ${at}`);
    for (const g of groups) assert.ok(all.some(x => g.includes(roleOf(x)!)), `no ${g[0]} in the whole plan: ${at}`);
    // Every exercise that left the plan for an area is accounted for, in words.
    for (const r of p.removed) if (r.stage === 'area') assert.ok(p.areaNotes.some(t => /left out/i.test(t) && t.includes(r.name) && t.includes(r.day)), `${r.name} left ${r.day} silently: ${at}`);
    for (const f of p.focus) assert.equal(p.focusNotes.some(t => /more sets? across/.test(t) && t.startsWith(f.focus === 'legs' ? 'Legs' : f.focus === 'chest_back' ? 'Chest' : f.focus === 'arms' ? 'Arms' : 'Shoulders')), f.gain > 0, `focus promise: ${at}`);
  }
  assert.ok(n > 16944 + extraCases().length - 1 && extraCases().length > 5000, String(n));
});

test('every prescription that differs from the audit has a reason, and everything else is identical', () => {
  const reasons: Record<string, number> = {}; let changed = 0;
  for (const [a, id, c] of audited.rows) {
    const p = buildFrom(a); assert.equal(p.tpl.id, id);
    if (JSON.stringify(shape(p)) === JSON.stringify(audited.cycles[c])) continue;
    changed++; const why = whyChanged(a, p, audited.cycles[c]);
    assert.ok(why.length, `changed without a reason: ${JSON.stringify(a)}`);
    for (const w of why) reasons[w] = (reasons[w] ?? 0) + 1;
  }
  const digest = createHash('sha256').update(audited.rows.map(([a]) => JSON.stringify(shape(buildFrom(a)))).join('\n')).digest('hex');
  const want = JSON.parse(fs.readFileSync(new URL('./fixtures/sci-expected.json', import.meta.url), 'utf8'));
  // A deliberate programming change: run `node scripts/sci-matrix.ts --write`, then review docs/sci/matrix-changes.md.
  assert.deepEqual({ changed, reasons, digest }, want);
});

test('SCI-01 P25 and P03: a plank replaced by a cable crunch gets crunch reps; a real plank keeps seconds', () => {
  for (const n of [25, 3]) for (const d of P(n).now.tpl.days) assert.equal(line(d.exercises.find(e => e[0] === 'Cable Crunch')!), 'Cable Crunch 2x10-15', `P${n} ${d.name}`);
  assert.equal(ex(20, 'Full Body A').map(line).at(-1), 'Plank 2x30-60');
  let was = 0, now = 0;
  audited.rows.forEach(([a, , c]) => { if (audited.cycles[c].some(d => d[1].some(e => e[0] === 'Cable Crunch' && e[3] >= 30))) was++; if (buildFrom(a).tpl.days.some(d => d.exercises.some(e => e[0] === 'Cable Crunch' && e[3] >= 30))) now++; });
  assert.deepEqual([was, now], [1026, 0]);
});

test('SCI-03 P15: both calf raises are accounted for, and nothing says the plan is unchanged', () => {
  const p = P(15).now, text = p.areaNotes.join(' ');
  assert.deepEqual(p.removed.map(r => [r.name, r.day]), [['Standing Calf Raise', 'Lower A'], ['Standing Calf Raise', 'Lower B']]);
  assert.match(text, /left out, with no gentler version that fits this plan: Standing Calf Raise \(Lower A and Lower B\)/);
  assert.doesNotMatch(text, /nothing changed|no exercises needed changing/i); assert.match(text, /still using your ankles and feet: Hack Squat and Leg Press/); assert.match(text, /not a safety check/);
});
test('SCI-03 P22: areas named only to rule them out are not selected, but are shown', () => {
  assert.deepEqual(readAreas('no knee pain, shoulder pain'), { areas: ['shoulders'], mentioned: ['shoulders', 'knees'] });
  assert.deepEqual(readAreas('No knee or back pain'), { areas: [], mentioned: ['lower_back', 'knees'] });
  assert.deepEqual(readAreas('My knees are fine now but my wrist hurts').areas, ['wrists']);
  assert.deepEqual(readAreas("don't have shoulder problems").areas, []);
  assert.deepEqual(readAreas('my knee has no cartilage').areas, ['knees'], '"no" after the area is not a negation');
  assert.deepEqual(readAreas('knee is not good').areas, ['knees']); assert.deepEqual(readAreas('knee surgery, no pain now').areas, ['knees'], 'a past surgery stays selected until the person says otherwise');
  assert.ok(P(22).now.days.some(d => d.slots.some(s => s.name === 'Dumbbell Goblet Squat')), 'knees were ruled out: the squat stays');
});

test('SCI-04 P28 and P01: the short plan has a leg curl in B, three exercises a workout, and squat-type work in A and C', () => {
  for (const n of [28, 1]) { const p = P(n).now;
    assert.deepEqual(p.tpl.days.map(d => d.exercises.map(line)), [
      ['Leg Press 3x6-10', 'Machine Chest Press 3x6-10', 'Chest-Supported Machine Row 3x6-10'],
      ['Leg Curl 3x10-15', 'Machine Chest Press 3x6-10', 'Lat Pulldown 3x8-12'],
      ['Leg Press 3x6-10', 'Machine Chest Press 3x6-10', 'Seated Cable Row 3x8-12']]);
    assert.match(p.labels[1][0]!, /hamstrings/); }
  assert.match(P(1).now.rotationNote!, /3 workouts and 1 visit a week.*each one comes round every 3 weeks\. Hamstring work \(Leg Curl\) is in 1 of the 3, about once every 3 weeks/);
  assert.equal(P(28).now.rotationNote, null);
  const count = (f: (c: string[]) => boolean) => audited.rows.slice(0, 16416).filter(([a, , c]) => !a[5].length && !a[6] && f(audited.cycles[c].flatMap(d => d[1].map(e => e[0])))).length;
  assert.equal(count(c => !c.some(isPosterior)), 99, 'the audit found 99 baselines without a curl or deadlift');
});
test('SCI-04: with a flagged lower back the short plan still trains hamstrings, without a deadlift', () => {
  const p = buildStarterPlan({ ...asAnswers([3, 'new', 'muscle', 25, 'all', [], '', null]), areas: ['lower_back', 'knees'] });
  const all = p.days.flatMap(d => d.slots.map(s => s.name)); assert.ok(all.includes('Leg Curl')); assert.ok(!all.some(n => /Deadlift|Back Squat/.test(n))); assert.ok(p.days.every(d => d.slots.length === 3));
});

test('SCI-05 P09: no leg extension stands in for a deadlift, no heavy isolation, and the lost hinge is named', () => {
  const p = P(9).now;
  assert.deepEqual(p.tpl.days.find(d => d.name === 'Lower A')!.exercises.map(line), ['Hack Squat 4x4-6', 'Leg Press 3x4-6', 'Leg Curl 3x10-15', 'Standing Calf Raise 3x10-15']);
  assert.equal(line(p.tpl.days.find(d => d.name === 'Lower B')!.exercises.find(e => e[0] === 'Leg Curl')!), 'Leg Curl 3x10-15');
  const text = p.areaNotes.join(' '); assert.match(text, /Left out.*Romanian Deadlift \(Lower A\)/); assert.match(text, /Romanian Deadlift is now Leg Curl, a different movement \(Lower B\)/); assert.match(text, /no hip hinge/);
});
test('SCI-05 P26: a machine user is never given a dumbbell raise; it is offered in words', () => {
  const p = P(26).now; assert.ok(!p.days.some(d => d.slots.some(s => s.name === 'Lateral Raise')));
  assert.match(p.areaNotes.join(' '), /Outside your equipment choice, you could add Lateral Raise in place of Machine Shoulder Press/);
  assert.equal(line(ex(26, 'Upper').find(e => e[0] === 'Cable Lateral Raise')!), 'Cable Lateral Raise 3x12-20');
});

test('SCI-06: a focus note is the real difference from the balanced plan, per focus', () => {
  let zero = 0, claimed = 0, was = 0;
  for (const [a] of audited.rows.slice(0, 16416)) {
    if (!a[5].length || a[6]) continue;
    const p = buildFrom(a), plain = buildFrom([a[0], a[1], a[2], a[3], a[4], [], '', a[7]]);
    p.focus.forEach((f, i) => {
      const sets = (q: typeof p) => q.tpl.days.reduce((n, d) => n + d.exercises.reduce((k, e) => k + (inFocus(e[0], [f.focus]) ? e[1] : 0), 0), 0);
      assert.equal(f.gain, sets(p) - sets(plain));
      if (f.gain <= 0) { zero++; if (/more sets? across/.test(p.focusNotes[i])) claimed++; }
      if (f.gain <= 0) was++;
    });
  }
  assert.ok(zero > 0 && was > 0); assert.equal(claimed, 0);
});
test('SCI-06 P04 and P27: no promise, a reason, and what would really add sets', () => {
  const p4 = P(4), p27 = P(27);
  assert.match(p4.now.focusNotes[0], /^Arms: no extra sets\. With 3 exercises a workout, there's no room/);
  // Full-body workouts have no arm exercise at any length, so time can't help; a trade the person agrees to can.
  assert.equal(timeForFocus(asAnswers(p4.a), 'arms'), null);
  const swap = tradeForFocus(asAnswers(p4.a), 'arms')!; assert.deepEqual(swap.swaps, ['Seated Cable Row for Dumbbell Curl in Full Body C']);
  const traded = buildStarterPlan({ ...asAnswers(p4.a), trade: ['arms'] }); assert.equal(traded.focus[0].gain, swap.gain); assert.match(traded.focusNotes[0], /more sets across/);
  assert.equal(traded.labels[2].at(-1), 'Your choice, in place of Seated Cable Row');
  assert.match(p27.now.focusNotes[0], /^Legs and glutes: no extra sets.*cap each workout at 20 sets/); assert.equal(p27.now.focus[0].why, 'cap');
});
test('SCI-06: a longer session is offered only when it really adds sets for that focus', () => {
  let offered = 0;
  for (const [a] of audited.rows.slice(0, 16416)) { if (a[5].length !== 1 || a[6]) continue; const s = asAnswers(a), p = buildFrom(a); if (p.focus[0].gain > 0) continue;
    const more = timeForFocus(s, a[5][0]); if (!more) continue; offered++; assert.ok(buildStarterPlan({ ...s, minutes: more.minutes }).focus[0].gain > 0); }
  assert.ok(offered > 0);
});
test('SCI-06: with two focus areas, each gets its own answer (chest and back fits, arms does not)', () => {
  const p = buildFrom([4, 'some', 'muscle', 40, 'all', ['chest_back', 'arms'], '', null]);
  assert.deepEqual(p.focus.map(f => [f.focus, f.gain > 0]), [['chest_back', true], ['arms', false]]); assert.equal(p.focusNotes.length, 2);
});

test('SCI-08 P10: days free, suggested visits and number of workouts are three numbers, and the text uses the visits', () => {
  const p = P(10).now;
  assert.deepEqual([p.rec.visits, p.visits, p.tpl.days.length], [4, 4, 4]); assert.deepEqual([p.setsPerWeek(4), p.setsPerWeek(6)], [80, 120]);
  assert.equal(blurbFor(p.tpl, p.visits), '4 days. Upper and lower, twice a week each.');
  const six = buildStarterPlan({ ...asAnswers(P(10).a), visits: 6 }); assert.equal(six.visits, 6); assert.match(blurbFor(six.tpl, 6), /6 days a week/);
  assert.equal(P(30).now.visits, 6, 'picking the six-day plan means six visits');
  for (const d of [1, 2, 3, 4, 5, 6]) assert.equal(recommendPlan(d, 'some').visits, d);
});
test('SCI-08: changing 3 to 4 to 2 days keeps every workout reachable', () => {
  const at = (d: number) => buildFrom([d, 'some', 'muscle', 55, 'all', [], '', null]);
  assert.deepEqual([3, 4, 2].map(d => [at(d).tpl.id, at(d).visits, at(d).days.length]), [['fbeod', 3, 3], ['ul2', 4, 4], ['fbeod', 2, 3]]);
  assert.equal(at(3).rotationNote, null); assert.match(at(2).rotationNote!, /every 1\.5 weeks/); assert.equal(rotationNote(at(4).days, 4), null);
});

test('SCI-09 P24: heavy sets go to big lifts; the raise keeps its own reps', () => {
  assert.deepEqual(ex(24, 'Shoulders & Arms').map(line).slice(0, 2), ['Overhead Press 4x4-6', 'Lateral Raise 4x12-20']);
  assert.deepEqual(ex(24, 'Push').map(line).slice(0, 3), ['Barbell Bench Press 3x4-6', 'Overhead Press 3x4-6', 'Incline Dumbbell Press 3x8-12']);
  assert.deepEqual(ex(14, 'Full Body B').map(line), ['Romanian Deadlift 3x4-6', 'Lat Pulldown 3x4-6', 'Incline Dumbbell Press 2x8-12'], 'a pull gets heavy work once in the three workouts');
  assert.deepEqual(P(29).now.tpl.days.map(d => [d.name, d.exercises]), P(29).was, 'the ordinary four-day strength plan is unchanged');
});
test('SCI-09: a priority lift goes first and heavy wherever it is; assisted pull-ups replace unassisted ones', () => {
  const s: StarterAnswers = asAnswers(P(24).a);
  const o = buildStarterPlan({ ...s, priority: 'Barbell Bench Press' });
  for (const d of o.tpl.days) { const i = d.exercises.findIndex(e => e[0] === 'Barbell Bench Press'); if (i >= 0) assert.deepEqual([i, d.exercises[i][2], d.exercises[i][3]], [0, 4, 6], d.name); }
  assert.ok(buildStarterPlan(s).hasPullUps); const h = buildStarterPlan({ ...s, assistedPullUps: true });
  const names = h.tpl.days.flatMap(d => d.exercises.map(e => e[0])); assert.ok(names.includes('Assisted Pull-Up') && !names.includes('Pull Up')); assert.ok(h.hasPullUps, 'the choice can be undone');
  assert.ok(!buildFrom([4, 'some', 'muscle', 55, 'mixed', [], '', null]).hasPullUps);
  assert.deepEqual(buildFrom([4, 'some', 'muscle', 55, 'all', [], '', null] as Answers).priorityOptions, []);
});

test('SCI-10 P25: Full Body B never claims its own Cable Crunch replaces a Plank', () => {
  const p = P(25).now, b = p.days[1], i = b.slots.findIndex(s => s.name === 'Cable Crunch');
  assert.equal(p.labels[1][i], null); assert.equal(p.labels[0].at(-1), 'Instead of Plank');
  const q = P(9).now, la = q.days[1]; assert.equal(q.labels[1][la.slots.findIndex(s => s.name === 'Leg Curl')], null, 'P09 Lower A: the leg curl was always there');
});
