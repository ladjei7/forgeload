import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveHistory, newestFirst, sameExercise, identityFilter, bestSoFar, type LiveRow } from '../app/lib/liveHistory.ts';
import { summarize } from '../app/lib/homeSummary.ts';
import { recommend, buildProfile } from '../app/lib/engine/index.ts';

const row = (i: number, at: string, w: number, reps: number[], over: Partial<LiveRow> = {}): LiveRow => ({
  id: `log-${String(i).padStart(5, '0')}`, workout_session_id: `s-${String(i).padStart(5, '0')}`, exercise_name: 'Bench Press', exercise_id: 'bench',
  target_sets: 3, target_rep_min: 8, target_rep_max: 10, workout_sessions: { completed_at: at, is_deload: false },
  exercise_sets: reps.map((r, k) => ({ set_number: k + 1, reps: r, weight: w })), ...over });

test('identity: own id, or old unlinked logs with the same name; never another library exercise with that name', () => {
  const ex = { exercise_name: 'Bench Press', exercise_id: 'bench' };
  assert.ok(sameExercise(ex, { exercise_name: 'Renamed in plan', exercise_id: 'bench' }));
  assert.ok(sameExercise(ex, { exercise_name: ' bench press ', exercise_id: null }));
  assert.ok(!sameExercise(ex, { exercise_name: 'Bench Press', exercise_id: 'other-bench' }));
  assert.ok(sameExercise({ exercise_name: 'My Row', exercise_id: null }, { exercise_name: 'my row', exercise_id: 'lib-row' }));
  assert.ok(!sameExercise({ exercise_name: 'My Row', exercise_id: null }, { exercise_name: 'My Rows', exercise_id: null }));
});

test('database filter: id first, unlinked logs by name; names quoted so commas and quotes are safe', () => {
  assert.equal(identityFilter({ exercise_name: 'Bench Press', exercise_id: 'b1' }), 'exercise_id.eq.b1,and(exercise_id.is.null,exercise_name.ilike."Bench Press")');
  assert.equal(identityFilter({ exercise_name: ' Row, "wide" ', exercise_id: null }), 'exercise_name.ilike."Row, \\"wide\\""');
});

test('newest first with fixed tie-breaks, duplicates once, unfinished workouts left out', () => {
  const same = '2026-11-01T10:00:00Z';
  const rows = [row(1, same, 100, [8]), row(3, same, 100, [8]), row(2, same, 100, [8]), row(3, same, 100, [8]), row(4, '', 100, [8], { workout_sessions: { completed_at: null } })];
  assert.deepEqual(newestFirst(rows).map(r => r.id), ['log-00003', 'log-00002', 'log-00001']);
  assert.deepEqual(newestFirst([...rows].reverse()).map(r => r.id), ['log-00003', 'log-00002', 'log-00001']);
});

test('1,001 matching logs over 501 workouts, delivered oldest first: the newest drives Home and Train alike', () => {
  // Old sessions at 100 lb; the newest workout at 205 lb x 10,10,10 (the audit: 105 at Home's cap, 155 at Train's).
  const rows: LiveRow[] = [];
  for (let i = 0; i < 1001; i++) {
    const sess = Math.floor(i / 2); // two logs per workout for most of them (501 workouts)
    const at = new Date(Date.UTC(2024, 0, 1) + sess * 864e5).toISOString();
    rows.push(row(i, at, sess === 500 ? 205 : 100 + Math.floor(sess / 10), [10, 10, 10], { workout_session_id: `s-${String(sess).padStart(5, '0')}` }));
  }
  const block = { id: 'pe', exercise_name: 'Bench Press', exercise_id: 'bench' };
  const live = liveHistory([block], rows, 'lb');
  const train = recommend(live.sessions.pe, { sets: 3, repMin: 8, repMax: 10 }, buildProfile(null, 'lb'));
  const home = summarize([{ id: 'pe', name: 'Bench Press', exerciseId: 'bench', sets: 3, repMin: 8, repMax: 10 }],
    rows.map(r => ({ id: r.id, sessionId: r.workout_session_id, name: r.exercise_name, exerciseId: r.exercise_id, at: (r.workout_sessions as { completed_at: string }).completed_at,
      sets: r.exercise_sets!, prescription: { sets: 3, repMin: 8, repMax: 10 } })), 'lb')[0].target;
  assert.equal(train.weight, 210); assert.equal(home.weight, 210);
  assert.deepEqual(live.prev.pe, [{ reps: 10, weight: 205 }, { reps: 10, weight: 205 }, { reps: 10, weight: 205 }]);
});

test('previous = last non-deload workout with a counted set; warm-up-only days are skipped', () => {
  const live = liveHistory([{ id: 'pe', exercise_name: 'Bench Press', exercise_id: 'bench' }], [
    row(1, '2026-11-01T10:00:00Z', 100, [10, 9]),
    row(2, '2026-11-03T10:00:00Z', 60, [10], { exercise_sets: [{ set_number: 1, reps: 10, weight: 60, set_type: 'warmup' }] }),
    row(3, '2026-11-05T10:00:00Z', 80, [6], { workout_sessions: { completed_at: '2026-11-05T10:00:00Z', is_deload: true } }),
  ], 'lb');
  assert.deepEqual(live.prev.pe, [{ reps: 10, weight: 100 }, { reps: 9, weight: 100 }]);
});

test('best so far is measured the exercise\'s own way: more assistance is never better', () => {
  const pull = { id: 'pe', exercise_name: 'Assisted Pull-up', exercise_id: 'apu' };
  const rows = [row(1, '2026-11-01T10:00:00Z', 40, [8], { exercise_name: 'Assisted Pull-up', exercise_id: 'apu' }),
    row(2, '2026-11-03T10:00:00Z', 60, [8], { exercise_name: 'Assisted Pull-up', exercise_id: 'apu' })];
  assert.deepEqual(bestSoFar([pull], rows, () => 'assisted'), { apu: { weight: 40, reps: 8 } });
  assert.deepEqual(bestSoFar([pull], rows, () => 'load'), { apu: { weight: 60, reps: 8 } });
});
