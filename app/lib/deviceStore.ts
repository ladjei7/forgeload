// What Forgeload keeps on this device, and WHOSE it is (Phase 2: FL-05, FL-08, onboarding drafts).
//
// Three kinds of local data:
//   1. Account data: belongs to the signed-in person and is filed under their user id ("fl-u:<uid>:<name>").
//      Another account on the same browser never reads it. Unsynced sets (the outbox) stay with their owner
//      across sign-out, so they sync when that person signs back in here.
//   2. Device preferences: deliberately shared by everyone using this browser (DEVICE_KEYS below): theme, Focus
//      mode, the rest-timer beep, this device's id for notifications, the password-recovery flag.
//   3. Nothing else. Anything new must be added to one of the two lists.
//
// Pure functions over an injectable Storage, so the rules are unit tested without a browser.

export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key'> & { readonly length: number };

/** Shared by everyone on this browser, on purpose. */
export const DEVICE_KEYS = ['fl-theme', 'fl-log-mode', 'fl-rest-beep', 'fl-device-id', 'fl-recovery', 'fl-design-preview-v1', 'fl-outbox-probe', 'fl-push-bound'] as const;

/** Account data names (filed per user). */
export const ACCOUNT = {
  plan: 'plan',                 // current plan id
  unit: 'unit',                 // lb / kg cache of the account preference
  deloadUntil: 'deload-until',  // cache of the account's "rest of this week as deload"
  comfort: 'comfort',           // cache of the account's comfort choice
  answers: 'answers',           // last onboarding answers (no injury notes), defaults for "change training days"
  effortAsked: 'effort-asked',  // when each exercise was last asked about effort
  pushRefreshed: 'push-refreshed',
  pushEnabled: 'push-enabled',  // this person turned notifications on for this device (consent to re-bind it)
  rest: 'rest',                 // running rest timer
  start: 'start',               // onboarding in progress (may contain injury notes): cleared at sign-out
  change: 'change',             // "change training days" in progress (may contain injury notes): cleared at sign-out
  draft: (sessionId: string) => `draft-${sessionId}`,             // typed but unlogged numbers: cleared at sign-out
  swaps: (sessionId: string) => `swaps-${sessionId}`,             // today-only swaps of an open workout
  checkIns: (sessionId: string) => `checkins-${sessionId}`,
  effortSkips: (sessionId: string) => `effort-skips-${sessionId}`,
  effortShown: (sessionId: string) => `effort-shown-${sessionId}`, // check-ins actually shown in this workout (by block)
} as const;

/** Drafts the person can see on screen: removed when they sign out, so nobody else on this browser sees them. */
const CLEAR_ON_SIGN_OUT = [/^start$/, /^change$/, /^draft-/, /^rest$/];

export const ownerPrefix = (uid: string) => `fl-u:${uid}:`;
export const ownerKey = (uid: string, name: string) => `${ownerPrefix(uid)}${name}`;
export const outboxKey = (uid: string) => `fl-outbox-${uid}`; // kept from before Phase 2 (already per user)

const keys = (kv: KV) => { const out: string[] = []; for (let i = 0; i < kv.length; i++) { const k = kv.key(i); if (k) out.push(k); } return out; };

/**
 * Before Phase 2 these were shared by every account on the browser. The first account to sign in after the update
 * takes them over (on a personal phone, that is the same person). Onboarding drafts are dropped instead: they can hold
 * injury notes and cost only a few taps to redo.
 */
const LEGACY_ADOPT: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^fl-plan$/, () => ACCOUNT.plan], [/^fl-unit$/, () => ACCOUNT.unit], [/^fl-deload-until$/, () => ACCOUNT.deloadUntil],
  [/^fl-comfort$/, () => ACCOUNT.comfort], [/^fl-answers$/, () => ACCOUNT.answers], [/^fl-effort-asked$/, () => ACCOUNT.effortAsked],
  [/^fl-rest$/, () => ACCOUNT.rest],
  [/^fl-draft-(.+)$/, m => ACCOUNT.draft(m[1])], [/^fl-swaps-(.+)$/, m => ACCOUNT.swaps(m[1])],
  [/^fl-checkins-(.+)$/, m => ACCOUNT.checkIns(m[1])], [/^fl-effort-skips-(.+)$/, m => ACCOUNT.effortSkips(m[1])],
];
const LEGACY_DROP = [/^fl-start$/, /^fl-change$/];

