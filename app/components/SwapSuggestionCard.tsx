'use client';
// Free suggestion on Home: "You keep swapping A for B. Make B the default?" Optional, undoable, and nothing changes until the user taps Accept.
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { loadEvents, logEvent } from '../lib/events';
import { pickCurrent, storedPlanId } from '../lib/currentPlan';
import { swapSuggestions, type PlanRow, type SwapSuggestion } from '../lib/swapSuggestions';

// Looks for one suggestion on the current plan (the same plan Home and Log follow). Never throws.
async function fetchSuggestion(): Promise<SwapSuggestion | null> {
  try {
    const { data: plans } = await supabase.from('workout_plans').select('id, name, is_active').order('created_at');
    const plan = pickCurrent((plans ?? []) as { id: string; name: string; is_active: boolean | null }[], storedPlanId());
    if (!plan) return null;
    const { data: days } = await supabase.from('workout_days').select('id').eq('plan_id', plan.id);
    const dayIds = ((days ?? []) as { id: string }[]).map(d => d.id); if (!dayIds.length) return null;
    const { data: rows } = await supabase.from('plan_exercises').select('id, workout_day_id, exercise_id, exercise_name').in('workout_day_id', dayIds);
    const events = await loadEvents(60);
    return swapSuggestions(events, (rows ?? []) as PlanRow[])[0] ?? null;
  } catch { return null; } // a suggestion is optional: never show an error for it
}

export default function SwapSuggestionCard() {
  const [sug, setSug] = useState<SwapSuggestion | null>(null);
  const [undo, setUndo] = useState<{ sug: SwapSuggestion; msg: string } | null>(null);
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
  async function accept(s: SwapSuggestion) {
    if (busy) return; setBusy(true); setErr('');
    const ids = s.rows.map(r => r.id);
    const { data, error } = await supabase.from('plan_exercises').update({ exercise_name: s.to.name, exercise_id: s.to.id }).in('id', ids).select('id');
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
    // Rows that had the same original exercise go back together; nearly always that is one statement.
    const groups = new Map<string, PlanRow[]>();
    for (const r of undo.sug.rows) { const k = JSON.stringify([r.exercise_name, r.exercise_id]); groups.set(k, [...(groups.get(k) ?? []), r]); }
    const left: PlanRow[] = [];
    for (const rows of groups.values()) {
      const { error } = await supabase.from('plan_exercises').update({ exercise_name: rows[0].exercise_name, exercise_id: rows[0].exercise_id }).in('id', rows.map(r => r.id));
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
  function dismiss(s: SwapSuggestion) { logEvent('suggestion', { sid: s.sid, action: 'dismissed' }); setSug(null); }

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
      {err && <p role="alert" className="mb-2 text-sm text-fl-bad">{err}</p>}
      <div className="flex gap-2">
        <button onClick={() => accept(sug)} disabled={busy} className="h-11 flex-1 rounded-xl bg-fl-acc font-bold text-fl-on-acc disabled:opacity-60">{busy ? 'Saving...' : 'Make it the default'}</button>
        <button onClick={() => dismiss(sug)} disabled={busy} className="h-11 rounded-xl bg-fl-s2 px-4 text-sm">No thanks</button>
      </div>
    </section>
  );
}
