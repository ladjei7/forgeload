import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strength, liftProgress, summary, recentRecords, weekStartOf, setLabel, type PSession } from '../app/lib/progressStats.ts';

const S = (id: string, iso: string, logs: [string, [number, number][], string?][]): PSession => ({
  id, completed_at: iso,
  exercise_logs: logs.map(([name, sets, exId]) => ({ exercise_name: name, exercise_id: exId ?? null, exercise_sets: sets.map(([weight, reps]) => ({ weight, reps })) })),
});

test('strength estimate: more weight or more reps both raise it; long sets are capped', () => {
  assert.equal(strength(100, 10), 133);
  assert.ok(strength(100, 11) > strength(100, 10));
  assert.ok(strength(105, 10) > strength(100, 10));
  assert.equal(strength(100, 20), strength(100, 12));
  assert.equal(strength(0, 10), 0); assert.equal(strength(100, 0), 0);
});

test('one point per workout, best set chosen, first time is not a record, a later best is', () => {
  const lifts = liftProgress([
    S('a', '2026-11-02T18:00:00', [['Bench', [[135, 8], [135, 7]]]]),
    S('b', '2026-11-05T18:00:00', [['Bench', [[135, 10], [140, 6]]]]),
    S('c', '2026-11-09T18:00:00', [['Bench', [[135, 9]]]]),
  ]);
  assert.equal(lifts.length, 1);
  const b = lifts[0];
  assert.deepEqual(b.points.map(p => [p.weight, p.reps]), [[135, 8], [135, 10], [135, 9]]);
  assert.deepEqual(b.points.map(p => p.record), [false, true, false]);
  assert.equal(setLabel(b.best), '135 lb × 10');
});

test('warm-up and skipped sets never count; empty logs are ignored', () => {
  const lifts = liftProgress([{
    id: 'a', completed_at: '2026-11-02T18:00:00', exercise_logs: [
      { exercise_name: 'Squat', exercise_sets: [{ weight: 225, reps: 10, set_type: 'warmup' }, { weight: 185, reps: 8 }, { weight: 315, reps: 5, skipped: true }] },
      { exercise_name: 'Curl', exercise_sets: [] },
    ],
  }]);
  assert.equal(lifts.length, 1);
  assert.deepEqual([lifts[0].best.weight, lifts[0].best.reps], [185, 8]);
});

test('bodyweight exercises are tracked by reps', () => {
  const lifts = liftProgress([
    S('a', '2026-11-02T18:00:00', [['Pull Up', [[0, 6], [0, 5]]]]),
    S('b', '2026-11-04T18:00:00', [['Pull Up', [[0, 8]]]]),
  ]);
  assert.equal(lifts[0].kind, 'bodyweight');
  assert.deepEqual(lifts[0].points.map(p => p.value), [6, 8]);
  assert.equal(setLabel(lifts[0].best), '8 reps');
});

test('the same exercise is grouped by library id even if renamed; most recent lift listed first', () => {
  const lifts = liftProgress([
    S('a', '2026-11-02T18:00:00', [['DB Row', [[50, 10]], 'x1'], ['Leg Press', [[200, 10]]]]),
    S('b', '2026-11-06T18:00:00', [['Single-Arm Dumbbell Row', [[55, 10]], 'x1']]),
  ]);
  assert.equal(lifts.length, 2);
  assert.equal(lifts[0].name, 'Single-Arm Dumbbell Row');
  assert.equal(lifts[0].points.length, 2);
});

test('summary: workouts this month, week streak (tolerates an empty current week), records in 30 days', () => {
  const sessions = [
    S('a', '2026-10-27T18:00:00', [['Bench', [[100, 8]]]]),  // week of Oct 26
    S('b', '2026-11-03T18:00:00', [['Bench', [[100, 10]]]]), // week of Nov 2, record
    S('c', '2026-11-12T18:00:00', [['Bench', [[105, 9]]]]),  // week of Nov 9, record (105x9 beats 100x10)
  ];
  const lifts = liftProgress(sessions);
  const now = new Date('2026-11-16T09:00:00'); // Monday, nothing yet this week
  assert.deepEqual(summary(sessions, lifts, now), { workouts: 3, thisMonth: 2, weekStreak: 3, recordsLast30: 2 });
  assert.equal(summary(sessions, lifts, new Date('2026-11-25T09:00:00')).weekStreak, 0); // a full week missed
});

