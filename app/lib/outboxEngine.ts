// The device outbox, bound to ONE account at a time (Phase 2, FL-05).
//
// Rules:
//  - The queue belongs to the account that created it, stored under that account's key. Signing out leaves it there
//    (it syncs when that person signs back in on this browser); another account never sees or sends it.
//  - Every send is fenced: just before each request the signed-in account is checked against the queue's owner, and
//    a change of owner (sign-out, another account, another tab) stops the run. Requests carry the CURRENT login, so
//    sending A's queue while B is signed in would put A's work in front of B's account (or get it rejected).
//  - A run that was already in flight when the owner changed can only update its own owner's stored queue: it never
//    touches the new owner's queue in memory ("generation" check).
//  - Signed out: nothing is queued and nothing is sent.
//
// No browser or Supabase in here: dependencies are passed in, so this is unit tested directly.
import { load, save, enqueue, flush, type Op, type Outcome } from './outbox.ts';

export type OutboxDeps = {
  /** Raw storage. `set` may throw (private mode, quota): the queue then reports storageOk = false. */
  storage: { get(key: string): string | null; set(key: string, value: string): void };
  /** Who is signed in right now, read locally (works offline). */
  sessionUser: () => Promise<string | null>;
  /** Send one op to the server with the current login. */
  send: (op: Op) => Promise<Outcome>;
  /** Called when a run stopped because the signed-in account is not the queue's owner (e.g. another tab). */
  onOwnerMismatch?: (owner: string, now: string | null) => void;
  keyFor?: (uid: string) => string;
};
export type OutboxState = { ops: Op[]; syncing: boolean; online: boolean; storageOk: boolean; userId: string };

export function createOutbox(deps: OutboxDeps) {
  const keyFor = deps.keyFor ?? ((uid: string) => `fl-outbox-${uid}`);
  let st: OutboxState = { ops: [], syncing: false, online: true, storageOk: true, userId: '' };
  let gen = 0;
  const listeners = new Set<() => void>();
  const emit = () => { for (const l of listeners) l(); };
  const storeFor = (uid: string) => ({ get: () => deps.storage.get(keyFor(uid)), set: (v: string) => deps.storage.set(keyFor(uid), v) });
  const persist = () => { if (!st.userId) return; const ok = save(storeFor(st.userId), st.ops); if (ok !== st.storageOk) st = { ...st, storageOk: ok }; };

  /** Point the queue at this account (null = signed out). Switching owners starts a new generation. */
  function bind(uid: string | null) {
    const next = uid ?? '';
    if (next === st.userId) return;
    gen++;
    st = { ...st, userId: next, ops: next ? load(storeFor(next)) : [], syncing: false };
    emit();
  }

  /** Bind to whoever is signed in now. Safe to call often (cheap local read). */
  async function ensureInit() { bind(await deps.sessionUser()); }

  /** Queue a write for the bound account. Signed out: refused (returns false). */
  function addOp(op: Op): boolean {
    if (!st.userId) return false;
    st = { ...st, ops: enqueue(st.ops, op) }; persist(); emit();
    return true;
  }
  function dropSession(sessionId: string) { st = { ...st, ops: st.ops.filter(o => o.sessionId !== sessionId) }; persist(); emit(); }

  /** Send everything pending for the bound account, in order. Returns true when nothing is left. */
  async function syncNow(retryFailed = false): Promise<boolean> {
    await ensureInit();
    if (!st.userId) return true;
    if (st.syncing) return st.ops.length === 0;
    if (!st.ops.length) return true;
    const myGen = gen, owner = st.userId, before = st.ops;
    st = { ...st, syncing: true }; emit();
    let fenced: string | null | undefined;
    const guarded = async (op: Op): Promise<Outcome> => {
      if (gen !== myGen) return 'transient';
      const now = await deps.sessionUser();
      if (now !== owner) { fenced = now; return 'transient'; } // stop: never send one account's work with another's login
      return deps.send(op);
    };
    try {
      const r = await flush(before, guarded, { retryFailed });
      if (gen !== myGen) {
        // The owner changed while this run was in flight. Record what the server confirmed in the ORIGINAL owner's
        // stored queue only; the current queue (another account, or signed out) is not touched.
        const done = new Set(r.confirmed.map(o => o.opId));
        if (done.size) save(storeFor(owner), load(storeFor(owner)).filter(o => !done.has(o.opId)));
        return false;
      }
      const sent = new Set(before.map(o => o.opId));
      let next = r.remaining;
      for (const o of st.ops) if (!sent.has(o.opId)) next = enqueue(next, o); // taps that happened while sending
      st = { ...st, ops: next, online: fenced !== undefined ? st.online : !r.stoppedOffline };
      persist();
    } finally {
      if (gen === myGen) { st = { ...st, syncing: false }; emit(); }
    }
    if (fenced !== undefined) deps.onOwnerMismatch?.(owner, fenced);
    return st.ops.length === 0;
  }

  /** Unsynced sets for one account (default: the bound one), read from storage. */
  function pendingSets(uid = st.userId): number {
    if (!uid) return 0;
    return (uid === st.userId ? st.ops : load(storeFor(uid))).filter(o => o.kind === 'set').length;
  }

  return {
    bind, ensureInit, addOp, dropSession, syncNow, pendingSets,
    getState: () => st,
    setOnline: (online: boolean) => { st = { ...st, online }; emit(); },
    setStorageOk: (ok: boolean) => { st = { ...st, storageOk: ok }; emit(); },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    generation: () => gen,
  };
}
