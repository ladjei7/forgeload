// SCI-02: the same lift done for different reps on different days keeps a target for each job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveHistory, type LiveRow } from '../app/lib/liveHistory.ts';
import { recommend, buildProfile, headline } from '../app/lib/engine/index.ts';
import { summarize } from '../app/lib/homeSummary.ts';
import { occurrenceLogId } from '../app/lib/occurrence.ts';

type Slot = { id: string; lo: number; hi: number; w: number; reps: number[] };
const machine = buildProfile({ tracking: 'weight_reps', equipment: 'Machine', mechanic: 'compound' }, 'lb');
let n = 0;
const log = (s: Slot, date: string, over: Partial<LiveRow> = {}): LiveRow => { const i = String(++n).padStart(5, '0'); return { id: `l${i}`, workout_session_id: `s${i}`, plan_exercise_id: s.id, exercise_name: 'Leg Press', exercise_id: 'lp',
  target_sets: 3, target_rep_min: s.lo, target_rep_max: s.hi, workout_sessions: { completed_at: `${date}T18:00:00Z`, is_deload: false }, exercise_sets: s.reps.map((r, k) => ({ set_number: k + 1, reps: r, weight: s.w })), ...over }; };
const block = (s: Pick<Slot, 'id' | 'lo' | 'hi'>, name = 'Leg Press', id: string | null = 'lp') => ({ id: s.id, exercise_name: name, exercise_id: id, rep_min: s.lo, rep_max: s.hi });
const target = (s: Pick<Slot, 'id' | 'lo' | 'hi'>, rows: LiveRow[], profile = machine) => recommend(liveHistory([block(s)], rows, profile.unit).sessions[s.id], { sets: 3, repMin: s.lo, repMax: s.hi }, profile);
const home = (s: Pick<Slot, 'id' | 'lo' | 'hi'>, rows: LiveRow[]) => summarize([{ id: s.id, name: 'Leg Press', exerciseId: 'lp', sets: 3, repMin: s.lo, repMax: s.hi }],
  rows.map(r => ({ id: r.id, sessionId: r.workout_session_id, planExerciseId: r.plan_exercise_id, name: r.exercise_name, exerciseId: r.exercise_id, at: (r.workout_sessions as { completed_at: string }).completed_at, is_deload: (r.workout_sessions as { is_deload: boolean }).is_deload, sets: r.exercise_sets!, prescription: { sets: 3, repMin: r.target_rep_min!, repMax: r.target_rep_max! } })), 'lb', () => machine)[0];
const DATES = ['2026-01-06', '2026-01-09', '2026-01-13', '2026-01-16', '2026-01-20', '2026-01-23', '2026-01-27', '2026-01-30'];
const A8: Slot = { id: 'pA', lo: 8, hi: 12, w: 140, reps: [12, 12, 12] }, B8: Slot = { id: 'pB', lo: 4, hi: 6, w: 180, reps: [6, 6, 6] };