test('recent records come newest first with the previous best to compare', () => {
  const lifts = liftProgress([
    S('a', '2026-11-02T18:00:00', [['Bench', [[100, 8]]]]),
    S('b', '2026-11-05T18:00:00', [['Bench', [[100, 10]]]]),
    S('c', '2026-11-09T18:00:00', [['Bench', [[105, 9]]]]),
  ]);
  const r = recentRecords(lifts, new Date('2026-11-10T12:00:00'));
  assert.deepEqual(r.map(x => [setLabel(x.point), setLabel(x.previous)]), [['105 lb × 9', '100 lb × 10'], ['100 lb × 10', '100 lb × 8']]);
});

test('weeks start on Monday', () => {
  assert.equal(weekStartOf(new Date('2026-11-22T10:00:00')).getDate(), 16); // Sunday -> previous Monday
  assert.equal(weekStartOf(new Date('2026-11-16T00:30:00')).getDate(), 16);
});

import { improvement, headline } from '../app/lib/progressStats.ts';
test('progress in plain words: +lb, +reps, and a headline sentence', () => {
  const lifts = liftProgress([
    S('a', '2026-11-02T18:00:00', [['Bench', [[135, 8]]], ['Row', [[100, 8]]], ['Pull Up', [[0, 5]]], ['Curl', [[30, 10]]]]),
    S('b', '2026-11-09T18:00:00', [['Bench', [[155, 8]]], ['Row', [[100, 11]]], ['Pull Up', [[0, 8]]], ['Curl', [[30, 9]]]]),
  ]);
  const by = (n: string) => lifts.find(l => l.name === n)!;
  assert.equal(improvement(by('Bench')), 'Best set +20 lb');
  assert.equal(improvement(by('Row')), 'Best set +3 reps');
  assert.equal(improvement(by('Pull Up')), '+3 reps');
  assert.equal(improvement(by('Curl')), null); // a dip is not shown as progress
  assert.equal(improvement(by('Bench'), 'kg'), 'Best set +9.1 kg');
  const s = summary([], lifts); s.workouts = 2;
  assert.equal(headline(lifts, s), '4 of your 4 lifts have more than one workout to compare; 3 of them are better than the first time.');
  assert.match(headline(lifts, { ...s, workouts: 1 }), /starting numbers/);
});

