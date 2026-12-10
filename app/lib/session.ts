// Signing out, safely on a shared browser (Phase 2: FL-05, FL-08, drafts).
import { supabase } from './supabase';
import { syncNow, bindOwner, pendingOnDevice } from './outboxSync';
import { detachForSignOut, cancelRestAlert } from './push';
import { browserStore, clearDraftsOnSignOut, currentOwner, setOwner } from './deviceStore';

export type SignOutCheck = { pendingSets: number; notificationsStillOn: boolean };

/**
 * Everything that must happen while this person is still signed in:
 *  1. try once more to sync their unsaved sets (what stays unsynced remains on this device, filed under them);
 *  2. detach this device from their notifications (server first; if that fails, cancel the browser subscription).
 * Returns what the person should be told before signing out anyway. Nothing is signed out yet.
 */
export async function prepareSignOut(): Promise<SignOutCheck> {
  await syncNow().catch(() => false);
  cancelRestAlert();
  const push = await detachForSignOut().catch(() => ({ ok: false }));
  return { pendingSets: pendingOnDevice(), notificationsStillOn: !push.ok };
}

/**
 * Sign out: stop the queue (nothing more is sent for anyone), clear this person's on-screen drafts, end the session,
 * and reload so nothing of theirs stays in memory. Their unsynced sets stay on this device for when they sign back in.
 */
export async function finishSignOut(to = '/login'): Promise<void> {
  const uid = currentOwner();
  bindOwner(null);
  const kv = browserStore();
  if (kv && uid) { try { clearDraftsOnSignOut(kv, uid); } catch { /* storage blocked: nothing was kept anyway */ } }
  setOwner(null);
  await supabase.auth.signOut().catch(() => {});
  if (typeof window !== 'undefined') window.location.replace(to); // full reload: no in-memory state survives
}
