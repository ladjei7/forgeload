'use client';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getOwn, getOwnJson, ACCOUNT } from '../lib/deviceStore';
import Link from 'next/link';
import ExercisePicker, { type PickedExercise } from '../components/ExercisePicker';
import HowTo from '../components/HowTo';
import ScheduleEditor from '../components/ScheduleEditor';
import ReorderList from '../components/ReorderList';
import { pickCurrent, setCurrentPlan, storedPlanId } from '../lib/currentPlan';
import { logEvent } from '../lib/events';
import { TEMPLATES, forExperience } from '../lib/templates';
import { createPlanFromTemplate } from '../lib/applyTemplate';
import { createPlan as createPlanRpc } from '../lib/planWrites';
import { latestOnly, parsePrescription, requestIds } from '../lib/planRules';
import { applyComfort, type Comfort } from '../lib/comfort';
import { loadPlanRows } from '../lib/planRows';
import { swapImpact } from '../lib/swapImpact';
import SwapPreview, { effectiveRange, type TypedRange } from '../components/SwapPreview';
import { ui, Icon, Notice } from '../components/ui';


type Plan = { id: string; name: string; is_active?: boolean | null };
type Day = { id: string; day_name: string; sort_order: number };
type PlanEx = { id: string; exercise_name: string; exercise_id: string | null; target_sets: number; rep_min: number; rep_max: number };