/** Move pre-Phase-2 shared keys under `uid` (never overwriting what that account already has). Idempotent. */
export function adoptLegacy(kv: KV, uid: string): { adopted: string[]; dropped: string[] } {
  const adopted: string[] = [], dropped: string[] = [];
  for (const k of keys(kv)) {
    if (LEGACY_DROP.some(r => r.test(k))) { kv.removeItem(k); dropped.push(k); continue; }
    // Notifications were turned on here before Phase 2 (only then was this written): that was the person using this
    // browser, so they keep them. Recorded as their consent for this device, and the subscription as bound to them.
    if (k === 'fl-push-refreshed') {
      if (kv.getItem(ownerKey(uid, ACCOUNT.pushEnabled)) === null) kv.setItem(ownerKey(uid, ACCOUNT.pushEnabled), '1');
      if (kv.getItem('fl-push-bound') === null) kv.setItem('fl-push-bound', uid);
      kv.removeItem(k); adopted.push(k); continue;
    }
    for (const [re, name] of LEGACY_ADOPT) {
      const m = k.match(re); if (!m) continue;
      const v = kv.getItem(k); const to = ownerKey(uid, name(m));
      if (v !== null && kv.getItem(to) === null) kv.setItem(to, v);
      kv.removeItem(k); adopted.push(k);
      break;
    }
  }
  return { adopted, dropped };
}

/** At sign-out: remove this person's on-screen drafts. Unsynced sets and account caches stay, filed under them. */
export function clearDraftsOnSignOut(kv: KV, uid: string): string[] {
  const p = ownerPrefix(uid); const removed: string[] = [];
  for (const k of keys(kv)) if (k.startsWith(p) && CLEAR_ON_SIGN_OUT.some(r => r.test(k.slice(p.length)))) { kv.removeItem(k); removed.push(k); }
  return removed;
}

/** Every fl- key must be account data, a device preference, or the per-user outbox. Returns the ones that are none. */
export function unclassifiedKeys(kv: KV): string[] {
  return keys(kv).filter(k => k.startsWith('fl-') && !k.startsWith('fl-u:') && !k.startsWith('fl-outbox-') && !(DEVICE_KEYS as readonly string[]).includes(k));
}

// ---------- the browser side: the current owner and helpers screens use ----------

let owner: string | null = null;
/** The account whose data this tab reads and writes. Set by AuthGate from the session; null while signed out. */
export const currentOwner = () => owner;
export function setOwner(uid: string | null) { if (uid !== owner) memory.clear(); owner = uid; }

const ls = (): KV | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

// A copy in memory for this visit, so a browser that refuses storage (private mode, quota) still keeps the account's
// unit, plan and drafts until the page closes, instead of silently falling back to defaults (e.g. pounds for a kg account).
const memory = new Map<string, string | null>();

/** Read account data for the signed-in person. Signed out: nothing. */
export function getOwn(name: string): string | null {
  if (!owner) return null;
  const k = ownerKey(owner, name);
  if (memory.has(k)) return memory.get(k) ?? null;
  const kv = ls(); if (!kv) return null;
  try { return kv.getItem(k); } catch { return null; }
}
/** Write (or with null, remove) account data for the signed-in person. Signed out: ignored. Returns false if storage refused. */
export function setOwn(name: string, v: string | null): boolean {
  if (!owner) return false;
  const k = ownerKey(owner, name);
  memory.set(k, v);
  const kv = ls(); if (!kv) return false;
  try { if (v === null) kv.removeItem(k); else kv.setItem(k, v); return true; } catch { return false; }
}
export function getOwnJson<T>(name: string, fallback: T): T {
  try { const v = JSON.parse(getOwn(name) ?? 'null'); return v !== null && typeof v === 'object' ? v as T : fallback; } catch { return fallback; }
}
export function browserStore(): KV | null { return ls(); }
