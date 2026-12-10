import test from 'node:test';
import assert from 'node:assert/strict';
import { prescriptionProblem, parsePrescription, planProblem, requestIds, latestOnly, fallbackIds, type NewPlan } from '../app/lib/planRules.ts';

test('prescriptions: whole numbers, sets 1-20, reps or seconds 1-600, min <= max', () => {
  assert.equal(prescriptionProblem(3, 8, 12), null);
  assert.equal(prescriptionProblem(2, 30, 60), null); // a timed hold in seconds
  assert.equal(prescriptionProblem(1, 5, 5), null);
  assert.match(prescriptionProblem(0, 8, 12)!, /sets must be 1 to 20/);
  assert.match(prescriptionProblem(21, 8, 12)!, /sets must be 1 to 20/);
  assert.match(prescriptionProblem(3, 0, 12)!, /1 to 600/);
  assert.match(prescriptionProblem(3, 8, 601)!, /1 to 600/);
  assert.match(prescriptionProblem(3, 12, 8)!, /min reps must be at most max reps/);
  assert.match(prescriptionProblem(3, 8.5, 12)!, /whole numbers/);
  assert.match(prescriptionProblem(NaN, 8, 12)!, /whole numbers/);
});

test('parsing text inputs refuses blanks, signs, decimals and words', () => {
  assert.deepEqual(parsePrescription('3', '8', '12'), { sets: 3, repMin: 8, repMax: 12, problem: null });
  for (const bad of [['', '8', '12'], ['-1', '8', '12'], ['3', '8.5', '12'], ['3', 'eight', '12'], ['3e1', '8', '12']])
    assert.ok(parsePrescription(bad[0], bad[1], bad[2]).problem, bad.join(','));
  assert.match(parsePrescription('3', '12', '8').problem!, /at most/);
});

const plan = (over: Partial<NewPlan> = {}): NewPlan => ({ requestId: 'r1', name: 'Push Pull Legs', current: false,
  days: [{ name: 'Push', exercises: [{ name: 'Bench', exercise_id: null, sets: 3, rep_min: 6, rep_max: 10 }] }], ...over });

test('a whole plan is checked before it is sent', () => {
  assert.equal(planProblem(plan()), null);
  assert.equal(planProblem(plan({ days: [] })), null); // a plan built from scratch starts empty
  assert.ok(planProblem(plan({ requestId: '' })));
  assert.ok(planProblem(plan({ name: '  ' })));
  assert.ok(planProblem(plan({ name: 'x'.repeat(81) })));
  assert.ok(planProblem(plan({ days: Array.from({ length: 15 }, (_, i) => ({ name: 'D' + i, exercises: [] })) })));
  assert.ok(planProblem(plan({ days: [{ name: ' ', exercises: [] }] })));
  assert.match(planProblem(plan({ days: [{ name: 'Push', exercises: [{ name: 'Bench', exercise_id: null, sets: 3, rep_min: 10, rep_max: 6 }] }] }))!, /^Bench:/);
});

test('request ids: a retry of the same thing reuses the id; after success a new add is a new request', () => {
  let n = 0; const r = requestIds(() => 'id' + ++n);
  const a1 = r.for('template:PPL');
  assert.equal(r.for('template:PPL'), a1, 'retry after a failure or lost answer: same request');
  assert.notEqual(r.for('template:Full body'), a1, 'something else: its own request');
  r.done('template:PPL');
  assert.notEqual(r.for('template:PPL'), a1, 'a deliberate second add after success: new request');
});

test('latestOnly: late answers for an earlier selection are dropped', () => {
  const g = latestOnly();
  const first = g.begin(); const second = g.begin();
  assert.equal(g.current(first), false);
  assert.equal(g.current(second), true);
  g.cancel();
  assert.equal(g.current(second), false, 'switching away cancels the read in flight');
});

test('fallback ids: same request, same rows; another request, other rows', () => {
  const a = fallbackIds('req-1'), again = fallbackIds('req-1'), b = fallbackIds('req-2');
  assert.equal(a.plan, again.plan); assert.equal(a.day(2), again.day(2)); assert.equal(a.exercise(1, 3), again.exercise(1, 3));
  assert.notEqual(a.plan, b.plan); assert.notEqual(a.day(0), b.day(0));
  const all = [a.plan, a.day(0), a.day(1), a.exercise(0, 0), a.exercise(0, 1), a.exercise(1, 0)];
  assert.equal(new Set(all).size, all.length, 'every row has its own id');
  assert.match(a.plan, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