export default function PlanPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansState, setPlansState] = useState<'loading' | 'ready' | 'failed'>('loading'); // "No plan yet" only once the list has loaded
  const [planId, setPlanId] = useState('');
  const [currentId, setCurrentId] = useState('');
  const [days, setDays] = useState<Day[]>([]);
  const [daysFor, setDaysFor] = useState(''); // the plan `days` belongs to; until it matches planId, workouts are loading
  const [dayId, setDayId] = useState('');
  const [exercises, setExercises] = useState<PlanEx[]>([]);
  const [exFor, setExFor] = useState(''); // the workout `exercises` belongs to
  const [planName, setPlanName] = useState('');
  const [newOpen, setNewOpen] = useState(false); // UX-08: "New plan" opens its form at the top
  const [dayName, setDayName] = useState('');
  const [exerciseName, setExerciseName] = useState('');
  const [exerciseId, setExerciseId] = useState('');
  // Sensible defaults so adding an exercise is one tap after picking it (editable).
  const [sets, setSets] = useState('3');
  const [repMin, setRepMin] = useState('8');
  const [repMax, setRepMax] = useState('12');
  const [renaming, setRenaming] = useState<{ kind: 'plan' | 'day'; value: string } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  // Problems ("Error: ...", missing or wrong input) show in red; everything else is a confirmation.
  const setMessage = (text: string) => setMsg(text ? { kind: /^Error|^Fill in|^Check the|^Pick an|same exercise|could not be saved|^Could not/.test(text) ? 'error' : 'ok', text: text.replace(/^Error: /, 'Something went wrong: ') } : null);
  useEffect(() => { if (msg?.kind !== 'ok') return; const t = setTimeout(() => setMsg(null), 6000); return () => clearTimeout(t); }, [msg]);
  const [tplId, setTplId] = useState(TEMPLATES[0].id);
  // A plan-level write in flight (new plan, template, new workout, removal, current plan). While it runs, the plan
  // can't be switched and nothing under it can be edited, so every write lands in the plan it was started from.
  const [pending, setPending] = useState('');
  const [editId, setEditId] = useState('');
  const [reorderDay, setReorderDay] = useState(''); // the workout whose exercises are being reordered
  const [editSets, setEditSets] = useState('');
  const [editMin, setEditMin] = useState('');
  const [editMax, setEditMax] = useState('');
  const [repFor, setRepFor] = useState(''); // plan exercise being replaced
  const [repName, setRepName] = useState('');
  const [repId, setRepId] = useState('');
  const [undo, setUndo] = useState<{ rowId: string; dayId: string; name: string; id: string | null; sets: number; repMin: number; repMax: number; label: string } | null>(null);
  // Replacing: the exercise picked, the rest of the plan (to see what the plan would lose), and a new range if one is needed.
  const [repTo, setRepTo] = useState<PickedExercise | null>(null);
  const [planRows, setPlanRows] = useState<Awaited<ReturnType<typeof loadPlanRows>>>(null);
  const [repRange, setRepRange] = useState<TypedRange>(null);

  // What is on screen right now, for checks after an await (state in a closure may be stale).
  const planRef = useRef(''); const dayRef = useRef(''); const exForRef = useRef('');
  // Only the latest read for the plan/workout still selected is applied; late answers are dropped.
  const plansGuard = useRef(latestOnly()); const daysGuard = useRef(latestOnly()); const exGuard = useRef(latestOnly());
  // One request id per intended plan creation, reused by a retry (see planRules.requestIds).
  const requests = useRef(requestIds(() => crypto.randomUUID()));

  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once; the loader only calls setters and guards
  useEffect(() => { void loadPlans(); }, []);

  function selectDay(id: string) {
    dayRef.current = id; setDayId(id);
    exGuard.current.cancel(); exForRef.current = ''; setExFor(''); setExercises([]);
    setEditId(''); setRepFor(''); setReorderDay(''); setRenaming(r => (r?.kind === 'day' ? null : r));
    if (id) void loadExercises(id);
  }
  function selectPlan(id: string, preferDay?: string) {
    planRef.current = id; setPlanId(id);
    daysGuard.current.cancel(); setDays([]); setDaysFor(''); setRenaming(null);
    selectDay('');
    if (id) void loadDays(id, preferDay);
  }
  async function loadPlans(prefer?: string) {
    const t = plansGuard.current.begin();
    const { data, error } = await supabase.from('workout_plans').select('id, name, is_active').order('created_at');
    if (!plansGuard.current.current(t)) return;
    if (error || !data) { setPlansState(s => (s === 'ready' ? s : 'failed')); return; } // never shown as "no plan yet"
    setPlans(data); setPlansState('ready');
    const cur = pickCurrent(data as Plan[], storedPlanId())?.id ?? '';
    setCurrentId(cur);
    const keep = prefer ?? planRef.current;
    const next = data.some(p => p.id === keep) ? keep : cur;
    if (next !== planRef.current) selectPlan(next);
  }
  async function loadDays(id: string, preferDay?: string) {
    const t = daysGuard.current.begin();
    const { data } = await supabase.from('workout_days').select('id, day_name, sort_order').eq('plan_id', id).order('sort_order');
    if (!data || !daysGuard.current.current(t) || planRef.current !== id) return;
    setDays(data); setDaysFor(id);
    const want = preferDay ?? dayRef.current;
    const next = data.some(d => d.id === want) ? want : data[0]?.id ?? '';
    if (next !== dayRef.current || exForRef.current !== next) selectDay(next);
  }
  async function loadExercises(id: string) {
    const t = exGuard.current.begin();
    const { data } = await supabase.from('plan_exercises').select('id, exercise_name, exercise_id, target_sets, rep_min, rep_max').eq('workout_day_id', id).order('sort_order');
    if (!data || !exGuard.current.current(t) || dayRef.current !== id) return;
    setExercises(data); exForRef.current = id; setExFor(id);
  }
  const nameOf = (pid: string) => plans.find(p => p.id === pid)?.name ?? 'your plan';
  /** Shows a newly made plan at once (before the list reloads) and selects it. */
  function showNewPlan(id: string, name: string, active: boolean) {
    setPlans(ps => (ps.some(p => p.id === id) ? ps : [...ps, { id, name, is_active: active }]));
    selectPlan(id);
    void loadPlans(id);
  }

  async function createPlan() {
    const name = planName.trim();
    if (!name || pending) return;
    const first = plans.length === 0;
    const sig = 'scratch:' + name;
    setPending('plan');
    const res = await createPlanRpc({ requestId: requests.current.for(sig), name, current: first, days: [] });
    setPending('');
    if ('error' in res) return setMessage('Error: ' + res.error); // a retry reuses the same request
    requests.current.done(sig);
    setPlanName(''); setNewOpen(false); showNewPlan(res.planId, name, first);
    setMessage(first ? 'Plan created: ' + name : `Plan created: ${name}. Your current plan is unchanged until you tap "Make this my current plan".`);
  }
  async function addDay() {
    const pid = planId, name = dayName.trim();
    if (!name || !pid || daysFor !== pid || pending) return;
    setPending('day');
    const { data, error } = await supabase.from('workout_days').insert([{ plan_id: pid, day_name: name, sort_order: days.length }]).select().single();
    setPending('');
    if (error) return setMessage('Error: ' + error.message);
    setDayName('');
    if (planRef.current === pid) await loadDays(pid, data.id);
    setMessage(`Added ${data.day_name} to ${nameOf(pid)}`);
  }
  async function addExercise() {
    const did = dayId;
    if (!did || exFor !== did || pending) return;
    if (!exerciseName.trim()) return setMessage('Fill in the exercise, sets, min reps, and max reps.');
    const rx = parsePrescription(sets, repMin, repMax);
    if (rx.problem) return setMessage(rx.problem);
    setPending('exercise');
    // If the name was typed (or edited) without tapping a result, link it when it exactly matches
    // one exercise the user can see. Never guess: no exact match means no link.
    let linkId = exerciseId;
    if (!linkId) {
      const want = exerciseName.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const { data: hits } = await supabase.rpc('search_exercises', { q: exerciseName.trim(), lim: 10 });
      const exact = ((hits ?? []) as { id: string; name: string }[]).filter(h => h.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === want);
      if (exact.length === 1) linkId = exact[0].id;
    }
    const { error } = await supabase.from('plan_exercises').insert([{
      workout_day_id: did, exercise_name: exerciseName.trim(), exercise_id: linkId || null,
      target_sets: rx.sets, rep_min: rx.repMin, rep_max: rx.repMax, sort_order: exercises.length,
    }]);
    setPending('');
    if (error) return setMessage('Error: ' + error.message);
    if (linkId) supabase.rpc('touch_exercise', { ex: linkId }).then(() => {}, () => {}); // recents; failure is harmless
    setMessage('Added: ' + exerciseName.trim()); setExerciseName(''); setExerciseId('');
    if (dayRef.current === did) await loadExercises(did);
  }
  async function applyTemplate() {
    const tpl = TEMPLATES.find(t => t.id === tplId);
    if (!tpl || pending) return;
    setPending('template');
    // Same rule as onboarding: start with the versions of each lift the person is comfortable with.
    // No saved answer means "not sure": machines and dumbbells, barbells only when chosen.
    let comfort: Comfort = 'unsure';
    try {
      const { data } = await supabase.from('user_training_prefs').select('comfort').maybeSingle();
      const c = (data?.comfort ?? getOwn(ACCOUNT.comfort)) as Comfort | null;
      if (c === 'machines' || c === 'mixed' || c === 'all' || c === 'unsure') comfort = c;
    } catch { /* keep the safe default */ }
    // Newer lifters keep workout A's main lifts in B and C (from their setup answers on this device).
    const exp = getOwnJson<{ exp?: string }>(ACCOUNT.answers, {}).exp ?? 'some';
    const made = applyComfort(forExperience(tpl, exp), comfort).tpl;
    const first = plans.length === 0;
    const sig = 'template:' + JSON.stringify(made);
    const res = await createPlanFromTemplate(made, { requestId: requests.current.for(sig), current: first });
    setPending('');
    if ('error' in res) return setMessage('Error: ' + res.error); // a retry reuses the same request: no second copy
    requests.current.done(sig);
    showNewPlan(res.planId, made.name, first);
    setMessage(tpl.name + ' added' + (comfort === 'all' ? '' : ', using exercises that match your comfort setting') + '. Rename days or swap exercises below to make it yours.' + (!first ? ' Your current plan is unchanged until you tap "Make this my current plan".' : ''));
  }
  async function makeCurrent() {
    const pid = planId;
    if (!pid || pending) return;
    setPending('current');
    const ok = await setCurrentPlan(pid);
    setPending('');
    setCurrentId(pid); // this device follows it either way
    setMessage(ok ? `${nameOf(pid)} is now your current plan. Your history is unchanged.` : 'Switched on this device, but it could not be saved to your account. Check your connection and try again.');
    void loadPlans();
  }
  async function saveRename() {
    if (!renaming || pending) return;
    const name = renaming.value.trim();
    if (!name) return setMessage('Enter a name.');
    const pid = planId, did = dayId;
    if (renaming.kind === 'plan') {
      if (name !== plans.find(p => p.id === pid)?.name) {
        const { error } = await supabase.from('workout_plans').update({ name }).eq('id', pid);
        if (error) return setMessage('Error: ' + error.message);
        await loadPlans();
      }
    } else if (name !== days.find(d => d.id === did)?.day_name) {
      const { error } = await supabase.from('workout_days').update({ day_name: name }).eq('id', did);
      if (error) return setMessage('Error: ' + error.message);
      if (planRef.current === pid) await loadDays(pid);
    }
    setRenaming(null);
  }
  const renameBox = (label: string) => renaming && (
    <form onSubmit={e => { e.preventDefault(); saveRename(); }} className="mt-3 flex gap-2">
      <label className="min-w-0 flex-1">
        <span className="sr-only">{label}</span>
        <input autoFocus className={ui.input} value={renaming.value} maxLength={60} onChange={e => setRenaming({ ...renaming, value: e.target.value })} />
      </label>
      <button type="submit" className={ui.secondaryInline}>Save</button>
      <button type="button" onClick={() => setRenaming(null)} className={ui.textBtn}>Cancel</button>
    </form>
  );
  function startEdit(ex: PlanEx) {
    setEditId(ex.id); setEditSets(String(ex.target_sets)); setEditMin(String(ex.rep_min)); setEditMax(String(ex.rep_max));
  }
  async function saveEdit() {
    const rx = parsePrescription(editSets, editMin, editMax);
    if (rx.problem) return setMessage(rx.problem);
    const did = dayId, row = editId;
    const { error } = await supabase.from('plan_exercises').update({ target_sets: rx.sets, rep_min: rx.repMin, rep_max: rx.repMax }).eq('id', row);
    if (error) return setMessage('Error: ' + error.message);
    if (dayRef.current === did) {
      setEditId(''); await loadExercises(did);
      // UX-08: back to the row that was edited, not the top of the page.
      requestAnimationFrame(() => document.getElementById(`row-${row}`)?.focus());
    }
  }
  const impactOf = (ex: PlanEx) => (repTo ? swapImpact({ name: ex.exercise_name, tracking: planRows?.tracking[ex.exercise_id ?? ''] }, repTo,
    [{ id: ex.id, day: days.find(d => d.id === dayId)?.day_name ?? 'this workout', sets: ex.target_sets, repMin: ex.rep_min, repMax: ex.rep_max }], planRows?.rows ?? null) : null);
  function openReplace(ex: PlanEx) {
    setRepFor(ex.id); setRepName(''); setRepId(''); setRepTo(null); setRepRange(null); setPlanRows(null);
    void loadPlanRows(planId).then(setPlanRows);
  }
  // Replace keeps the row's sets, and its reps unless they can't carry over (then the range on screen is used). Past
  // workouts keep the exercise they were logged with, so history is never rewritten.
  async function replaceExercise(ex: PlanEx) {
    if (!repId) return setMessage('Pick an exercise from the list to replace it with.');
    if (repId === ex.exercise_id) return setMessage('That is the same exercise.');
    const did = dayId, to = repName.trim(), impact = impactOf(ex), typed = impact && effectiveRange(impact, repRange);
    const rx = typed ? parsePrescription(String(ex.target_sets), typed.min, typed.max) : null;
    if (rx?.problem) return setMessage(rx.problem);
    const { data, error } = await supabase.from('plan_exercises').update({ exercise_name: to, exercise_id: repId, ...(rx ? { rep_min: rx.repMin, rep_max: rx.repMax } : {}) }).eq('id', ex.id).select('id');
    if (error) return setMessage('Error: ' + error.message);
    if (!data?.length) return setMessage('Could not replace it: this exercise is no longer in the workout.');
    logEvent('swap', { from: { id: ex.exercise_id, name: ex.exercise_name }, to: { id: repId, name: to }, scope: 'plan' });
    setUndo({ rowId: ex.id, dayId: did, name: ex.exercise_name, id: ex.exercise_id, sets: ex.target_sets, repMin: ex.rep_min, repMax: ex.rep_max, label: `Replaced ${ex.exercise_name} with ${to}. Your past sets stay in your history.` });
    setRepFor(''); setRepName(''); setRepId(''); setEditId(''); setMessage('');
    if (dayRef.current === did) await loadExercises(did);
  }
  async function undoReplace() {
    if (!undo) return;
    const u = undo;
    const { data, error } = await supabase.from('plan_exercises').update({ exercise_name: u.name, exercise_id: u.id, target_sets: u.sets, rep_min: u.repMin, rep_max: u.repMax }).eq('id', u.rowId).select('id');
    if (error) return setMessage('Error: ' + error.message + ' The replacement is still in place; try Undo again.');
    setUndo(null);
    if (!data?.length) return setMessage('Could not undo: that exercise is no longer in the workout.');
    if (dayRef.current === u.dayId) await loadExercises(u.dayId);
  }
  /** Saves a new exercise order for the selected workout (sort_order 0, 1, 2...). False if any write failed. */
  async function saveOrder(ids: string[]): Promise<boolean> {
    const did = dayId;
    const res = await Promise.all(ids.map((id, i) => supabase.from('plan_exercises').update({ sort_order: i }).eq('id', id)));
    if (res.some(r => r.error)) return false;
    if (dayRef.current === did) setExercises(prev => ids.map(id => prev.find(e => e.id === id)).filter((e): e is PlanEx => !!e));
    return true;
  }
  async function removeExercise(id: string) {
    const did = dayId;
    const name = exercises.find(e => e.id === id)?.exercise_name ?? 'this exercise';
    if (!confirm(`Remove ${name} from this workout? Sets you already logged stay in your History.`)) return;
    setEditId('');
    const { error } = await supabase.from('plan_exercises').delete().eq('id', id);
    if (error) return setMessage('Error: ' + error.message);
    if (dayRef.current === did) await loadExercises(did);
  }
  async function removeDay(id: string) {
    const pid = planId;
    const name = days.find(d => d.id === id)?.day_name ?? 'this workout';
    if (pending || !confirm(`Remove ${name} from this plan? Workouts you already did stay in your History.`)) return;
    setPending('remove');
    const { error } = await supabase.from('workout_days').delete().eq('id', id);
    setPending('');
    if (error) return setMessage('Error: ' + error.message);
    if (planRef.current === pid) await loadDays(pid);
  }
  async function removePlan(id: string) {
    if (pending || !confirm(`Delete ${nameOf(id)}? Workouts you already did stay in your History.`)) return;
    setPending('remove');
    const { error } = await supabase.from('workout_plans').delete().eq('id', id);
    setPending('');
    if (error) return setMessage('Error: ' + error.message);
    if (planRef.current === id) selectPlan('');
    await loadPlans();
  }

  const plan = plans.find(p => p.id === planId);
  const daysReady = !!planId && daysFor === planId; // the workouts shown belong to the plan shown
  const exReady = !!dayId && exFor === dayId;       // the exercises shown belong to the workout shown
  const day = daysReady ? days.find(d => d.id === dayId) : undefined;
  const locked = !!pending;
  const fieldset = 'm-0 min-w-0 border-0 p-0';
  const numberFields = (vals: [string, string, (v: string) => void][]) => (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-2">
      {vals.map(([label, value, set]) => (
        <label key={label} className="min-w-0">
          <span className={ui.label}>{label}</span>
          <input type="number" inputMode="numeric" className={ui.input} value={value} onChange={e => set(e.target.value)} />
        </label>
      ))}
    </div>
  );

  return (
    <main className={ui.main}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className={ui.h1}>Your plan</h1>
        {/* Offered once the plan list has loaded, so a slow or failed read never looks like "no plan yet" (FL-17). */}
        {(plansState === 'ready' || plans.length > 0) && <button onClick={() => setNewOpen(v => !v)} aria-expanded={newOpen} aria-controls="new-plan" disabled={locked} className="h-11 rounded-xl bg-fl-s2 px-4 text-sm font-semibold disabled:opacity-60">+ New plan</button>}
      </div>
      {newOpen && (plansState === 'ready' || plans.length > 0) && (
        <section id="new-plan" className={`${ui.card} mt-3`} aria-label="New plan">
          <h2 className={ui.h2}>New plan</h2>
          <p className={`${ui.sub} mt-1`}>Start empty and add workouts, or pick a template under &quot;Change your plan&quot;.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <label className="min-w-0 flex-1 basis-48">
              <span className="sr-only">New plan name</span>
              <input className={ui.input} placeholder="Plan name, e.g. My split" value={planName} onChange={e => setPlanName(e.target.value)} />
            </label>
            <button onClick={createPlan} disabled={locked} className={ui.secondaryInline}>{pending === 'plan' ? 'Creating...' : 'Create'}</button>
          </div>
        </section>
      )}

      {plansState === 'loading' && plans.length === 0 ? (
        <p className={`${ui.sub} mt-5`}>Loading your plans...</p>
      ) : plansState === 'failed' && plans.length === 0 ? (
        <p role="alert" className="mt-5 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">⚠ Couldn&apos;t load your plans. Check your connection and <button onClick={() => { setPlansState('loading'); void loadPlans(); }} className="underline">try again</button>.</p>
      ) : plans.length === 0 ? (
        <section className={`${ui.card} mt-5`}>
          <h2 className={ui.h2}>No plan yet</h2>
          <p className={`${ui.sub} mb-4 mt-1`}>Answer a few quick questions and we&apos;ll build one that fits your week. Or start from a template below.</p>
          <Link href="/start" className={ui.primary}>Build my plan</Link>
        </section>
      ) : (
        <>
          {/* Which plan */}
          <div className="mb-5 mt-1">
            {plans.length > 1 ? (
              <label className="mt-3 block">
                <span className="sr-only">Plan</span>
                <select value={planId} disabled={locked} onChange={e => selectPlan(e.target.value)} className={ui.input}>
                  {plans.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === currentId ? ' (current)' : ''}</option>)}
                </select>
              </label>
            ) : <p className="text-fl-tx2">{plan?.name}</p>}
            {plans.length > 1 && planId && (planId === currentId
              ? <p className="mt-2 flex items-center gap-1.5 text-sm text-fl-tx2"><Icon name="check" size={16} className="text-fl-ok-text" /> This is your current plan. Home and Train follow it.</p>
              : <button onClick={makeCurrent} disabled={locked} className={`${ui.secondary} mt-3`}>{pending === 'current' ? 'Saving...' : 'Make this my current plan'}</button>)}
            {planId && (
              <div className="-ml-2 mt-1 flex flex-wrap gap-1">
                <button disabled={locked} onClick={() => setRenaming({ kind: 'plan', value: plan?.name ?? '' })} className={ui.textBtn}>Rename plan</button>
                <button disabled={locked} onClick={() => removePlan(planId)} className={ui.dangerText}>Delete plan</button>
              </div>
            )}
            {renaming?.kind === 'plan' && renameBox('Rename plan to')}
          </div>

          {/* Workouts in the plan */}
          {planId && (
            <section className={ui.card} aria-busy={!daysReady || locked}>
              <fieldset className={fieldset} disabled={!daysReady || locked}>
              <h2 className={ui.h2}>Workouts</h2>
              <p className={`${ui.sub} mb-3`}>They rotate in this order. Tap one to see or change its exercises.</p>
              <div className="flex flex-wrap gap-2">
                {daysReady && days.map(d => (
                  <button key={d.id} onClick={() => selectDay(d.id)} aria-pressed={d.id === dayId}
                    className={`${ui.pill} ${d.id === dayId ? ui.pillOn : ui.pillOff}`}>{d.day_name}</button>
                ))}
                {!daysReady && <p className={ui.sub}>Loading workouts...</p>}
                {daysReady && days.length === 0 && <p className={ui.sub}>No workouts yet. Add one below.</p>}
              </div>
              <div className="mt-4 flex gap-2">
                <label className="min-w-0 flex-1">
                  <span className="sr-only">New workout name</span>
                  <input className={ui.input} placeholder="New workout, e.g. Push" value={dayName} onChange={e => setDayName(e.target.value)} />
                </label>
                <button onClick={addDay} className={ui.secondaryInline}>{pending === 'day' ? 'Adding...' : 'Add'}</button>
              </div>
              </fieldset>
            </section>
          )}

          {/* The selected workout */}
          {day && (
            <section className={`${ui.card} mt-4`} aria-busy={!exReady || locked}>
              <fieldset className={fieldset} disabled={!exReady || locked}>
              {/* UX-04: the actions wrap under a long name instead of running off the screen. */}
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <h2 className="min-w-0 break-words text-xl font-bold">{day.day_name}</h2>
                <div className="ml-auto flex flex-wrap justify-end">
                  <button onClick={() => setRenaming({ kind: 'day', value: day.day_name })} className={ui.textBtn}>Rename</button>
                  <button onClick={() => removeDay(dayId)} className={ui.dangerText}>Remove</button>
                </div>
              </div>
              {renaming?.kind === 'day' && renameBox('Rename workout to')}

              {exercises.length > 1 && reorderDay !== dayId && (
                <div className="mt-1 flex justify-end">
                  <button onClick={() => { setEditId(''); setReorderDay(dayId); }} className={`${ui.textBtn} flex items-center gap-1`}><Icon name="grip" size={16} /> Reorder</button>
                </div>
              )}
              {reorderDay === dayId ? (
                <div className="mt-2">
                  <ReorderList items={exercises.map(ex => ({ id: ex.id, title: ex.exercise_name, sub: `${ex.target_sets} ${ex.target_sets === 1 ? 'set' : 'sets'} × ${ex.rep_min}-${ex.rep_max} reps` }))}
                    onSave={saveOrder} onDone={() => { setReorderDay(''); void loadExercises(dayId); }} />
                </div>
              ) : (
              <ul className="mt-2 divide-y divide-fl-line">
                {exercises.map((ex) => (
                  <li key={ex.id} className="py-3">
                    <button id={`row-${ex.id}`} onClick={() => (editId === ex.id ? setEditId('') : startEdit(ex))} aria-expanded={editId === ex.id}
                      className="flex w-full items-center gap-3 py-1 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{ex.exercise_name}</span>
                        <span className="block text-sm text-fl-tx2">{ex.target_sets} {ex.target_sets === 1 ? 'set' : 'sets'} × {ex.rep_min}-{ex.rep_max} reps</span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold text-fl-tx2">{editId === ex.id ? 'Close' : 'Edit'}</span>
                    </button>
                    <HowTo key={ex.exercise_id ?? ex.exercise_name} name={ex.exercise_name} exerciseId={ex.exercise_id} info={ex.exercise_id ? undefined : null} compact />
                    {editId === ex.id && (
                      <div className="mt-3 space-y-2 rounded-xl bg-fl-s2/50 p-3">
                        {numberFields([['Sets', editSets, setEditSets], ['Min reps', editMin, setEditMin], ['Max reps', editMax, setEditMax]])}
                        <button onClick={saveEdit} className={ui.primary}>Save</button>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button onClick={() => removeExercise(ex.id)} className={`${ui.chip} ml-auto text-fl-bad`}>Remove</button>
                        </div>
                        {repFor === ex.id ? (
                          <div className="pt-2">
                            <p className="mb-2 text-sm text-fl-tx2">Replace {ex.exercise_name} in {day.day_name} with:</p>
                            <ExercisePicker label={`Search exercises to replace ${ex.exercise_name} in ${day.day_name}`} value={repName} onChange={setRepName} onPick={x => { setRepId(x?.id ?? ''); setRepTo(x); setRepRange(null); }} />
                            {repTo && impactOf(ex) && <SwapPreview impact={impactOf(ex)!} from={ex.exercise_name} to={repTo.name} typed={repRange} setTyped={setRepRange} />}
                            <div className="flex gap-2">
                              <button onClick={() => replaceExercise(ex)} className={ui.primary}>Replace</button>
                              <button onClick={() => { setRepFor(''); setRepName(''); setRepId(''); }} className={ui.secondary}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <button onClick={() => openReplace(ex)} className={ui.secondary}>Replace this exercise</button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              )}
              {!exReady && <p className={`${ui.sub} py-2`}>Loading exercises...</p>}
              {exReady && exercises.length === 0 && <p className={`${ui.sub} py-2`}>No exercises yet.</p>}

              {/* UX-08: one search at a time. While a Replace is open, adding is put away. */}
              {!repFor && <div className="mt-4 space-y-2 border-t border-fl-line pt-4">
                <h3 className="font-semibold">Add an exercise to {day.day_name}</h3>
                <ExercisePicker label={`Search exercises to add to ${day.day_name}`} value={exerciseName} onChange={setExerciseName} onPick={ex => setExerciseId(ex?.id ?? '')} />
                {numberFields([['Sets', sets, setSets], ['Min reps', repMin, setRepMin], ['Max reps', repMax, setRepMax]])}
                <button onClick={addExercise} className={ui.primary}>{pending === 'exercise' ? 'Adding...' : 'Add exercise'}</button>
              </div>}
              </fieldset>
            </section>
          )}

          {daysReady && days.length > 0 && <ScheduleEditor key={planId} planId={planId} days={days} />}
        </>
      )}

      {/* Changing plans: less frequent, so it sits below the plan itself, folded away (UX-08). */}
      <details className="group mt-8" open={plans.length === 0}>
      <summary className="mb-3 flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-semibold uppercase tracking-wide text-fl-tx2 [&::-webkit-details-marker]:hidden">
        <h2>Change your plan</h2><span aria-hidden="true" className="transition-transform group-open:rotate-180">▾</span>
      </summary>
      <div className="space-y-4">
        {currentId && (
          <section className={ui.card}>
            <h3 className={ui.h2}>Training days</h3>
            <p className={`${ui.sub} mb-4 mt-1`}>
              Your current plan is {plans.find(p => p.id === currentId)?.name}. Want to train more or fewer days? We&apos;ll build a new plan and keep everything you&apos;ve logged.
            </p>
            <Link href="/start?change=1" className={ui.secondary}>Change training days</Link>
          </section>
        )}

        <section className={ui.card}>
          <h3 className={ui.h2}>Start from a template</h3>
          <label className="mt-3 block">
            <span className="sr-only">Template</span>
            <select value={tplId} onChange={e => setTplId(e.target.value)} className={ui.input}>
              {TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <p className={`${ui.sub} mb-4 mt-2`}>{TEMPLATES.find(t => t.id === tplId)?.blurb}</p>
          <button onClick={applyTemplate} disabled={locked} className={ui.secondary}>{pending === 'template' ? 'Adding...' : 'Add this template'}</button>
        </section>

      </div>
      </details>
      <Link href="/library?from=plan" className="mt-2 flex h-12 items-center justify-center gap-1.5 font-semibold text-fl-acc">
        Browse the exercise library <Icon name="arrowRight" size={18} />
      </Link>

      {(undo || msg) && (
        <div className="fixed inset-x-4 bottom-[calc(88px+env(safe-area-inset-bottom))] z-[90] mx-auto max-w-xl space-y-2">
          {undo && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-fl-line bg-fl-s1 p-3 text-sm shadow-lg">
              <span>{undo.label}</span>
              <button onClick={undoReplace} className="h-10 shrink-0 rounded-lg border border-fl-acc px-3 font-semibold text-fl-acc">Undo</button>
            </div>
          )}
          <div className="shadow-lg"><Notice msg={msg} /></div>
        </div>
      )}
    </main>
  );
}
