import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unloggable, unloggableReason, LOGGABLE_TRACKING } from '../app/lib/measure.ts';

// UX-14: Train never logs a type it can't represent as weight × reps.
test('every type Train can log is loggable; no type (older custom lifts) stays loggable', () => {
  for (const t of ['weight_reps', 'bodyweight_reps', 'added_weight_reps', 'assisted_reps', 'duration', 'weight_duration']) assert.equal(unloggable(t), false, t);
  assert.equal(unloggable(null), false);
  assert.equal(unloggable(undefined), false);
  assert.equal(LOGGABLE_TRACKING.size, 6);
});
test('distance_duration and unknown types are not loggable, with a reason to show', () => {
  assert.equal(unloggable('distance_duration'), true);
  assert.equal(unloggable('calories'), true);
  assert.equal(unloggableReason('distance_duration'), 'distance and time');
  assert.match(unloggableReason('calories'), /"calories"/);
});