test('P08: four weeks of Leg Press 8-12 and 4-6: each day gets its own number from its own last workout, on Home and Train', () => {
  const rows: LiveRow[] = [], seen: string[] = [];
  DATES.forEach((d, i) => { const s = i % 2 ? B8 : A8; const t = target(s, rows), h = home(s, rows).target; assert.deepEqual([h.action, h.weight, h.repsBySet, h.basedOn], [t.action, t.weight, t.repsBySet, t.basedOn], `Home and Train agree on ${d}`);
    seen.push(`${d} ${t.action} ${t.weight ?? '-'} ${t.repsBySet?.join('/') ?? '-'} from ${t.basedOn?.at.slice(0, 10) ?? '-'}`); rows.push(log(s, d)); });
  assert.deepEqual(seen, ['2026-01-06 start - 12/12/12 from -', '2026-01-09 review - - from 2026-01-06',
    '2026-01-13 add_weight 150 8/8/8 from 2026-01-06', '2026-01-16 add_weight 190 4/4/4 from 2026-01-09', '2026-01-20 add_weight 150 8/8/8 from 2026-01-13',
    '2026-01-23 add_weight 190 4/4/4 from 2026-01-16', '2026-01-27 add_weight 150 8/8/8 from 2026-01-20', '2026-01-30 add_weight 190 4/4/4 from 2026-01-23']);
  const t = target(A8, rows); assert.equal(headline(t, 'lb'), '150 lb × 8, 8, 8'); assert.ok(t.details.some(d => /Last time \(Jan 27\): 140 lb × 12, 12, 12/.test(d))); assert.ok(t.details.some(d => /Your Jan 30 workout did this for 4-6 reps, a different job/.test(d)));
});
test('P08: the first time at the second range asks, and says why without claiming the range changed', () => {
  const t = target(B8, [log(A8, DATES[0])]); assert.equal(t.action, 'review'); assert.equal(t.weight, null); assert.match(t.short, /^First time at 4-6 here/); assert.match(t.reason, /8-12 in another workout \(Jan 6\)/); assert.doesNotMatch(t.reason, /range changed/);
});
test('P19: overlapping ranges: A builds on A, B builds on B at its own weight', () => {
  const A: Slot = { id: 'pA', lo: 6, hi: 10, w: 90, reps: [10, 10, 10] }, B: Slot = { id: 'pB', lo: 8, hi: 12, w: 70, reps: [10, 9, 8] };
  const rows = [log(A, DATES[0]), log(B, DATES[1])];
  const a2 = target(A, rows), b2 = target(B, [...rows, log(A, DATES[2])]);
  assert.deepEqual([a2.weight, a2.repsBySet, a2.basedOn!.at.slice(0, 10)], [100, [6, 6, 6], DATES[0]]); assert.deepEqual([b2.weight, b2.repsBySet, b2.basedOn!.at.slice(0, 10)], [70, [10, 9, 9], DATES[1]]);
  const b1 = target(B, rows.slice(0, 1)); assert.equal(b1.weight, 90, 'nothing of its own yet: the overlapping range is a start, as before'); assert.ok(b1.details.some(d => /another workout, at 6-10/.test(d)));
  const live = liveHistory([block(B)], [...rows, log(A, DATES[2])], 'lb'); assert.deepEqual(live.prev.pB!.map(p => [p.weight, p.reps]), [[70, 10], [70, 9], [70, 8]], '"Last time" shows the same workout');
});
test('the same range on several days still shares one history (a beginner benching three times a week moves up every visit)', () => {
  const s = (id: string, w: number, reps: number[]): Slot => ({ id, lo: 6, hi: 10, w, reps });
  const t = target({ id: 'c', lo: 6, hi: 10 }, [log(s('a', 95, [10, 10, 10]), DATES[0]), log(s('b', 105, [8, 7, 7]), DATES[1])]); assert.deepEqual([t.weight, t.repsBySet], [105, [8, 8, 7]]);
});
test('a rebuilt plan (new blocks) keeps the lift moving: same range first, otherwise as before', () => {
  const old: Slot = { id: 'old', lo: 6, hi: 10, w: 100, reps: [8, 8, 7] }; assert.equal(target({ id: 'new', lo: 6, hi: 10 }, [log(old, DATES[0])]).weight, 100);
  assert.equal(target({ id: 'new', lo: 8, hi: 12 }, [log(old, DATES[0])]).weight, 100); assert.equal(target({ id: 'new', lo: 15, hi: 20 }, [log(old, DATES[0])]).action, 'review');
});
test('a real edit of this block to a range that does not overlap still asks, even with an older matching workout behind it', () => {
  const was = (lo: number, hi: number, w: number, d: string) => log({ id: 'pA', lo, hi, w, reps: [hi, hi, hi] }, d);
  const t = target({ id: 'pA', lo: 4, hi: 6 }, [was(8, 12, 140, DATES[0])]); assert.equal(t.action, 'review'); assert.match(t.short, /your range changed \(8-12 to 4-6\)/);
  assert.equal(target({ id: 'pA', lo: 4, hi: 6 }, [was(4, 6, 180, DATES[0]), was(8, 12, 140, DATES[1])]).action, 'review', 'no blind search of older sessions');
  assert.equal(target({ id: 'pA', lo: 8, hi: 10 }, [was(8, 12, 140, DATES[0])]).weight, 150, 'an overlapping edit carries over');
});
test('older logs: no block recorded but a range, no range at all, an unlinked name, and derived ids', () => {
  const loose = (s: Slot, d: string, over: Partial<LiveRow> = {}) => log(s, d, { plan_exercise_id: null, ...over });
  assert.equal(target(A8, [loose(A8, DATES[0]), loose(B8, DATES[1])]).weight, 150); assert.equal(target(B8, [loose(A8, DATES[0]), loose(B8, DATES[1]), loose(A8, DATES[2])]).weight, 190);
  assert.equal(target(A8, [loose(A8, DATES[0], { target_rep_min: null, target_rep_max: null, target_sets: null }), log(B8, DATES[1])]).weight, 150);
  assert.equal(target(A8, [loose(A8, DATES[0], { exercise_id: null, exercise_name: ' leg press' }), log(B8, DATES[1])]).weight, 150);
  const sid = '11111111-1111-4111-8111-111111111111', mine = loose({ ...A8, lo: 8, hi: 10, reps: [10, 10, 10] }, DATES[0], { id: occurrenceLogId(sid, 'pA', 'lp'), workout_session_id: sid }); assert.equal(target(A8, [mine, log(B8, DATES[1])]).basedOn!.at.slice(0, 10), DATES[0], 'the derived id says it is this block, at an earlier range');
});
test('the same lift twice in one workout: neither block reads the other, whatever the ranges', () => {
  const a: Slot = { id: 'b1', lo: 8, hi: 12, w: 140, reps: [12, 12, 12] }, b: Slot = { id: 'b2', lo: 8, hi: 12, w: 100, reps: [9, 9, 9] }, s = { workout_session_id: 'same' };
  const live = liveHistory([block(a), block(b)], [log(a, DATES[0], s), log(b, DATES[0], s), log(B8, DATES[1])], 'lb'); assert.deepEqual([live.sessions.b1[0].sets[0].weight, live.sessions.b2[0].sets[0].weight], [140, 100]);
});
test('more than six newer workouts of the other job in between: this block still finds its own', () => {
  const rows = [log(A8, '2025-12-01'), ...Array.from({ length: 12 }, (_, i) => log(B8, `2026-01-${String(i + 1).padStart(2, '0')}`))]; const t = target(A8, rows); assert.deepEqual([t.weight, t.basedOn!.at.slice(0, 10)], [150, '2025-12-01']);
});
test('deloads never count: neither as this block\'s last workout nor as the one passed over', () => {
  const deload = { workout_sessions: { completed_at: '2026-01-20T18:00:00Z', is_deload: true } };
  const t = target(A8, [log(A8, DATES[0]), log({ ...A8, w: 90 }, DATES[4], deload), log(B8, DATES[4], deload)]); assert.equal(t.weight, 150); assert.ok(!t.details.some(d => /different job/.test(d)));
  assert.equal(target(A8, [log(A8, DATES[0], { workout_sessions: { completed_at: '2026-01-06T18:00:00Z', is_deload: true } }), log({ ...B8, lo: 6, hi: 10, reps: [8, 8, 8] }, DATES[1])]).weight, 180, 'only a deload here: falls back to the overlapping job');
});
test('a mixed-weight last workout in this block still asks: no older session is used instead', () => {
  const mixed = log(A8, DATES[2], { exercise_sets: [[110, 5], [100, 8], [90, 10]].map(([w, r], k) => ({ set_number: k + 1, weight: w, reps: r })) }); assert.equal(target(A8, [log(A8, DATES[0]), log(B8, DATES[1]), mixed]).action, 'review');
});
test('unchanged rules: one rep on the weakest set, up a step at the top, lighter option after three misses, assistance, seconds, kg and own steps', () => {
  const bar = buildProfile({ equipment: 'Barbell', mechanic: 'compound' }, 'lb'), s = (w: number, reps: number[], lo = 8, hi = 10): Slot => ({ id: 'x', lo, hi, w, reps }); const x = { id: 'x', lo: 8, hi: 10 };
  const go = (rows: LiveRow[], p = bar, b = x) => { const t = target(b, rows, p); return [t.weight, t.repsBySet!.join('/')]; };
  assert.deepEqual(go([log(s(100, [8, 8, 8]), DATES[0])]), [100, '9/8/8']); assert.deepEqual(go([log(s(100, [10, 10, 10]), DATES[0])]), [105, '8/8/8']);
  assert.equal(target(x, DATES.slice(0, 3).map(d => log(s(100, [8, 7, 6]), d)), bar).alternative!.weight, 95);
  assert.deepEqual(go([log(s(40, [10, 10, 10]), DATES[0])], buildProfile({ tracking: 'assisted_reps', equipment: 'Machine' }, 'lb')), [30, '8/8/8']);
  assert.deepEqual(go([log(s(0, [40, 35, 35], 30, 60), DATES[0])], buildProfile({ tracking: 'duration' }, 'lb'), { id: 'x', lo: 30, hi: 60 }), [0, '40/40/35']);
  assert.deepEqual(go([log(s(100, [10, 10, 10]), DATES[0])], buildProfile({ equipment: 'Barbell' }, 'lb', { weightStepLb: 2.5 })), [102.5, '8/8/8']); assert.equal(go([log(s(220.46, [10, 10, 10]), DATES[0])], buildProfile({ equipment: 'Barbell' }, 'kg'))[0], 102.5);
});