test('weight increases are marked on the chart and credited, even when the estimate dips', () => {
  const W = (id: string, iso: string, w: number, reps: number[], is_deload = false): PSession =>
    ({ id, completed_at: iso, is_deload, exercise_logs: [{ exercise_name: 'Row', exercise_id: 'row', exercise_sets: reps.map(r => ({ weight: w, reps: r })) }] });
  // 100 x 12 then 105 x 8: the estimate dips (140 -> 133) but the second point is a step up
  const [a] = liftProgress([W('1', '2026-11-02T18:00:00', 100, [12, 12, 12]), W('2', '2026-11-09T18:00:00', 105, [8, 8, 8])]);
  assert.ok(a.points[1].value < a.points[0].value);
  assert.deepEqual(a.points.map(p => p.weightUp), [false, true]);
  assert.equal(improvement(a), 'Working weight +5 lb'); // not null, never "weaker"; named, since the best set didn't move
  assert.match(headline([a], { workouts: 2, thisMonth: 2, weekStreak: 2, recordsLast30: 0 }), /1 of your 1 lift has more than one workout to compare, and it's better/);
  // same weight with more reps: not a weight increase
  const [b] = liftProgress([W('1', '2026-11-02T18:00:00', 100, [10, 9, 8]), W('2', '2026-11-09T18:00:00', 100, [10, 10, 9])]);
  assert.deepEqual(b.points.map(p => p.weightUp), [false, false]);
  // working weight, not the best set: a heavy single first set does not count as moving up
  const heavy: PSession = { id: '2', completed_at: '2026-11-09T18:00:00', exercise_logs: [{ exercise_name: 'Row', exercise_id: 'row', exercise_sets: [{ weight: 110, reps: 6 }, { weight: 100, reps: 10 }, { weight: 100, reps: 10 }] }] };
  const [c] = liftProgress([W('1', '2026-11-02T18:00:00', 100, [10, 10]), heavy]);
  assert.equal(c.points[1].weightUp, false);
  // a deload in between: compared with the last non-deload workout
  const [d] = liftProgress([W('1', '2026-11-02T18:00:00', 100, [12, 12]), W('2', '2026-11-09T18:00:00', 80, [8, 8], true), W('3', '2026-11-16T18:00:00', 105, [8, 8])]);
  assert.deepEqual(d.points.map(p => [p.deload, p.weightUp]), [[false, false], [true, false], [false, true]]);
  const [e] = liftProgress([W('1', '2026-11-02T18:00:00', 100, [12, 12]), W('2', '2026-11-09T18:00:00', 80, [8, 8], true), W('3', '2026-11-16T18:00:00', 100, [12, 12])]);
  assert.equal(e.points[2].weightUp, false); // back at 100 after an 80 deload is not "moving up"
});

// ---- Phase 4: each lift measured its own way (FL-04, FL-12) ----
test('assisted pull-up: needing MORE assistance is never a record or progress (40 -> 60 lb at 8 reps)', () => {
  const lifts = liftProgress([
    S('a', '2026-11-02T18:00:00', [['Assisted Pull-up', [[40, 8]], 'apu']]),
    S('b', '2026-11-05T18:00:00', [['Assisted Pull-up', [[60, 8]], 'apu']]),
  ], id => (id === 'apu' ? 'assisted_reps' : null));
  const l = lifts[0];
  assert.equal(l.kind, 'assisted');
  assert.deepEqual(l.points.map(p => p.record), [false, false]);
  assert.equal(improvement(l), null);
  assert.equal(setLabel(l.best, 'lb', l.kind), '40 lb assist × 8');
  const better = liftProgress([S('a', '2026-11-02T18:00:00', [['Assisted Pull-up', [[60, 8]], 'apu']]), S('b', '2026-11-05T18:00:00', [['Assisted Pull-up', [[40, 8]], 'apu']])], () => 'assisted_reps')[0];
  assert.deepEqual(better.points.map(p => p.record), [false, true]);
  assert.equal(improvement(better), '20 lb less assistance');
});

test('plank 30 -> 40 seconds reads +10 seconds, never reps', () => {
  const l = liftProgress([S('a', '2026-11-02T18:00:00', [['Plank', [[0, 30]], 'plank']]), S('b', '2026-11-05T18:00:00', [['Plank', [[0, 40]], 'plank']])], () => 'duration')[0];
  assert.equal(l.kind, 'time');
  assert.equal(improvement(l), '+10 seconds');
  assert.equal(setLabel(l.best, 'lb', l.kind), '40 s');
  assert.deepEqual(l.points.map(p => p.record), [false, true]);
});

test('added weight and weighted holds: heavier first, then more reps or seconds', () => {
  const dips = liftProgress([S('a', '2026-11-02T18:00:00', [['Weighted Dip', [[25, 8]], 'dip']]), S('b', '2026-11-05T18:00:00', [['Weighted Dip', [[35, 6]], 'dip']])], () => 'added_weight_reps')[0];
  assert.equal(dips.kind, 'added'); assert.equal(improvement(dips), '+10 lb added'); assert.equal(setLabel(dips.best, 'lb', dips.kind), '+35 lb × 6');
  const hold = liftProgress([S('a', '2026-11-02T18:00:00', [['Farmer Hold', [[50, 40]], 'fh']]), S('b', '2026-11-05T18:00:00', [['Farmer Hold', [[50, 45]], 'fh']])], () => 'weight_duration')[0];
  assert.equal(hold.kind, 'loaded_time'); assert.equal(improvement(hold), '+5 seconds'); assert.equal(setLabel(hold.best, 'lb', hold.kind), '50 lb × 45 s');
});

test('drop sets never count for records (same sets as Train and the workout summary)', () => {
  const l = liftProgress([{ id: 'a', completed_at: '2026-11-02T18:00:00', exercise_logs: [{ exercise_name: 'Curl', exercise_sets: [{ weight: 30, reps: 10 }, { weight: 40, reps: 12, set_type: 'drop' }] }] }])[0];
  assert.deepEqual([l.best.weight, l.best.reps], [30, 10]);
});

test('501 workouts: the newest still counts toward this month, the streak and records', () => {
  const now = new Date('2026-12-10T12:00:00');
  const sessions: PSession[] = [];
  for (let i = 0; i < 501; i++) sessions.push(S(`s${i}`, new Date(+new Date('2025-06-01T12:00:00') + i * 0.9 * 864e5).toISOString(), [['Bench', [[100 + (i === 500 ? 50 : 0), 8]]]]));
  sessions.push(S('newest', '2026-12-09T18:00:00', [['Bench', [[200, 8]]]]));
  const lifts = liftProgress(sessions);
  const sum = summary(sessions, lifts, now);
  assert.equal(sum.workouts, 502);
  assert.ok(sum.thisMonth >= 1);
  assert.ok(lifts[0].points.at(-1)!.record);
  assert.equal(lifts[0].best.weight, 200);
});

import { workingChange, recordName, dateLabel } from '../app/lib/progressStats.ts';
// UX-11: what improved, said so it adds up with what's on screen.
test('UX-11: one comparable lift among four is named as such', () => {
  const lifts = liftProgress([
    S('a', '2026-12-01T18:00:00', [['Leg Press', [[90, 10]]], ['Plank', [[0, 45]]], ['Row', [[70, 10]]], ['Curl', [[30, 10]]]]),
    S('b', '2026-12-03T18:00:00', [['Leg Press', [[100, 12]]]]),
  ]);
  assert.equal(headline(lifts, { workouts: 2, thisMonth: 2, weekStreak: 1, recordsLast30: 1 }), "1 of your 4 lifts has more than one workout to compare, and it's better than the first time.");
});
test('UX-11: a working-weight step the best set does not show gets its own numbers', () => {
  // First 90 x 10, best 100 x 12, then a heavy day at 130 x 1 x 3: best set +10, working weight 90 -> 130.
  const [l] = liftProgress([S('a', '2026-12-01T18:00:00', [['Leg Press', [[90, 10]]]]), S('b', '2026-12-03T18:00:00', [['Leg Press', [[100, 12]]]]), S('c', '2026-12-05T18:00:00', [['Leg Press', [[130, 1], [130, 1], [130, 1]]]])]);
  assert.equal(improvement(l), 'Best set +10 lb'); // matches "First 90 lb × 10 · Best 100 lb × 12"
  assert.deepEqual(workingChange(l), { from: 90, to: 130 });
});
test('UX-11: records say what kind they are; same-day workouts get a time', () => {
  assert.equal(recordName('load'), 'Strength record'); assert.equal(recordName('assisted'), 'Least-assistance record'); assert.equal(recordName('time'), 'Longest hold');
  const a = { date: new Date('2026-12-12T10:00:00') }, b = { date: new Date('2026-12-12T18:00:00') }, c = { date: new Date('2026-12-14T09:00:00') };
  assert.equal(dateLabel(a, [a, b, c]), 'Dec 12, 10:00 AM'); assert.equal(dateLabel(b, [a, b, c]), 'Dec 12, 6:00 PM'); assert.equal(dateLabel(c, [a, b, c]), 'Dec 14');
});
