// FL-01: each exercise occurrence in a workout keeps its own log, sets, prescription and effort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha1Hex, uuidV5, occurrenceLogId, identityOf, assignLogs, placeSets, historyForBlock, blockOfLog, siblingsOf, prescriptionText, type Occ, type SavedLog } from '../app/lib/occurrence.ts';

const S = '41f3701f-213a-4850-986a-1cf00dd14ad0';
const row1: Occ = { id: 'pe-1', exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable' };
const row2: Occ = { id: 'pe-2', exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable' };
const press: Occ = { id: 'pe-3', exercise_name: 'Machine Chest Press', exercise_id: 'ex-press' };
const log = (id: string, o: Partial<SavedLog> & { exercise_name: string }): SavedLog => ({ id, exercise_id: null, setCount: 1, ...o });

test('sha1 matches Node for empty, short, multi-block and unicode input', () => {
  for (const s of ['', 'abc', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(200), 'Fly – Pec Deck ✓']) assert.equal(sha1Hex(s), createHash('sha1').update(s).digest('hex'), s);
});
test('uuidV5 is a well-formed version-5 UUID, matching the RFC 4122 example', () => {
  // RFC 4122 appendix / Python uuid.uuid5(NAMESPACE_DNS, 'python.org')
  assert.equal(uuidV5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '886313e1-3b8a-5372-9b90-0c9aee199e5d');
  assert.match(occurrenceLogId(S, 'pe-1', 'ex-cable'), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
test('two blocks of the same lift in one workout get different, stable log ids', () => {
  const a = occurrenceLogId(S, row1.id, identityOf(row1)), b = occurrenceLogId(S, row2.id, identityOf(row2));
  assert.notEqual(a, b);
  assert.equal(occurrenceLogId(S, row1.id, identityOf(row1)), a, 'same inputs on another device or after reload');
  assert.notEqual(occurrenceLogId('other-session', row1.id, identityOf(row1)), a, 'a different workout');
});
test('identity: library id survives a rename; named-only uses the normalized name', () => {
  assert.equal(identityOf({ exercise_id: 'ex-cable', exercise_name: 'Renamed Row' }), identityOf(row1));
  assert.equal(identityOf({ exercise_id: null, exercise_name: '  My Row ' }), 'name:my row');
  assert.equal(identityOf({ exercise_id: null, exercise_name: 'MY ROW' }), identityOf({ exercise_id: null, exercise_name: 'my row' }));
});
test('a today-only swap gets its own log; swapping back returns to the original log', () => {
  const swapped = { ...row1, exercise_name: 'Dumbbell Row', exercise_id: 'ex-db' };
  const orig = occurrenceLogId(S, row1.id, identityOf(row1)), sw = occurrenceLogId(S, swapped.id, identityOf(swapped));
  assert.notEqual(orig, sw);
  const { byOcc, unassigned } = assignLogs(S, [swapped, row2], [
    log(orig, { exercise_name: row1.exercise_name, exercise_id: 'ex-cable', setCount: 1 }),
    log(sw, { exercise_name: 'Dumbbell Row', exercise_id: 'ex-db' }),
  ]);
  assert.equal(byOcc[swapped.id], sw);
  assert.deepEqual(unassigned, [{ logId: orig, reason: 'not_in_workout' }], 'sets done before the swap stay visible, filed under the original lift');
});

test('assignLogs: derived ids map each block to its own log (the FL-01 scenario)', () => {
  const a = occurrenceLogId(S, row1.id, identityOf(row1)), b = occurrenceLogId(S, row2.id, identityOf(row2));
  const { byOcc, unassigned } = assignLogs(S, [row1, row2, press], [log(b, { exercise_name: row2.exercise_name, exercise_id: 'ex-cable', setCount: 2 }), log(a, { exercise_name: row1.exercise_name, exercise_id: 'ex-cable' })]);
  assert.deepEqual(byOcc, { 'pe-1': a, 'pe-2': b });
  assert.deepEqual(unassigned, []);
});
test('assignLogs: migration-023 column attributes a log whose derived inputs changed', () => {
  const { byOcc } = assignLogs(S, [row1, row2], [log('random-1', { exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable', plan_exercise_id: 'pe-2' })]);
  assert.deepEqual(byOcc, { 'pe-2': 'random-1' });
});
test('assignLogs: an unambiguous legacy log (workout started before this version) is adopted', () => {
  const { byOcc, unassigned } = assignLogs(S, [row1, press], [log('legacy-press', { exercise_name: 'Machine Chest Press', exercise_id: 'ex-press', setCount: 3 })]);
  assert.deepEqual(byOcc, { 'pe-3': 'legacy-press' });
  assert.deepEqual(unassigned, []);
});
test('assignLogs: legacy name-only log adopted by name when unambiguous (custom exercise)', () => {
  const custom: Occ = { id: 'pe-9', exercise_name: 'My Landmine Row', exercise_id: null };
  assert.deepEqual(assignLogs(S, [custom], [log('L', { exercise_name: 'my landmine row ' })]).byOcc, { 'pe-9': 'L' });
});
test('assignLogs: a legacy log shared by two blocks of the same lift is NOT guessed into either', () => {
  const { byOcc, unassigned } = assignLogs(S, [row1, row2], [log('legacy-shared', { exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable', setCount: 2 })]);
  assert.deepEqual(byOcc, {});
  assert.deepEqual(unassigned, [{ logId: 'legacy-shared', reason: 'ambiguous' }]);
});
test('assignLogs: two legacy logs with one identity are ambiguous too', () => {
  const r = assignLogs(S, [row1], [log('L1', { exercise_name: row1.exercise_name, exercise_id: 'ex-cable' }), log('L2', { exercise_name: row1.exercise_name, exercise_id: 'ex-cable' })]);
  assert.deepEqual(r.byOcc, {});
  assert.deepEqual(r.unassigned.map(u => u.reason), ['ambiguous', 'ambiguous']);
});
test('assignLogs: a log for an exercise no longer in the workout stays visible; empty ones are ignored', () => {
  const r = assignLogs(S, [press], [log('gone', { exercise_name: 'Deleted Lift', setCount: 2 }), log('empty', { exercise_name: 'Other', setCount: 0 })]);
  assert.deepEqual(r.unassigned, [{ logId: 'gone', reason: 'not_in_workout' }]);
});

test('placeSets: rows follow set numbers; never overwrites a duplicate or drops a set', () => {
  const sets = [{ id: 'b', set_number: 1, w: 60 }, { id: 'a', set_number: 1, w: 80 }, { id: 'c', set_number: 2, w: 60 }];
  const rows = placeSets(sets, 2);
  assert.deepEqual(rows.map(r => r?.id ?? null), ['a', 'c', 'b']);
  assert.equal(rows.filter(Boolean).length, 3);
});
test('placeSets: gaps keep their empty row; more sets than planned add rows', () => {
  assert.deepEqual(placeSets([{ id: 'x', set_number: 3 }], 2).map(r => r?.id ?? null), [null, null, 'x']);
  assert.deepEqual(placeSets([{ id: 'x', set_number: 1 }], 3).map(r => r?.id ?? null), ['x', null, null]);
  assert.deepEqual(placeSets([{ id: 'z', set_number: 0 }], 1).map(r => r?.id ?? null), [null, 'z'], 'a nonsensical number is still shown');
});

test('history: each block of a repeated lift learns from its own past block, other lifts unaffected', () => {
  const past = 'past-session';
  const p1 = { id: occurrenceLogId(past, row1.id, 'ex-cable'), workout_session_id: past, exercise_name: row1.exercise_name, exercise_id: 'ex-cable', tag: 'heavy' };
  const p2 = { id: occurrenceLogId(past, row2.id, 'ex-cable'), workout_session_id: past, exercise_name: row1.exercise_name, exercise_id: 'ex-cable', tag: 'backoff' };
  const otherDay = { id: 'x', workout_session_id: 'tuesday', plan_exercise_id: 'pe-tuesday', exercise_name: row1.exercise_name, exercise_id: 'ex-cable', tag: 'tuesday' };
  const legacy = { id: 'old', workout_session_id: 'older', exercise_name: row1.exercise_name, exercise_id: 'ex-cable', tag: 'legacy' };
  const occs = [row1, row2, press];
  assert.deepEqual(historyForBlock(row1, occs, [p1, p2, otherDay, legacy]).map(l => l.tag), ['heavy', 'tuesday', 'legacy']);
  assert.deepEqual(historyForBlock(row2, occs, [p1, p2, otherDay, legacy]).map(l => l.tag), ['backoff', 'tuesday', 'legacy']);
  const pressLogs = [{ id: 'pp', exercise_name: 'Machine Chest Press', exercise_id: 'ex-press', tag: 'press' }];
  assert.equal(historyForBlock(press, occs, pressLogs), pressLogs, 'no sibling: identical list, no filtering at all');
});
test('history: the 023 column attributes logs too', () => {
  const l = { plan_exercise_id: 'pe-2', exercise_name: row1.exercise_name, exercise_id: 'ex-cable' };
  assert.equal(blockOfLog(l, [row1, row2]), 'pe-2');
  assert.deepEqual(historyForBlock(row1, [row1, row2], [l]), []);
  assert.deepEqual(siblingsOf(row1, [row1, row2, press]).map(o => o.id), ['pe-2']);
});
test('prescription text', () => {
  assert.equal(prescriptionText(1, 4, 6), '1 set · 4-6 reps');
  assert.equal(prescriptionText(2, 8, 12), '2 sets · 8-12 reps');
  assert.equal(prescriptionText(3, 30, 30, 'seconds'), '3 sets · 30 seconds');
  assert.equal(prescriptionText(null, null, null), '');
});
