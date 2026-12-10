// Phase 2 (FL-05, FL-08, drafts): device data belongs to one account; the outbox never sends one account's work with
// another's login; a run in flight when the owner changes can't touch the new owner's queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adoptLegacy, clearDraftsOnSignOut, unclassifiedKeys, ownerKey, ACCOUNT, DEVICE_KEYS, type KV } from '../app/lib/deviceStore.ts';
import { createOutbox } from '../app/lib/outboxEngine.ts';
import type { Op } from '../app/lib/outbox.ts';

function memKV(init: Record<string, string> = {}): KV & { dump(): Record<string, string> } {
  const m = new Map(Object.entries(init));
  return {
    getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); },
    key: i => [...m.keys()][i] ?? null, get length() { return m.size; }, dump: () => Object.fromEntries(m),
  };
}

// ---------- device storage ----------

test('adoptLegacy: shared pre-update keys move under the first account; onboarding drafts are dropped, not adopted', () => {
  const kv = memKV({ 'fl-plan': 'P1', 'fl-unit': 'kg', 'fl-start': '{"injury":"knee"}', 'fl-change': '{}', 'fl-draft-S1': '{}', 'fl-swaps-S1': '{}',
    'fl-theme': 'light', 'fl-device-id': 'dev1', 'fl-outbox-uA': '[]' });
  const r = adoptLegacy(kv, 'uA');
  const d = kv.dump();
  assert.equal(d[ownerKey('uA', ACCOUNT.plan)], 'P1'); assert.equal(d[ownerKey('uA', ACCOUNT.unit)], 'kg');
  assert.ok(d[ownerKey('uA', ACCOUNT.draft('S1'))] && d[ownerKey('uA', ACCOUNT.swaps('S1'))]);
  assert.equal(d['fl-start'], undefined, 'injury draft is not carried into anyone');
  assert.equal(d[ownerKey('uA', ACCOUNT.start)], undefined);
  assert.equal(d['fl-theme'], 'light'); assert.equal(d['fl-device-id'], 'dev1'); assert.equal(d['fl-outbox-uA'], '[]');
  assert.deepEqual(r.dropped.sort(), ['fl-change', 'fl-start']);
  assert.deepEqual(unclassifiedKeys(kv), [], 'nothing left shared that is not meant to be');
  assert.deepEqual(adoptLegacy(kv, 'uB'), { adopted: [], dropped: [] }, 'a second account gets nothing: idempotent');
});
test('adoptLegacy never overwrites what the account already has', () => {
  const kv = memKV({ 'fl-plan': 'OLD', [ownerKey('uA', ACCOUNT.plan)]: 'NEW' });
  adoptLegacy(kv, 'uA');
  assert.equal(kv.getItem(ownerKey('uA', ACCOUNT.plan)), 'NEW');
  assert.equal(kv.getItem('fl-plan'), null);
});
test('adoptLegacy: notifications turned on before the update stay on for that person (consent carried over)', () => {
  const kv = memKV({ 'fl-push-refreshed': '123' });
  adoptLegacy(kv, 'uA');
  assert.equal(kv.getItem(ownerKey('uA', ACCOUNT.pushEnabled)), '1');
  assert.equal(kv.getItem('fl-push-bound'), 'uA');
});
test('sign-out clears on-screen drafts (onboarding with injury notes, typed sets, rest timer) and keeps account data', () => {
  const kv = memKV({
    [ownerKey('uA', ACCOUNT.start)]: '{"injury":"knee"}', [ownerKey('uA', ACCOUNT.change)]: '{}', [ownerKey('uA', ACCOUNT.draft('S1'))]: '{}',
    [ownerKey('uA', ACCOUNT.rest)]: '{}', [ownerKey('uA', ACCOUNT.plan)]: 'P1', [ownerKey('uA', ACCOUNT.swaps('S1'))]: '{}',
    'fl-outbox-uA': '[{"kind":"set"}]', [ownerKey('uB', ACCOUNT.start)]: '{"injury":"shoulder"}',
  });
  const removed = clearDraftsOnSignOut(kv, 'uA');
  assert.equal(removed.length, 4);
  const d = kv.dump();
  assert.equal(d[ownerKey('uA', ACCOUNT.plan)], 'P1'); assert.ok(d[ownerKey('uA', ACCOUNT.swaps('S1'))]);
  assert.equal(d['fl-outbox-uA'], '[{"kind":"set"}]', 'unsynced sets stay, for their owner');
  assert.ok(d[ownerKey('uB', ACCOUNT.start)], "another account's data is untouched");
});
test('every device-wide key is a deliberate device preference', () => {
  assert.ok(DEVICE_KEYS.every(k => k.startsWith('fl-')));
  assert.deepEqual(unclassifiedKeys(memKV({ 'fl-something-new': 'x' })), ['fl-something-new'], 'a new shared key is caught');
});

// ---------- outbox fencing ----------

