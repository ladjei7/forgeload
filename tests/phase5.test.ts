import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVEL } from '../app/lib/comfort.ts';
import { TEMPLATES } from '../app/lib/templates.ts';
import { cuesFor } from '../app/lib/exerciseCues.ts';
import { restoreRest } from '../app/lib/restTimer.ts';
import { liveHistory, type LiveRow } from '../app/lib/liveHistory.ts';
import { recommend, buildProfile } from '../app/lib/engine/index.ts';

test('every exercise a starter plan can give (templates, comfort and injury swaps) has setup and form cues', () => {
  const names = new Set(Object.keys(LEVEL));
  for (const t of TEMPLATES) for (const d of t.days) for (const e of d.exercises) names.add(e[0]);
  const missing = [...names].filter(n => { const c = cuesFor(n); return !c || !c.setup.length || !c.steps.length; });
  assert.deepEqual(missing, []);
  assert.ok(names.size >= 40);
  // Library spellings of the same exercise find them too.
  for (const n of ['Cable Tricep Pushdown', 'Seated Leg Curl', 'Pull-Up', 'Assisted Pull-Up', ' leg press ']) assert.ok(cuesFor(n), n);
  assert.match(cuesFor('Assisted Pull-Up')!.setup[0], /assistance/);
  assert.equal(cuesFor('Zercher Good Morning'), null);
});

test('rest timer: a paused timer comes back after its old end time; a finished running one does not', () => {
  const now = 1_000_000;
  assert.deepEqual(restoreRest(JSON.stringify({ end: now - 600_000, total: 90, paused: 42 }), now), { end: now - 600_000, total: 90, paused: 42 });
  assert.deepEqual(restoreRest(JSON.stringify({ end: now + 30_000, total: 90 }), now), { end: now + 30_000, total: 90 });
  assert.equal(restoreRest(JSON.stringify({ end: now - 1, total: 90 }), now), null);
  assert.equal(restoreRest(JSON.stringify({ end: now - 1, total: 90, paused: 0 }), now), null);
  assert.equal(restoreRest('not json', now), null);
  assert.equal(restoreRest(JSON.stringify({ end: 'x', total: 90 }), now), null);
  assert.equal(restoreRest(null, now), null);
});

const row = (i: number, effort: string | null, rir: number | null): LiveRow => ({
  id: `l${i}`, workout_session_id: `s${i}`, exercise_name: 'Leg Press', exercise_id: 'lp', effort, target_sets: 3, target_rep_min: 8, target_rep_max: 12,
  workout_sessions: { completed_at: `2026-11-0${i}T18:00:00Z`, is_deload: false },
  exercise_sets: [10, 9, 8].map((r, k) => ({ set_number: k + 1, reps: r, weight: 200, rir })) });

test('effort answers and RIR never change the numbers: identical history, different answers, same target', () => {
  const block = { id: 'pe', exercise_name: 'Leg Press', exercise_id: 'lp' };
  const rx = { sets: 3, repMin: 8, repMax: 12 };
  const targets = [['easy', 4], ['very_hard', 0], [null, null], ['unsure', 2]].map(([e, rir]) => {
    const live = liveHistory([block], [row(1, e as string | null, rir as number | null), row(2, e as string | null, rir as number | null)], 'lb');
    const t = recommend(live.sessions.pe, rx, buildProfile({ tracking: 'weight_reps', equipment: 'Machine' }, 'lb'));
    return `${t.action}:${t.weight}:${t.repsBySet?.join(',')}`;
  });
  assert.equal(new Set(targets).size, 1, targets.join(' / '));
});

test('first time with an external load also offers a simple start-light path', () => {
  const t = recommend([], { sets: 3, repMin: 8, repMax: 10 }, buildProfile({ tracking: 'weight_reps', equipment: 'Machine' }, 'lb'));
  assert.equal(t.weight, null);
  assert.match(t.details[0], /Start with the lightest weight/);
});
