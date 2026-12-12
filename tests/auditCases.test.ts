// The audit's 40 progression cases (tests/fixtures/progression-cases.csv, from the independent launch audit),
// run through BOTH production adapters: Home's summarize() and the Train path (lib/liveHistory + engine), with the
// history delivered in different orders. Expected values are the audit's, unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarize, toLiveRows, type HistEntry, type PlanExLite } from '../app/lib/homeSummary.ts';
import { liveHistory } from '../app/lib/liveHistory.ts';
import { recommend, buildProfile, type Recommendation } from '../app/lib/engine/index.ts';
import { toLb, type Unit } from '../app/lib/units.ts';

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

type Case = { id: string; name: string; raw: string; rx: string; unit: Unit; options: string; expected: string; auditActual: string };
const cases: Case[] = parseCsv(readFileSync(new URL('./fixtures/progression-cases.csv', import.meta.url), 'utf8'))
  .map(r => ({ id: r.id, name: r.name, raw: r.raw, rx: r.rx, unit: r.unit as Unit, options: r.options, expected: r.expected, auditActual: r.actual }));

/** "3 × 8–10" / "3 × 20–30 s" */
const rxOf = (s: string) => { const m = s.match(/(\d+)\s*×\s*(\d+)\s*[–-]\s*(\d+)/)!; return { sets: +m[1], repMin: +m[2], repMax: +m[3] }; };
const opts = (s: string) => Object.fromEntries(s.split(/\s+/).filter(Boolean).map(kv => kv.split('=') as [string, string]));

/** Sessions oldest first ("/"), set groups (";"), "WxR,R@kind". Weights in the case's unit, stored as pounds. */
function history(c: Case, exerciseId: string | null): HistEntry[] {
  if (c.raw === 'None') return [];
  const o = opts(c.options);
  const old = o.old ? o.old.split('-').map(Number) : null;
  const rx = rxOf(c.rx);
  return c.raw.split('/').map((sess, i) => ({
    id: `log-${c.id}-${i}`, sessionId: `sess-${c.id}-${String(i).padStart(2, '0')}`, name: 'Lift', exerciseId,
    at: `2026-10-${String(i + 1).padStart(2, '0')}T18:00:00.000Z`, is_deload: o.del !== undefined && +o.del === i,
    prescription: old ? { sets: rx.sets, repMin: old[0], repMax: old[1] } : { ...rx },
    sets: sess ? sess.split(';').flatMap(g => {
      const [body, tag] = g.split('@'); const [w, reps] = body.split('x');
      return reps.split(',').map(r => ({ weight: toLb(+w, c.unit), reps: +r,
        set_type: tag === 'warmup' || tag === 'drop' || tag === 'failure' || tag === 'top' || tag === 'backoff' ? tag : 'working',
        skipped: tag === 'skip', rir: tag === 'rir0' ? 0 : null }));
    }).map((s, k) => ({ ...s, set_number: k + 1 })) : [],
  }));
}

function profileFor(c: Case) {
  const o = opts(c.options);
  const tracking = o.tr ?? (o.timed ? 'duration' : 'weight_reps');
  return buildProfile({ tracking, equipment: o.eq ?? null }, c.unit, o.step ? { weightStepLb: toLb(+o.step, c.unit) } : null);
}

const fmt = (r: Recommendation) => `${r.action}:${r.weight ?? '_'}:${r.repsBySet?.join(',') ?? '_'}${r.alternative ? `:${r.alternative.weight}` : ''}`;
const fmtExpected = (e: string) => e; // same notation as the audit file

function home(c: Case): Recommendation {
  const exId = opts(c.options).custom ? null : 'ex-1';
  const plan: PlanExLite[] = [{ id: 'pe-1', name: 'Lift', exerciseId: exId, ...rxOf(c.rx) }];
  return summarize(plan, history(c, exId), c.unit, () => profileFor(c))[0].target; // newest history last, as delivered
}

function train(c: Case, order: 'oldest' | 'newest'): Recommendation {
  const exId = opts(c.options).custom ? null : 'ex-1';
  const block = { id: 'pe-1', exercise_name: 'Lift', exercise_id: exId };
  const rows = toLiveRows(history(c, exId));
  const live = liveHistory([block], order === 'oldest' ? rows : [...rows].reverse(), c.unit); // the order rows arrive in never matters
  return recommend(live.sessions['pe-1'] ?? [], rxOf(c.rx), profileFor(c));
}

test('the audit file has its 40 cases', () => assert.equal(cases.length, 40));

// Owner decisions that deliberately depart from the audit's expected column (the audit file itself is kept as delivered).
//  4: targets run high to low (2026-12-11): 100 × 8, 8, 9 still adds the rep to the weakest set, now 9, 9, 8.
const DECIDED: Record<string, string> = { '4': 'add_reps:100:9,9,8' };
const expectedOf = (c: Case) => DECIDED[c.id] ?? fmtExpected(c.expected);

for (const c of cases) {
  test(`case ${c.id} ${c.name}: Home and Train both give ${DECIDED[c.id] ?? c.expected}`, () => {
    const h = fmt(home(c)), t1 = fmt(train(c, 'oldest')), t2 = fmt(train(c, 'newest'));
    assert.equal(h, expectedOf(c), `Home: ${h}`);
    assert.equal(t1, expectedOf(c), `Train: ${t1}`);
    assert.equal(t2, t1, 'Train result independent of delivery order');
  });
}

test('exactly two targets changed from the audit run: the 0.1 kg custom step and high-to-low order', () => {
  const changed = cases.filter(c => fmt(home(c)) !== c.auditActual).map(c => `${c.id}: ${c.auditActual} -> ${fmt(home(c))}`);
  assert.deepEqual(changed, ['4: add_reps:100:9,8,9 -> add_reps:100:9,9,8', '31: add_weight:20:8,8,8 -> add_weight:20.1:8,8,8']);
});

test('timed and assisted explanations use the real measure and the change actually applied', () => {
  const weightedHold = home(cases.find(c => c.id === '33')!);
  assert.match(weightedHold.reason, /hold a little longer than 30 seconds/); assert.doesNotMatch(weightedHold.reason, /times/);
  const floor = home(cases.find(c => c.id === '25')!); // 5 lb of assistance, 10 lb step: only 5 lb can come off
  assert.match(floor.reason, /no assistance \(5 lb less\)/); assert.doesNotMatch(floor.reason, /10 lb less/);
  assert.match(floor.short, /without assistance/);
  const assisted = home(cases.find(c => c.id === '24')!);
  assert.match(assisted.reason, /Use 40 lb of assistance \(10 lb less\)/);
});
