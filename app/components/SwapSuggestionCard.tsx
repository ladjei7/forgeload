'use client';
// Free suggestion on Home: "You keep swapping A for B. Make B the default?" Optional, undoable, and nothing changes until the user taps Accept.
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { loadEvents, logEvent } from '../lib/events';
import { pickCurrent, storedPlanId } from '../lib/currentPlan';
import { loadPlanRows, loadTracking } from '../lib/planRows';
import { swapImpact, type SwapImpact } from '../lib/swapImpact';
import { parsePrescription } from '../lib/planRules';
import SwapPreview, { effectiveRange, type TypedRange } from './SwapPreview';
import { swapSuggestions, type PlanRow, type SwapSuggestion } from '../lib/swapSuggestions';

// Looks for one suggestion on the current plan (the same plan Home and Log follow). Never throws.
type Shown = SwapSuggestion & { impact: SwapImpact };
async function fetchSuggestion(): Promise<Shown | null> {
  try {
    const { data: plans } = await supabase.from('workout_plans').select('id, name, is_active').order('created_at');
    const plan = pickCurrent((plans ?? []) as { id: string; name: string; is_active: boolean | null }[], storedPlanId());
    if (!plan) return null;
    const all = await loadPlanRows(plan.id); if (!all) return null;
    const events = await loadEvents(60);
    const s = swapSuggestions(events, all.rows.map((r): PlanRow => ({ id: r.id, workout_day_id: r.dayId, exercise_id: r.exerciseId, exercise_name: r.name, target_sets: r.sets, rep_min: r.repMin, rep_max: r.repMax })))[0];
    if (!s) return null;
    // What it would change is worked out before it is offered (SCI-11).
    const to = s.to.id ? (await loadTracking([s.to.id]))[s.to.id] : null, ids = new Set(s.rows.map(r => r.id));
    return { ...s, impact: swapImpact({ name: s.from.name, tracking: all.tracking[s.from.id ?? ''] }, { name: s.to.name, tracking: to }, all.rows.filter(r => ids.has(r.id)), all.rows) };
  } catch { return null; } // a suggestion is optional: never show an error for it
}

export default function SwapSuggestionCard() {
  const [sug, setSug] = useState<Shown | null>(null);
  const [typed, setTyped] = useState<TypedRange>(null);
  const [undo, setUndo] = useState<{ sug: Shown; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    fetchSuggestion().then(x => { if (alive) setSug(x); });
    return () => { alive = false; };
  }, []);
  const load = async () => setSug(await fetchSuggestion());

  // Accept and undo are each ONE update statement, so the database applies them to every row or to none: no
  // row-by-row compensation that could itself fail and leave the plan half changed while saying "nothing changed".
  async function accept(s: Shown) {
    if (busy) return;
    const r = effectiveRange(s.impact, typed), rx = r ? parsePrescription('1', r.min, r.max) : null; // sets stay as they are
    if (rx?.problem) return setErr(rx.problem);
    setBusy(true); setErr('');
    const ids = s.rows.map(r => r.id);
    const { data, error } = await supabase.from('plan_exercises').update({ exercise_name: s.to.name, exercise_id: s.to.id, ...(rx ? { rep_min: rx.repMin, rep_max: rx.repMax } : {}) }).in('id', ids).select('id');
    setBusy(false);
    if (error) return setErr('Could not change your plan. Nothing was changed.');
    const changed = new Set(((data ?? []) as { id: string }[]).map(r => r.id));
    const rows = s.rows.filter(r => changed.has(r.id)); // rows removed from the plan meanwhile are not counted
    if (!rows.length) { setSug(null); return setErr('Your plan changed since this suggestion. Nothing was changed.'); }
    logEvent('suggestion', { sid: s.sid, action: 'accepted' });
    setUndo({ sug: { ...s, rows }, msg: `Done. ${s.to.name} replaces ${s.from.name} in your plan. Your past sets stay in your history.` }); setSug(null);
  }
  async function undoAccept() {
    if (!undo || busy) return; setBusy(true); setErr('');
    // Exercise, sets and range go back together. Rows that were the same before go back in one statement.
    const groups = new Map<string, PlanRow[]>();
    for (const r of undo.sug.rows) { const k = JSON.stringify([r.exercise_name, r.exercise_id, r.target_sets, r.rep_min, r.rep_max]); groups.set(k, [...(groups.get(k) ?? []), r]); }
    const left: PlanRow[] = [];
    for (const rows of groups.values()) {
      const { error } = await supabase.from('plan_exercises').update({ exercise_name: rows[0].exercise_name, exercise_id: rows[0].exercise_id, target_sets: rows[0].target_sets, rep_min: rows[0].rep_min, rep_max: rows[0].rep_max }).in('id', rows.map(r => r.id));
      if (error) left.push(...rows);
    }
    setBusy(false);
    if (left.length) { // keep Undo for what is still changed, and say so
      setUndo({ ...undo, sug: { ...undo.sug, rows: left } });
      return setErr(left.length === undo.sug.rows.length ? 'Could not undo. Your plan still uses ' + undo.sug.to.name + '. Try again.' : 'Undo finished only partly. Tap Undo again for the rest.');
    }
    logEvent('suggestion', { sid: undo.sug.sid, action: 'undone' });
    setUndo(null); await load();
  }
  function dismiss(s: Shown) { logEvent('suggestion', { sid: s.sid, action: 'dismissed' }); setSug(null); setTyped(null); }

  if (undo) return (
    <section className="flex items-center justify-between gap-3 rounded-2xl bg-fl-s1 border border-fl-line p-4 text-sm">
      <span className={err ? 'text-fl-bad' : 'text-fl-ok-text'} role={err ? 'alert' : undefined}>{err || undo.msg}</span>
      <button onClick={undoAccept} disabled={busy} className="h-10 shrink-0 rounded-xl border border-fl-ok px-4 text-fl-ok-text">Undo</button>
    </section>
  );
  if (!sug) return err ? <p role="alert" className="rounded-2xl border border-fl-line bg-fl-s1 p-4 text-sm text-fl-bad">{err}</p> : null;
  const n = sug.rows.length;
  return (
    <section className="rounded-2xl bg-fl-s1 border border-fl-line p-5" aria-label="Suggestion">
      <div className="text-xs uppercase tracking-wide text-fl-tx2">Suggestion · optional</div>
      <h2 className="mb-1 mt-1 text-lg font-bold">Use {sug.to.name} instead of {sug.from.name}?</h2>
      <p className="mb-3 text-sm text-fl-tx2">You swapped it {sug.count} times in the last month. Making it the default saves you the swap{n > 1 ? ` in ${n} workouts` : ''}. Your past {sug.from.name} sets stay in your history.</p>
      <SwapPreview impact={sug.impact} from={sug.from.name} to={sug.to.name} typed={typed} setTyped={setTyped} />
      {err && <p role="alert" className="mb-2 text-sm text-fl-bad">{err}</p>}
      <div className="flex gap-2">
        <button onClick={() => accept(sug)} disabled={busy} className="h-11 flex-1 rounded-xl bg-fl-acc font-bold text-fl-on-acc disabled:opacity-60">{busy ? 'Saving...' : 'Make it the default'}</button>
        <button onClick={() => dismiss(sug)} disabled={busy} className="h-11 rounded-xl bg-fl-s2 px-4 text-sm">No thanks</button>
      </div>
    </section>
  );
}
