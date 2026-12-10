// FL-01: exports keep each exercise occurrence (block) separate, with its own prescription, in workout order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setsCsv, orderWorkoutContents } from '../app/lib/exportFormat.ts';
import { summarize } from '../app/lib/homeSummary.ts';
import { occurrenceLogId } from '../app/lib/occurrence.ts';

const session = () => ({
  id: 'S', completed_at: '2026-12-10T08:59:00Z', session_date: '2026-12-10', day_name: 'QA – two prescriptions', is_deload: false,
  exercise_logs: [
    { id: 'L2', exercise_name: 'Cable Row', target_sets: 2, target_rep_min: 8, target_rep_max: 12, effort: 'easy', plan_exercise_id: 'pe2', sort_order: 1,
      exercise_sets: [{ id: 's3', set_number: 2, weight: 60, reps: 9, rir: 2, set_type: 'working' }, { id: 's2', set_number: 1, weight: 60, reps: 10, rir: 2, set_type: 'working' }] },
    { id: 'L1', exercise_name: 'Cable Row', target_sets: 1, target_rep_min: 4, target_rep_max: 6, effort: 'very_hard', plan_exercise_id: 'pe1', sort_order: 0,
      exercise_sets: [{ id: 's1', set_number: 1, weight: 80, reps: 5, rir: 1, set_type: 'working' }] },
  ],
});

test('export: blocks in workout order, sets by number, each with its own prescription and effort', () => {
  const [s] = orderWorkoutContents([session()]);
  const logs = s.exercise_logs as { id: string; exercise_sets: { id: string }[] }[];
  assert.deepEqual(logs.map(l => l.id), ['L1', 'L2']);
  assert.deepEqual(logs[1].exercise_sets.map(x => x.id), ['s2', 's3']);
  const rows = setsCsv({ sessions: [s] }).trim().split('\n').slice(1).map(r => r.split(','));
  assert.equal(rows.length, 3, 'exactly three sets');
  // exercise, set, weight, reps, rir, effort, order, prescribed sets, prescribed reps, type, log, set
  assert.deepEqual(rows.map(r => r.slice(4)), [
    ['Cable Row', '1', '80', '5', '1', 'very_hard', '1', '1', '4-6', 'working', 'L1', 's1', 'reps', 'load'],
    ['Cable Row', '1', '60', '10', '2', 'easy', '2', '2', '8-12', 'working', 'L2', 's2', 'reps', 'load'],
    ['Cable Row', '2', '60', '9', '2', 'easy', '2', '2', '8-12', 'working', 'L2', 's3', 'reps', 'load'],
  ]);
});
test('export CSV: the first ten columns are unchanged (existing spreadsheets keep working)', () => {
  const header = setsCsv({ sessions: [] }).split('\n')[0].split(',');
  assert.deepEqual(header.slice(0, 10), ['date', 'time', 'workout', 'deload', 'exercise', 'set', 'weight_lb', 'reps', 'rir', 'effort']);
});
test('export: legacy logs (no sort_order) keep their order after recorded ones; duplicate set numbers both kept', () => {
  const s = { ...session(), exercise_logs: [
    { id: 'old', exercise_name: 'Cable Row', target_sets: 1, target_rep_min: 4, target_rep_max: 6, exercise_sets: [{ id: 'b', set_number: 1, weight: 60, reps: 10 }, { id: 'a', set_number: 1, weight: 80, reps: 5 }] },
    { id: 'new', exercise_name: 'Press', sort_order: 0, target_sets: 3, target_rep_min: 8, target_rep_max: 12, exercise_sets: [] },
  ] };
  const [o] = orderWorkoutContents([s]);
  const logs = o.exercise_logs as { id: string; exercise_sets: { id: string }[] }[];
  assert.deepEqual(logs.map(l => l.id), ['new', 'old']);
  assert.deepEqual(logs[1].exercise_sets.map(x => x.id), ['a', 'b']);
  const csv = setsCsv({ sessions: [o] }).trim().split('\n');
  assert.equal(csv.length - 1, 2, 'both legacy sets exported, neither dropped');
  assert.equal(csv[1].split(',')[10], '', 'no invented order for a legacy log');
});

test('Home: each block of a repeated lift gets its target from its own past block (same rule as Train)', () => {
  const past = 'past';
  const plan = [
    { id: 'pe1', name: 'Cable Row', exerciseId: 'ex', sets: 1, repMin: 4, repMax: 6 },
    { id: 'pe2', name: 'Cable Row', exerciseId: 'ex', sets: 2, repMin: 8, repMax: 12 },
  ];
  const hist = [
    { id: occurrenceLogId(past, 'pe1', 'ex'), sessionId: past, name: 'Cable Row', exerciseId: 'ex', at: '2026-12-01T10:00:00Z', prescription: { sets: 1, repMin: 4, repMax: 6 }, sets: [{ set_number: 1, weight: 80, reps: 5 }] },
    { id: occurrenceLogId(past, 'pe2', 'ex'), sessionId: past, name: 'Cable Row', exerciseId: 'ex', at: '2026-12-01T10:00:00Z', prescription: { sets: 2, repMin: 8, repMax: 12 }, sets: [{ set_number: 1, weight: 60, reps: 10 }, { set_number: 2, weight: 60, reps: 9 }] },
  ];
  const [heavy, back] = summarize(plan, hist, 'lb');
  assert.equal(heavy.target.weight, 80); assert.deepEqual(heavy.target.repsBySet, [6]);
  assert.equal(back.target.weight, 60); assert.deepEqual(back.target.repsBySet, [10, 10]);
  assert.deepEqual(heavy.last?.map(s => `${s.weight}x${s.reps}`), ['80x5']);
  assert.deepEqual(back.last?.map(s => `${s.weight}x${s.reps}`), ['60x10', '60x9']);
});
test('Home: a lift that is NOT repeated behaves exactly as before (all its history pools)', () => {
  const plan = [{ id: 'pe1', name: 'Bench', exerciseId: 'b', sets: 3, repMin: 8, repMax: 10 }];
  const hist = [{ id: 'x', sessionId: 'tue', planExerciseId: 'other-day', name: 'Bench', exerciseId: 'b', at: '2026-12-01T10:00:00Z', prescription: { sets: 3, repMin: 8, repMax: 10 }, sets: [1, 2, 3].map(n => ({ set_number: n, weight: 100, reps: 10 })) }];
  assert.equal(summarize(plan, hist, 'lb')[0].target.weight, 105);
});

test('export CSV: timed and assisted sets say what their numbers mean (appended columns)', () => {
  const sess = { id: 'T', completed_at: '2026-12-10T08:59:00Z', session_date: '2026-12-10', day_name: 'Core', is_deload: false, exercise_logs: [
    { id: 'P', exercise_name: 'Plank', exercise_id: 'plank', exercise_sets: [{ id: 'p1', set_number: 1, weight: 0, reps: 40, set_type: 'working' }] },
    { id: 'A', exercise_name: 'Assisted Pull-up', exercise_id: 'apu', exercise_sets: [{ id: 'a1', set_number: 1, weight: 40, reps: 8, set_type: 'working' }] },
  ] };
  const rows = setsCsv({ sessions: [sess], exercise_tracking: { plank: { tracking_type: 'duration' }, apu: { tracking_type: 'assisted_reps' } } }).trim().split('\n').slice(1).map(r => r.split(','));
  assert.deepEqual(rows.map(r => r.slice(-2)), [['seconds', 'bodyweight'], ['reps', 'assistance']]);
});
