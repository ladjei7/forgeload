// SCI-11: what a lasting swap would change, before it is made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swapImpact, impactLines, type PlanNames } from '../app/lib/swapImpact.ts';
import { swapSuggestions, type EventRow, type PlanRow } from '../app/lib/swapSuggestions.ts';

const row = (id: string, day: string, repMin: number, repMax: number) => ({ id, day, sets: 3, repMin, repMax });
const plan: PlanNames = [{ id: '1', day: 'Lower A', name: 'Romanian Deadlift' }, { id: '2', day: 'Lower B', name: 'Romanian Deadlift' }, { id: '3', day: 'Lower A', name: 'Leg Press' }];
test('the last hip hinge: both workouts are named and the loss is said plainly', () => {
  const i = swapImpact({ name: 'Romanian Deadlift' }, { name: 'Leg Extension' }, [row('1', 'Lower A', 6, 10), row('2', 'Lower B', 6, 10)], plan);
  assert.deepEqual([i.days, i.lost!.left, i.range], [['Lower A', 'Lower B'], [], null]);
  assert.deepEqual(impactLines(i, 'Romanian Deadlift', 'Leg Extension'), ['Changes Lower A and Lower B.', 'Romanian Deadlift is a hip hinge; Leg Extension is a leg extension. After this, your plan has no hip hinge.']);
});
test('one of two hinges: says where the other one is; if the plan could not be read, says to check', () => {
  assert.match(impactLines(swapImpact({ name: 'Romanian Deadlift' }, { name: 'Leg Extension' }, [row('1', 'Lower A', 6, 10)], plan), 'Romanian Deadlift', 'Leg Extension')[1], /You still have a hip hinge in Lower B\./);
  assert.match(impactLines(swapImpact({ name: 'Romanian Deadlift' }, { name: 'My lift' }, [row('1', 'Lower A', 6, 10)], null), 'Romanian Deadlift', 'My lift')[1], /may train something else\. Check that your plan still has a hip hinge somewhere/);
});
test('a unit change needs a new range, both ways, for starter and custom exercises', () => {
  const r = (f: string, ft: string | null, t: string, tt: string | null, lo: number, hi: number) => swapImpact({ name: f, tracking: ft }, { name: t, tracking: tt }, [row('1', 'A', lo, hi)], plan).range;
  assert.deepEqual(r('Plank', 'duration', 'Cable Crunch', 'weight_reps', 30, 60), { min: 10, max: 15, why: 'units' }); assert.deepEqual(r('Cable Crunch', null, 'Plank', null, 10, 15), { min: 30, max: 60, why: 'units' });
  assert.deepEqual(r('My hold', 'duration', 'My crunch', 'weight_reps', 30, 60), { min: 8, max: 12, why: 'units' }); assert.deepEqual(r('My crunch', 'weight_reps', 'My hold', 'duration', 10, 15), { min: 30, max: 60, why: 'units' });
  assert.equal(r('Plank', 'duration', 'My hold', 'duration', 30, 60), null); assert.equal(r('Barbell Row', null, 'Seated Cable Row', null, 6, 10), null);
});
test('heavy sets moving to an isolation exercise ask for a new range; same movement keeps it and loses nothing', () => {
  const h = swapImpact({ name: 'Romanian Deadlift' }, { name: 'Leg Curl' }, [row('1', 'A', 4, 6)], plan); assert.deepEqual(h.range, { min: 10, max: 15, why: 'heavy' });
  const s = swapImpact({ name: 'Barbell Bench Press' }, { name: 'Machine Chest Press' }, [row('1', 'A', 4, 6)], plan); assert.deepEqual([s.range, s.lost], [null, null]); assert.deepEqual(impactLines(s, 'a', 'b'), ['Changes A.']);
});
test('unchanged: two preferred swaps do nothing, three may ask; equipment and today-only swaps never count', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'), ev = (reason: string, n: number): EventRow[] => Array.from({ length: n }, (_, i) => ({ kind: 'swap', created_at: new Date(now - (i + 1) * 7 * 864e5 / 2).toISOString(), payload: { from: { id: 'rdl', name: 'Romanian Deadlift' }, to: { id: 'le', name: 'Leg Extension' }, reason } }));
  const rows: PlanRow[] = [{ id: '1', workout_day_id: 'a', exercise_id: 'rdl', exercise_name: 'Romanian Deadlift' }, { id: '2', workout_day_id: 'b', exercise_id: 'rdl', exercise_name: 'Romanian Deadlift' }];
  assert.equal(swapSuggestions(ev('prefer', 2), rows, now).length, 0); assert.equal(swapSuggestions(ev('prefer', 3), rows, now)[0].rows.length, 2);
  for (const r of ['equipment', 'today']) assert.equal(swapSuggestions(ev(r, 5), rows, now).length, 0);
});
