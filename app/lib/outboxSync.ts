// Browser side of the outbox: one queue per signed-in account, persisted in localStorage, synced to Supabase in
// order. Any screen can subscribe to show sync state. The rules (owner binding, fencing) live in outboxEngine.ts.
import { supabase } from './supabase';
import { classify, type Op, type Outcome, type LogPayload } from './outbox';
import { createOutbox } from './outboxEngine';
import { isMissingOccurrenceColumn } from './schemaCompat';
import { outboxKey } from './deviceStore';

let occurrenceColumnsMissing = false;

/** The account signed in right now, from the locally stored session (no network). */
async function sessionUser(): Promise<string | null> {
  try { const { data } = await supabase.auth.getSession(); return data.session?.user.id ?? null; } catch { return null; }
}

async function send(op: Op): Promise<Outcome> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'transient';
  if (op.kind === 'log') {
    // Before migration 023 the occurrence columns don't exist: send the log without them rather than fail it
    // (and every set behind it). The log id itself already identifies the occurrence.
    let payload: LogPayload = op.payload;
    if (occurrenceColumnsMissing) { const { plan_exercise_id: _p, sort_order: _o, ...rest } = payload; void _p; void _o; payload = rest; }
    let { error, status } = await supabase.from('exercise_logs').upsert(payload, { onConflict: 'id' });
    if (error && isMissingOccurrenceColumn(error)) {
      occurrenceColumnsMissing = true;
      const { plan_exercise_id: _p, sort_order: _o, ...rest } = payload; void _p; void _o;
      ({ error, status } = await supabase.from('exercise_logs').upsert(rest, { onConflict: 'id' }));
    }
    const r = classify(error, status);
    if (r === 'ok' && op.payload.exercise_id) supabase.rpc('touch_exercise', { ex: op.payload.exercise_id }).then(() => {}, () => {});
    return r;
  }
  if (op.kind === 'set') {
    const { error, status } = await supabase.from('exercise_sets').upsert(op.payload, { onConflict: 'id' });
    return classify(error, status);
  }
  // An update that changed no row did NOT save (wrong account, or the row is gone): never report it as saved.
  if (op.kind === 'deload') {
    const { data, error, status } = await supabase.from('workout_sessions').update({ is_deload: op.isDeload }).eq('id', op.sessionId).select('id');
    const r = classify(error, status);
    return r === 'ok' && !(data ?? []).length ? 'permanent' : r;
  }
  if (op.kind === 'effort') {
    const { data, error, status } = await supabase.from('exercise_logs').update({ effort: op.effort }).eq('id', op.logId).select('id');
    const r = classify(error, status);
    return r === 'ok' && !(data ?? []).length ? 'permanent' : r;
  }
  // Deleting a set that is already gone is fine (a retry after a lost reply): idempotent.
  const { error, status } = await supabase.from('exercise_sets').delete().eq('id', op.setId);
  return classify(error, status);
}

const outbox = createOutbox({
  storage: { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { localStorage.setItem(k, v); } },
  sessionUser, send, keyFor: outboxKey,
  // Another tab (or a sign-out) changed who is signed in: reload so nothing from the previous account stays in memory.
  onOwnerMismatch: () => { if (typeof window !== 'undefined') window.location.replace(window.location.pathname === '/login' ? '/login' : '/'); },
});

/** Bind to the signed-in account. Safe to call repeatedly. */
export async function ensureInit(): Promise<void> {
  await outbox.ensureInit();
  // Detect a browser that will not keep anything (private mode, storage blocked).
  try { localStorage.setItem('fl-outbox-probe', '1'); localStorage.removeItem('fl-outbox-probe'); } catch { outbox.setStorageOk(false); }
}
/** Point the queue at an account (null at sign-out: nothing is queued or sent until someone signs in). */
export const bindOwner = (uid: string | null) => outbox.bind(uid);
export const getState = () => outbox.getState();
export const subscribe = (fn: () => void) => outbox.subscribe(fn);
export function addOp(op: Op) { outbox.addOp(op); }
/** Only for an explicit user action (discarding a workout). */
export const dropSession = (sessionId: string) => outbox.dropSession(sessionId);
/** Send everything pending for the signed-in account, in order. Returns true when nothing is left. */
export const syncNow = (retryFailed = false) => outbox.syncNow(retryFailed);

let auto = false;
/** Retry when the connection comes back, when the app returns to the foreground, and every 20 seconds while anything is pending. */
export function startAutoSync() {
  if (auto || typeof window === 'undefined') return;
  auto = true;
  window.addEventListener('online', () => { outbox.setOnline(true); void syncNow(); });
  window.addEventListener('offline', () => { outbox.setOnline(false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
  setInterval(() => { if (outbox.getState().ops.some(o => !o.failed)) void syncNow(); }, 20000);
}

/** Unsynced sets for the signed-in account on this device (used to warn before signing out). */
export const pendingOnDevice = (): number => outbox.pendingSets();
