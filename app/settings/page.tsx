'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '../lib/supabase';
import { setOwn, ACCOUNT } from '../lib/deviceStore';
import { prepareSignOut, finishSignOut } from '../lib/session';
import { buildExport, setsCsv, download } from '../lib/exportData';
import type { Comfort } from '../lib/comfort';
import { AREAS, detectAreas } from '../lib/personalize';
import { getUnit, setUnitLocal, type Unit } from '../lib/units';
import { savePrefs } from '../lib/prefs';
import NotificationSettings from '../components/NotificationSettings';

const COMFORTS: { id: Comfort; title: string; sub: string }[] = [
  { id: 'machines', title: 'Mostly machines', sub: 'Guided movements while getting comfortable.' },
  { id: 'mixed', title: 'Machines and dumbbells', sub: 'A combination of both.' },
  { id: 'all', title: 'All gym equipment', sub: 'Barbells, dumbbells, and machines.' },
  { id: 'unsure', title: 'Not sure', sub: 'Choose for me.' },
];

const card = 'rounded-2xl bg-fl-s1 border border-fl-line p-5';
const btn = 'h-12 w-full rounded-xl bg-fl-s2 px-4 font-semibold disabled:opacity-60';

export default function SettingsPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [showDelete, setShowDelete] = useState(false);

  const [comfort, setComfort] = useState<Comfort | ''>('');
  const [prefMsg, setPrefMsg] = useState('');
  // This page only renders in the browser (behind sign-in), so reading storage at first render is safe.
  const [theme, setTheme] = useState<'dark' | 'light'>(() => { try { return localStorage.getItem('fl-theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } });
  function pickTheme(t: 'dark' | 'light') {
    setTheme(t);
    try { localStorage.setItem('fl-theme', t); } catch { /* optional */ }
    if (t === 'light') document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme');
  }

  const [unit, setUnit] = useState<Unit>(() => getUnit());
  const [injury, setInjury] = useState('');
  const [savedInjury, setSavedInjury] = useState('');
  const [aboutMsg, setAboutMsg] = useState('');
  async function saveUnit(u: Unit) {
    const before = unit; setUnit(u); setUnitLocal(u); setAboutMsg('');
    const r = await savePrefs({ unit: u });
    if (r.error) { setUnit(before); setUnitLocal(before); return setErr('Could not save that setting. Check your connection and try again.'); }
    setAboutMsg(`Weights now show in ${u === 'kg' ? 'kilograms' : 'pounds'}. Everything you logged is converted; nothing is lost.`);
  }
  async function saveInjury() {
    const text = injury.trim(); setAboutMsg('');
    const r = await savePrefs({ injury_notes: text || null, pain_areas: detectAreas(text) });
    if (r.error) return setErr('Could not save that setting. Check your connection and try again.');
    setSavedInjury(injury);
    setAboutMsg('Saved. Used the next time we build you a plan. Your current plan is unchanged; swap any exercise from the workout screen.');
  }
  const injuryAreas = detectAreas(injury);
  const [askEffort, setAskEffort] = useState(true);
  const [trackRir, setTrackRir] = useState(false);
  const [effortMsg, setEffortMsg] = useState('');
  useEffect(() => {
    supabase.from('user_training_prefs').select('*').maybeSingle().then(({ data }) => {
      if (data?.comfort) setComfort(data.comfort as Comfort);
      if (data) { setAskEffort(data.ask_effort !== false); setTrackRir(data.track_rir === true); }
      const known = (data?.injury_notes as string | null) || (Array.isArray(data?.pain_areas) ? AREAS.filter(a => (data.pain_areas as string[]).includes(a.id)).map(a => a.title.toLowerCase()).join(', ') : '');
      if (known) { setInjury(known); setSavedInjury(known); }
      if (data?.unit === 'kg' || data?.unit === 'lb') { setUnit(data.unit); setUnitLocal(data.unit); }
    });
  }, []);

  async function saveEffort(patch: { ask_effort?: boolean; track_rir?: boolean }) {
    const before = { askEffort, trackRir };
    if (patch.ask_effort !== undefined) setAskEffort(patch.ask_effort);
    if (patch.track_rir !== undefined) setTrackRir(patch.track_rir);
    setEffortMsg('');
    const { error } = await savePrefs(patch);
    if (error) { setAskEffort(before.askEffort); setTrackRir(before.trackRir); return setErr('Could not save that setting. Check your connection and try again.'); }
    setEffortMsg('Saved. Applies from your next exercise.');
  }

  async function saveComfort(c: Comfort) {
    const prev = comfort; setComfort(c); setPrefMsg('');
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    const { error } = await supabase.from('user_training_prefs').upsert({ user_id: u.user.id, comfort: c, updated_at: new Date().toISOString() });
    if (error) { setComfort(prev); return setErr('Could not save your preference: ' + error.message); }
    setOwn(ACCOUNT.comfort, c);
    setPrefMsg('Saved. Your current plan and history are unchanged.');
  }

  useEffect(() => { supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? '')); }, []);

  async function exportAs(kind: 'json' | 'csv') {
    setBusy(kind); setErr(''); setMsg('');
    try {
      const x = await buildExport();
      const day = new Date().toISOString().slice(0, 10);
      if (kind === 'json') download(`forgeload-export-${day}.json`, JSON.stringify(x, null, 2), 'application/json');
      else download(`forgeload-sets-${day}.csv`, setsCsv(x), 'text/csv');
      const counts = `${x.plans.length} plan(s), ${x.sessions.length} workout(s), ${x.custom_exercises.length} custom exercise(s)`;
      if (x.complete) setMsg(`Downloaded: ${counts}.`);
      else setErr(`Downloaded, but INCOMPLETE: ${counts}. These parts couldn't be read: ${x.missing.join(', ').replace(/_/g, ' ')}. Check your connection and export again.`);
    } catch (e) { setErr('Export failed: ' + ((e as Error).message || 'check your connection and try again.')); }
    finally { setBusy(''); }
  }

  async function deleteAccount() {
    if (confirmText !== 'DELETE' || busy) return;
    setBusy('delete'); setErr('');
    const { error } = await supabase.rpc('delete_my_account');
    if (error) { setBusy(''); return setErr('Could not delete your account: ' + error.message + (error.message.includes('function') ? ' (the database update 005 has not been run yet).' : '')); }
    await finishSignOut(); // the account is gone; also clears this device's drafts and stops its queue
  }

  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 pb-10 pt-6 text-fl-tx">
      <h1 className="text-3xl font-bold">Settings</h1>

      <section className={card}>
        <div className="text-xs uppercase tracking-wide text-fl-tx2">Signed in as</div>
        <div className="mb-3 truncate">{email || 'your account'}</div>
        <button className={btn} disabled={busy === 'signout'} onClick={async () => {
          setBusy('signout'); setErr('');
          // While still signed in: last sync attempt, and this device stops getting this account's notifications.
          const c = await prepareSignOut();
          const warn = [
            c.pendingSets > 0 && `${c.pendingSets} set${c.pendingSets === 1 ? ' is' : 's are'} saved on this device but not yet synced to your account. ${c.pendingSets === 1 ? 'It stays' : 'They stay'} on this device, only for you, and ${c.pendingSets === 1 ? 'syncs' : 'sync'} when you sign back in here.`,
            c.notificationsStillOn && 'Notifications for your account could not be turned off on this device (no connection). Turn them off below first, or sign out anyway and turn them off later from another device.',
          ].filter(Boolean);
          if (warn.length && !confirm(`${warn.join('\n\n')}\n\nSign out anyway?`)) { setBusy(''); return; }
          await finishSignOut();
        }}>{busy === 'signout' ? 'Signing out…' : 'Sign out'}</button>
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-bold">Training days</h2>
        <p className="mb-3 text-sm text-fl-tx2">Want to train more or fewer days a week? We&apos;ll build a new plan to match. Your old plan and everything you&apos;ve logged are kept.</p>
        <Link href="/start?change=1" className="flex h-12 items-center justify-center rounded-xl bg-fl-s2 font-semibold">Change training days</Link>
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-bold">Units</h2>
        <div role="radiogroup" aria-label="Weight unit" className="mt-2 flex rounded-xl bg-fl-s2 p-1">
          {(['lb', 'kg'] as const).map(u => (
            <button key={u} role="radio" aria-checked={unit === u} onClick={() => unit !== u && saveUnit(u)}
              className={`h-11 flex-1 rounded-lg font-semibold ${unit === u ? 'bg-fl-s1 text-fl-tx shadow' : 'text-fl-tx2'}`}>{u === 'lb' ? 'Pounds (lb)' : 'Kilograms (kg)'}</button>
          ))}
        </div>
        <h2 className="mb-1 mt-5 text-lg font-bold">Known injuries</h2>
        <p className="mb-2 text-sm text-fl-tx2">In your own words. New plans start with gentler exercises for the areas you mention.</p>
        <label className="block">
          <span className="sr-only">Known injuries</span>
          <textarea value={injury} onChange={e => setInjury(e.target.value.slice(0, 300))} rows={2} maxLength={300} placeholder="None"
            className="w-full rounded-xl border border-fl-field bg-fl-s2 p-3 text-base text-fl-tx placeholder:text-fl-tx2" />
        </label>
        {injuryAreas.length > 0 && <p className="mt-1 text-sm"><span className="font-semibold">We&apos;ll go easy on:</span> {AREAS.filter(a => injuryAreas.includes(a.id)).map(a => a.title.toLowerCase()).join(', ')}</p>}
        <p className="mt-2 text-xs leading-relaxed text-fl-tx2">Rest comes first. If an injury is recent, painful or still healing, give it time and check with a doctor or physical therapist. Forgeload doesn&apos;t diagnose or treat injuries.</p>
        {injury !== savedInjury && <button onClick={saveInjury} className="mt-3 flex h-11 w-full items-center justify-center rounded-xl bg-fl-s2 font-semibold">Save</button>}
        {aboutMsg && <p role="status" className="mt-3 text-sm text-fl-ok-text">{aboutMsg}</p>}
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-bold">Effort check-ins</h2>
        <p className="mb-3 text-sm text-fl-tx2">Optional ways to note how hard training felt. You can always skip them.</p>
        {([
          ['ask', askEffort, 'Ask how hard it felt', 'Up to two exercises per workout, taking turns so different exercises get asked. Optional, and you can rate any exercise yourself. It doesn’t change your targets.', () => saveEffort({ ask_effort: !askEffort })],
          ['rir', trackRir, 'Track reps in reserve (RIR)', 'Adds an optional box to each set: how many more clean reps you could have done. 0 = none left. For experienced lifters.', () => saveEffort({ track_rir: !trackRir })],
        ] as const).map(([id, on, title, sub, toggle]) => (
          <button key={id} role="switch" aria-checked={on} onClick={toggle} className="flex w-full items-center gap-3 rounded-xl py-2 text-left">
            <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-fl-tx2">{sub}</span></span>
            <span aria-hidden="true" className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? 'bg-fl-acc' : 'bg-fl-s2 border border-fl-field'}`}>
              <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
            </span>
          </button>
        ))}
        {effortMsg && <p role="status" className="mt-2 text-sm text-fl-ok-text">{effortMsg}</p>}
      </section>

      <NotificationSettings />

      <section className={card}>
        <h2 className="mb-1 text-lg font-bold">Appearance</h2>
        <p className="mb-3 text-sm text-fl-tx2">Dark is the default. Light is easier to read in bright gyms and outdoors. This is saved on this device.</p>
        <div role="radiogroup" aria-label="Theme" className="flex gap-2">
          {(['dark', 'light'] as const).map(t => (
            <button key={t} role="radio" aria-checked={theme === t} onClick={() => pickTheme(t)}
              className={`h-12 flex-1 rounded-xl font-semibold ${theme === t ? 'bg-fl-acc text-fl-on-acc' : 'bg-fl-s2'}`}>{t === 'dark' ? 'Dark' : 'Light'}</button>
          ))}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-bold">Exercise comfort</h2>
        <p className="mb-3 text-sm text-fl-tx2">Used when you start a new plan and to word suggestions. It never changes your current plan or past workouts, and it never adds barbells unless you choose all equipment.</p>
        <div role="radiogroup" aria-label="Exercise comfort" className="space-y-2">
          {COMFORTS.map(c => (
            <button key={c.id} role="radio" aria-checked={comfort === c.id} onClick={() => saveComfort(c.id)}
              className={`w-full rounded-xl px-4 py-3 text-left ${comfort === c.id ? 'bg-fl-s2 ring-2 ring-fl-acc' : 'bg-fl-s2'}`}>
              <div className="font-semibold">{c.title}</div><div className="text-sm text-fl-tx2">{c.sub}</div>
            </button>
          ))}
        </div>
        {prefMsg && <p role="status" className="mt-3 text-sm text-fl-ok-text">{prefMsg}</p>}
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-bold">Your data</h2>
        <p className="mb-4 text-sm text-fl-tx2">Download everything you have logged. The JSON file has your plans, workouts and custom exercises. The CSV has one row per set, ready for a spreadsheet.</p>
        <div className="space-y-2">
          <button className={btn} disabled={!!busy} onClick={() => exportAs('json')}>{busy === 'json' ? 'Preparing...' : 'Download all data (JSON)'}</button>
          <button className={btn} disabled={!!busy} onClick={() => exportAs('csv')}>{busy === 'csv' ? 'Preparing...' : 'Download sets (CSV)'}</button>
        </div>
        {msg && <p role="status" className="mt-3 text-sm text-fl-ok-text">{msg}</p>}
      </section>

      <section className={`rounded-2xl bg-fl-s1 p-5 border border-fl-bad/40`}>
        <h2 className="mb-1 text-lg font-bold text-fl-bad">Delete account</h2>
        <p className="mb-3 text-sm text-fl-tx2">Permanently removes your login and every plan, workout and custom exercise you have. This cannot be undone. Download your data first if you want a copy.</p>
        {!showDelete ? (
          <button className="h-12 w-full rounded-xl bg-fl-s2 px-4 font-semibold text-fl-bad" onClick={() => setShowDelete(true)}>Delete my account...</button>
        ) : (
          <div className="space-y-3">
            <label className="block text-sm text-fl-tx2">Type DELETE to confirm
              <input value={confirmText} onChange={e => setConfirmText(e.target.value)} autoCapitalize="characters" autoComplete="off"
                className="mt-1 h-12 w-full rounded-xl border border-fl-bad/40 bg-fl-s2 px-3 text-base text-fl-tx outline-none focus-visible:ring-2 focus-visible:ring-red-400/60" />
            </label>
            <div className="flex gap-3">
              <button disabled={confirmText !== 'DELETE' || !!busy} onClick={deleteAccount}
                className="h-12 flex-1 rounded-xl bg-fl-bad font-bold text-fl-on-acc disabled:opacity-40">{busy === 'delete' ? 'Deleting...' : 'Delete forever'}</button>
              <button onClick={() => { setShowDelete(false); setConfirmText(''); }} className="h-12 rounded-xl bg-fl-s2 px-5">Cancel</button>
            </div>
          </div>
        )}
      </section>
      {err && <p role="alert" className="rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">{err}</p>}
      <p className="text-center text-xs text-fl-tx2">Exercise data by <a href="https://repdb.co" rel="nofollow noopener" target="_blank" className="underline">RepDB (repdb.co)</a></p>
      <p className="text-center text-xs text-fl-tx2"><Link href="/" className="underline">Back to Home</Link></p>
    </main>
  );
}
