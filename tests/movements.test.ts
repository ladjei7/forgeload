import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVEMENTS, ALIASES, movement, rangeAfterSwap, swapKind, trackingOr, measureUnclear, isPosterior } from '../app/lib/movements.ts';
import { resolveStarter, type LibraryRow } from '../app/lib/resolveStarter.ts';
import { TEMPLATES } from '../app/lib/templates.ts';
import { cuesFor } from '../app/lib/exerciseCues.ts';
import { recommend, buildProfile } from '../app/lib/engine/index.ts';
import { summarize, type PlanExLite } from '../app/lib/homeSummary.ts';
import { setsCsv } from '../app/lib/exportFormat.ts';

const lib = (name: string, tracking_type = 'weight_reps', is_custom = false): LibraryRow => ({ id: `${is_custom ? 'c' : 'b'}:${name}`, name, tracking_type, is_custom });

test('every starter exercise has movement details, cues, and a default that fits its own band', () => {
  for (const t of TEMPLATES) for (const d of t.days) for (const e of [...d.exercises, ...(d.beginner ?? [])]) { const m = movement(e[0])!; assert.ok(m, e[0]); assert.ok(e[3] <= m.band[1] && e[2] >= m.band[0], `${e[0]} ${e[2]}-${e[3]}`); }
  for (const [n, m] of Object.entries(MOVEMENTS)) { assert.ok(m.range[0] >= m.band[0] && m.range[1] <= m.band[1], n); assert.ok(cuesFor(n), n); if (m.heavy) assert.ok(m.band[0] <= 4, n); }
});
test('a replacement keeps the range only when it is the same unit and suits it', () => {
  assert.deepEqual(rangeAfterSwap('Plank', [30, 60], 'Cable Crunch'), [10, 15]); assert.deepEqual(rangeAfterSwap('Cable Crunch', [10, 15], 'Plank'), [30, 60]);
  assert.deepEqual(rangeAfterSwap('Barbell Bench Press', [4, 6], 'Machine Chest Press'), [4, 6]); assert.deepEqual(rangeAfterSwap('Romanian Deadlift', [4, 6], 'Leg Curl'), [10, 15]);
  assert.deepEqual(rangeAfterSwap('Overhead Press', [8, 12], 'Cable Lateral Raise'), [12, 20]); assert.deepEqual(rangeAfterSwap('Romanian Deadlift', [8, 12], 'My own thing'), [8, 12], 'unknown exercise: nothing is guessed');
  assert.equal(swapKind('Romanian Deadlift', 'Leg Extension'), 'different'); assert.equal(swapKind('Romanian Deadlift', 'Leg Curl'), 'muscle'); assert.equal(swapKind('Barbell Back Squat', 'Leg Press'), 'same');
  assert.ok(!isPosterior('Machine Back Extension'));
});
test('library match: exact, then reviewed aliases, never the shortest look-alike', () => {
  const raises = [lib('Cable Lateral Raise'), lib('Machine Lateral Raise'), lib('Dumbbell Lateral Raise'), lib('Single-Arm Cable Lateral Raise')];
  assert.equal(resolveStarter('Lateral Raise', raises)!.name, 'Dumbbell Lateral Raise');
  assert.equal(resolveStarter('Lateral Raise', raises.slice(0, 1)), null, 'a cable raise is a different starter exercise: leave it unlinked');
  assert.equal(resolveStarter('Leg Curl', [lib('Seated Leg Curl'), lib('Standing Leg Curl'), lib('Lying Leg Curl')])!.name, 'Lying Leg Curl');
  assert.equal(resolveStarter('Pull Up', [lib('Assisted Pull-Up', 'assisted_reps'), lib('Pull-Up', 'bodyweight_reps')])!.name, 'Pull-Up');
  assert.equal(resolveStarter('Close Grip Lat Pulldown', [lib('Close-Grip Lat Pulldown'), lib('Close Grip Lat Pulldown')])!.name, 'Close Grip Lat Pulldown');
  assert.equal(resolveStarter('Plank', []), null);
  for (const n of Object.keys(ALIASES)) assert.ok(MOVEMENTS[n], n);
});
test('a custom exercise with the same name but another unit is never linked', () => {
  const mine = lib('Plank', 'weight_reps', true), real = lib('Plank', 'duration');
  assert.equal(resolveStarter('Plank', [mine, real])!.id, real.id); assert.equal(resolveStarter('Plank', [mine]), null);
  assert.equal(resolveStarter('Plank', [lib('Plank Jack')]), null); assert.equal(resolveStarter('Plank', [{ id: 'x', name: 'Plank' }]), null, 'no type: not proven to be seconds');
  assert.equal(resolveStarter('Cable Crunch', [lib('Cable Crunch', 'duration', true), lib('Cable Crunch')])!.is_custom, false);
  assert.equal(resolveStarter('Leg Press', [lib('Leg Press', 'weight_reps', true)])!.is_custom, true, "the person's own version is used when it is the only one");
});
test('no library link, or details that failed to load: a plank is still seconds, everywhere', () => {
  assert.equal(trackingOr(null, 'Plank'), 'duration'); assert.equal(trackingOr(undefined, ' plank '), 'duration'); assert.equal(trackingOr('weight_reps', 'Plank'), 'weight_reps', 'a real type wins');
  assert.equal(trackingOr(null, 'Cable Crunch'), null); assert.equal(trackingOr(null, 'Anything'), null);
  const p = buildProfile({ tracking: trackingOr(null, 'Plank') }, 'lb'); assert.equal(p.measure, 'seconds');
  const r = recommend([], { sets: 2, repMin: 30, repMax: 60 }, p); assert.match(r.short, /hold 30-60s/i); assert.doesNotMatch(r.reason, /62 times/);
  const crunch = recommend([], { sets: 2, repMin: 10, repMax: 15 }, buildProfile({ tracking: 'weight_reps', equipment: 'Cable' }, 'lb')); assert.match(crunch.reason, /about 17 times/);
  const csv = setsCsv({ sessions: [{ completed_at: '2026-12-01T12:00:00Z', exercise_logs: [{ id: 'l', exercise_name: 'Plank', exercise_id: null, exercise_sets: [{ id: 's', set_number: 1, reps: 45, weight: 0 }] }] }] }); assert.match(csv.split('\n')[1], /,seconds,/);
});
test('an unknown linked exercise whose range could be seconds gets no target at all', () => {
  assert.ok(measureUnclear({ linked: true, tracking: null, name: 'My Wall Sit', max: 45 })); assert.ok(!measureUnclear({ linked: true, tracking: 'duration', name: 'My Wall Sit', max: 45 }));
  assert.ok(!measureUnclear({ linked: true, tracking: null, name: 'My Row', max: 12 })); assert.ok(!measureUnclear({ linked: false, tracking: null, name: 'My Calf Raise', max: 30 })); assert.ok(!measureUnclear({ linked: true, tracking: null, name: 'Plank', max: 60 }));
  const plan: PlanExLite[] = [{ id: 'a', name: 'My Wall Sit', exerciseId: 'w', sets: 2, repMin: 30, repMax: 45 }];
  const [t] = summarize(plan, [], 'lb', undefined, false, () => true); assert.equal(t.target.action, 'review'); assert.match(t.target.reason, /reps or seconds/);
});
