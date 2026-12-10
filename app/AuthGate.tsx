'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { supabase, RECOVERY_KEY } from './lib/supabase';
import { ensureInit, startAutoSync, syncNow, bindOwner } from './lib/outboxSync';
import { setUnitLocal } from './lib/units';
import { refreshSubscription } from './lib/push';
import { adoptLegacy, browserStore, currentOwner, setOwner } from './lib/deviceStore';

/** The account's unit, before any screen can save a weight. Offline or slow: the unit cached for this account. */
async function hydrateUnit(ms = 2500): Promise<void> {
  const read = supabase.from('user_training_prefs').select('unit').maybeSingle()
    .then(({ data: p }) => { if (p?.unit === 'kg' || p?.unit === 'lb') setUnitLocal(p.unit); }, () => {});
  await Promise.race([read, new Promise(r => setTimeout(r, ms))]);
}

/** Whoever is signed in now is the owner of everything this tab reads and writes on the device (Phase 2). */
function bindTo(uid: string | null) {
  if (currentOwner() === uid) return;
  if (uid) { const kv = browserStore(); if (kv) { try { adoptLegacy(kv, uid); } catch { /* storage blocked */ } } }
  setOwner(uid);
  bindOwner(uid);
}

/** The signed-in account changed underneath this tab (another tab, or here): reload so nothing of the old one stays in memory. */
function reloadFor(uid: string | null) { window.location.replace(uid ? '/' : '/login'); }

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  // Design preview is mock-data only and needs no session.
  const isPreview = pathname?.startsWith('/design-preview') ?? false;
  // Pages that work without being signed in.
  const isPublic = pathname === '/login' || pathname === '/reset-password';

  useEffect(() => {
    if (isPreview) return;
    let alive = true;
    // A password-reset link always ends on the reset page, wherever Supabase sent it.
    let recovering = false;
    try { recovering = !!sessionStorage.getItem(RECOVERY_KEY); } catch { /* storage blocked */ }
    if (recovering && pathname !== '/reset-password') { router.replace('/reset-password'); return; }
    supabase.auth.getSession().then(async ({ data }) => {
      const uid = data.session?.user.id ?? null;
      if (!uid) {
        bindTo(null);
        if (!isPublic) { router.replace('/login'); return; }
        if (alive) setReady(true);
        return;
      }
      const switched = currentOwner() !== uid;
      bindTo(uid);
      // The weight unit follows the account. Load it before showing any screen that saves weights.
      if (switched) await hydrateUnit(); else void hydrateUnit();
      if (!alive) return;
      setReady(true);
      // Durable saving: send this account's sets stored on this device from an earlier visit, and keep retrying.
      void ensureInit().then(() => { startAutoSync(); void syncNow(); });
      void refreshSubscription();
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && pathname !== '/reset-password') { router.replace('/reset-password'); return; }
      const uid = session?.user.id ?? null;
      const bound = currentOwner();
      if (bound && uid !== bound) { reloadFor(uid); return; }
      if (!session && !isPublic) router.replace('/login');
    });
    // Another tab signed out or signed in someone else: the stored session changed.
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !/^sb-.*-auth-token$/.test(e.key)) return;
      void supabase.auth.getSession().then(({ data }) => {
        const uid = data.session?.user.id ?? null;
        if (uid !== currentOwner()) reloadFor(uid);
      });
    };
    window.addEventListener('storage', onStorage);
    return () => { alive = false; sub.subscription.unsubscribe(); window.removeEventListener('storage', onStorage); };
  }, [pathname, router, isPreview, isPublic]);

  if (isPreview) return <>{children}</>;
  if (!ready && !isPublic) return null;
  return <>{children}</>;
}
