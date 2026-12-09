// Effort check-ins: which exercises get the optional "How challenging was that?" question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickCheckIns, reasonFor, recentlySwappedIn, workoutsSinceAsked, MAX_CHECKINS, type CheckInCandidate } from '../app/lib/effortCheckIns.ts';
import { recommend, buildProfile } from '../app/lib/engine/index.ts';
import type { PastSession, Prescription } from '../app/lib/engine/types.ts';

const rx: Prescription = { sets: 3, repMin: 8, repMax: 12 };
let d = 1;
const done = (w: number, reps: number[], p: Prescription = rx): PastSession =>
  ({ at: `2026-11-${String(d++).padStart(2, '0')}T18:00:00Z`, sets: reps.map(r => ({ weight: w, reps: r })), prescription: p });
const ex = (id: string, history: PastSession[] = [done(100, [10, 10, 10])], extra: Partial<CheckInCandidate> = {}): CheckInCandidate =>
  ({ id, key: id, rx, history, ...extra });
const plain = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ex(id, [done(100, [10, 10, 10]), done(100, [11, 10, 10])]));

test('never more than two per workout by default, and none when max is 0', () => {
  assert.equal(MAX_CHECKINS, 2);
  for (const sid of ['s1', 's2', 's3', 's4']) assert.equal(pickCheckIns(sid, plain).length, 2);
  assert.deepEqual(pickCheckIns('s1', plain, 0), []);
  assert.equal(pickCheckIns('s1', plain.slice(0, 1)).length, 1);
});

test('deterministic: same workout and data give the same picks, in any input order', () => {
  const a = pickCheckIns('session-42', plain);
  assert.deepEqual(pickCheckIns('session-42', [...plain].reverse()), a);
  assert.deepEqual(pickCheckIns('session-42', plain), a);
});

test('rotation: when nothing stands out, different workouts ask about different exercises', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) for (const p of pickCheckIns(`s${i}`, plain)) seen.add(p.id);
  assert.ok(seen.size >= 5, `only ${[...seen]} were ever asked`);
});

test('rotation: an exercise asked recently waits; the longest-unasked goes first', () => {
  const asked = (id: string, at: string | null) => ex(id, [done(100, [10, 10, 10]), done(100, [10, 10, 10]), done(100, [10, 10, 10])], { lastAskedAt: at });
  const cands = [asked('recent', '2026-12-31T00:00:00Z'), asked('never', null), asked('old', '2026-01-01T00:00:00Z'), asked('recent2', '2026-12-31T00:00:00Z')];
  const ids = pickCheckIns('x', cands).map(p => p.id).sort();
  assert.deepEqual(ids, ['never', 'old']);
  assert.equal(workoutsSinceAsked(cands[0]), 0);
});

test('priority: new exercise, then a recent swap, then repeated below-target, then rotation', () => {
  const fresh = ex('new', []);
  const swapped = ex('swap', undefined, { swapped: true });
  const below = ex('below', [done(100, [7, 7, 6]), done(100, [7, 6, 6])]);
  assert.equal(reasonFor(fresh), 'new');
  assert.equal(reasonFor(swapped), 'swapped');
  assert.equal(reasonFor(below), 'below_target');
  assert.deepEqual(pickCheckIns('s', [...plain, below, swapped, fresh]).map(p => p.reason), ['new', 'swapped']);
  assert.deepEqual(pickCheckIns('s', [...plain, below, swapped]).map(p => p.reason), ['swapped', 'below_target']);
});

test('below target needs two workouts in a row, each judged by its own range; not re-asked right after', () => {
  assert.equal(reasonFor(ex('once', [done(100, [10, 10, 10]), done(100, [7, 7, 7])])), 'rotation');
  const sat = { sets: 3, repMin: 6, repMax: 10 };
  assert.equal(reasonFor(ex('ownRange', [done(100, [7, 7, 7], sat), done(100, [7, 7, 7], sat)])), 'rotation');
  const below = [done(100, [7, 7, 6]), done(100, [7, 6, 6])];
  assert.equal(reasonFor(ex('justAsked', below, { lastAskedAt: '2026-12-31T00:00:00Z' })), 'rotation');
});

test('deloads and empty history count as new; exercises with no planned sets are never asked', () => {
  assert.equal(reasonFor(ex('dl', [{ ...done(100, [10, 10, 10]), isDeload: true }])), 'new');
  assert.deepEqual(pickCheckIns('s', [{ ...ex('zero', []), rx: { sets: 0, repMin: 8, repMax: 12 } }]), []);
});

test('recent plan swaps: only swaps into an exercise within 14 days', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const ev = [
    { kind: 'swap', payload: { to: { id: 'lib-1', name: 'A' } }, created_at: '2026-12-01T00:00:00Z' },
    { kind: 'swap', payload: { to: { id: 'lib-2', name: 'B' } }, created_at: '2026-11-01T00:00:00Z' },
    { kind: 'skip', payload: { to: { id: 'lib-3' } }, created_at: '2026-12-08T00:00:00Z' },
    { kind: 'swap', payload: { to: { id: null, name: 'Custom' } }, created_at: '2026-12-08T00:00:00Z' },
  ];
  assert.deepEqual([...recentlySwappedIn(ev, now)], ['lib-1']);
  assert.equal(recentlySwappedIn([], now).size, 0);
});

test('effort answers never change a target: the engine has no effort input', () => {
  const p = buildProfile({ equipment: 'Barbell', tracking: 'weight_reps' }, 'lb');
  const h = [done(100, [10, 10, 9])];
  const a = recommend(h, rx, p);
  const withEffort = recommend(h.map(s => ({ ...s, effort: 'easy' }) as PastSession), rx, p);
  assert.deepEqual(withEffort, a);
});