const setOp = (id: string, sessionId = 's1'): Op => ({ opId: 'o-' + id, kind: 'set', sessionId, at: 1, peId: 'pe', idx: 0,
  payload: { id, exercise_log_id: 'L', set_number: 1, reps: 10, weight: 100, completed: true } });

function harness(initialUser: string | null) {
  const kv = memKV(); let user = initialUser; const sent: { op: string; as: string | null }[] = []; const mismatches: [string, string | null][] = [];
  let gate: (() => void) | null = null; let holdNext = false;
  const box = createOutbox({
    storage: { get: k => kv.getItem(k), set: (k, v) => kv.setItem(k, v) },
    sessionUser: async () => user,
    send: async op => {
      if (holdNext) { holdNext = false; await new Promise<void>(r => { gate = r; }); }
      sent.push({ op: op.kind === 'set' ? op.payload.id : op.kind, as: user }); return 'ok';
    },
    onOwnerMismatch: (o, n) => { mismatches.push([o, n]); },
  });
  return { kv, box, sent, mismatches, as: (u: string | null) => { user = u; }, hold: () => { holdNext = true; }, release: () => gate?.() };
}

test("A signs out with unsynced sets, B signs in: nothing of A's is sent with B's login, A's queue stays A's", async () => {
  const h = harness('uA'); await h.box.ensureInit();
  h.box.addOp(setOp('S1')); h.box.addOp(setOp('S2'));
  h.as('uB');
  await h.box.syncNow();
  assert.equal(h.sent.length, 0, 'nothing sent');
  assert.equal(h.box.getState().userId, 'uB'); assert.equal(h.box.getState().ops.length, 0, "B's queue is B's (empty)");
  assert.equal(JSON.parse(h.kv.getItem('fl-outbox-uA')!).length, 2, "A's sets still on the device, under A");
  h.as('uA'); await h.box.syncNow();
  assert.deepEqual(h.sent.map(s => `${s.op}@${s.as}`), ['S1@uA', 'S2@uA'], 'A back: sent once, with A');
  assert.equal(JSON.parse(h.kv.getItem('fl-outbox-uA')!).length, 0);
});
test('another tab signs in B between two sends: the next send is fenced, the run stops and reports it', async () => {
  const h = harness('uA'); await h.box.ensureInit();
  h.box.addOp(setOp('S1')); h.box.addOp(setOp('S2'));
  h.hold();
  const run = h.box.syncNow();             // S1 on the wire, sent as A
  await new Promise(r => setTimeout(r, 5));
  h.as('uB');                              // another tab: stored session is now B; this tab has not rebound yet
  h.release();
  await run;
  assert.deepEqual(h.sent.map(s => s.op), ['S1'], 'only the request already checked and on the wire; S2 never sent');
  assert.deepEqual(h.mismatches, [['uA', 'uB']], 'the tab is told, so it reloads');
  assert.deepEqual(JSON.parse(h.kv.getItem('fl-outbox-uA')!).map((o: Op) => (o.kind === 'set' ? o.payload.id : '')), ['S2'], 'S2 kept for A');
});
test('signed out: nothing is queued and nothing is sent', async () => {
  const h = harness(null); await h.box.ensureInit();
  assert.equal(h.box.addOp(setOp('S1')), false);
  assert.equal(await h.box.syncNow(), true); assert.equal(h.sent.length, 0);
});
test("a run in flight when A signs out and B signs in only updates A's stored queue, never B's", async () => {
  const h = harness('uA'); await h.box.ensureInit();
  h.box.addOp(setOp('S1')); h.box.addOp(setOp('S2'));
  h.hold();
  const run = h.box.syncNow();           // S1 is "on the wire"
  await new Promise(r => setTimeout(r, 5));
  h.as('uB'); h.box.bind('uB');          // sign-out + B signs in, mid-flight
  h.box.addOp(setOp('B1', 's9'));        // B's own work
  h.release();
  await run;
  assert.deepEqual(h.sent.map(s => s.op), ['S1'], 'only the request already on the wire completed; S2 not sent with B');
  assert.deepEqual(h.box.getState().ops.map(o => (o.kind === 'set' ? o.payload.id : '')), ['B1'], "B's queue untouched");
  assert.deepEqual(JSON.parse(h.kv.getItem('fl-outbox-uA')!).map((o: Op) => (o.kind === 'set' ? o.payload.id : '')), ['S2'], 'A: S1 confirmed and removed, S2 kept for A');
});
test('storage that refuses writes is reported (visible "not keeping an offline copy" warning)', async () => {
  const box = createOutbox({ storage: { get: () => null, set: () => { throw new Error('QuotaExceeded'); } }, sessionUser: async () => 'uA', send: async () => 'ok' });
  await box.ensureInit(); box.addOp(setOp('S1'));
  assert.equal(box.getState().storageOk, false);
});
test('pendingSets counts only the given account', async () => {
  const h = harness('uA'); await h.box.ensureInit(); h.box.addOp(setOp('S1'));
  h.as('uB'); await h.box.ensureInit();
  assert.equal(h.box.pendingSets(), 0); assert.equal(h.box.pendingSets('uA'), 1);
});
