import { supabase } from './supabase';
import { planProblem, fallbackIds, type NewPlan } from './planRules';
import { setOwn, ACCOUNT } from './deviceStore';

// Plan creation and current-plan switching as single operations (migration 024: create_plan, set_current_plan).
// On a database without them the app falls back to separate writes keyed by the request (so resends and retries
// don't add rows) and deletes what it made if a step fails. Only switching the current plan from two tabs at the
// same moment can still leave zero or two plans marked current there; the device's own choice still decides.

type PgErr = { code?: string; message?: string } | null;
export const isMissingFunction = (e: PgErr) => !!e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function/i.test(e.message ?? ''));

export type CreateResult = { planId: string; created: boolean } | { error: string };
const OFFLINE = /Failed to fetch|NetworkError|Load failed|network/i;
const say = (e: PgErr, fallback: string) => (OFFLINE.test(e?.message ?? '') ? 'Could not reach Forgeload. Check your connection and try again.' : e?.message ?? fallback);

export async function createPlan(p: NewPlan): Promise<CreateResult> {
  const bad = planProblem(p);
  if (bad) return { error: bad };
  const days = p.days.map(d => ({ name: d.name.trim(), exercises: d.exercises.map(e => ({ ...e, name: e.name.trim() })) }));
  const { data, error } = await supabase.rpc('create_plan', { p_request_id: p.requestId, p_name: p.name.trim(), p_current: p.current, p_days: days });
  if (!error) {
    const r = data as { plan_id: string; created: boolean };
    if (p.current) setOwn(ACCOUNT.plan, r.plan_id);
    return { planId: r.plan_id, created: r.created };
  }
  if (!isMissingFunction(error)) return { error: say(error, 'could not create plan') }; // a retry reuses the request id
  return createPlanSeparately({ ...p, days });
}

async function createPlanSeparately(p: NewPlan): Promise<CreateResult> {
  // Each write is an upsert by an id derived from the request, so a write the browser resends, or a retry of the
  // same request, completes the same plan instead of adding rows. A failure deletes what this request made.
  const ids = fallbackIds(p.requestId);
  const { error: pErr } = await supabase.from('workout_plans').upsert([{ id: ids.plan, name: p.name.trim(), is_active: false }], { onConflict: 'id' });
  if (pErr) return { error: say(pErr, 'could not create plan') };
  const undo = async (why: string): Promise<CreateResult> => {
    const { error } = await supabase.from('workout_plans').delete().eq('id', ids.plan); // workouts and exercises go with it
    return { error: error ? `${why} Part of "${p.name.trim()}" may have been saved; delete it from Your plan.` : why };
  };
  if (p.days.length) {
    const { error: dErr } = await supabase.from('workout_days')
      .upsert(p.days.map((d, i) => ({ id: ids.day(i), plan_id: ids.plan, day_name: d.name, sort_order: i })), { onConflict: 'id' });
    if (dErr) return undo(say(dErr, 'could not create workouts'));
    const rows = p.days.flatMap((d, i) => d.exercises.map((e, j) => ({
      id: ids.exercise(i, j), workout_day_id: ids.day(i), exercise_name: e.name, exercise_id: e.exercise_id, target_sets: e.sets, rep_min: e.rep_min, rep_max: e.rep_max, sort_order: j,
    })));
    if (rows.length) {
      const { error: eErr } = await supabase.from('plan_exercises').upsert(rows, { onConflict: 'id' });
      if (eErr) return undo(say(eErr, 'could not add exercises'));
    }
  }
  if (p.current) await setCurrentPlan(ids.plan); // the plan exists either way; this device follows it already
  return { planId: ids.plan, created: true };
}

/** Makes one plan current on this device and on the account. Never deletes or changes anything else. */
export async function setCurrentPlan(id: string): Promise<boolean> {
  setOwn(ACCOUNT.plan, id);
  const { error } = await supabase.rpc('set_current_plan', { p_plan_id: id });
  if (!error) return true;
  if (!isMissingFunction(error)) return false;
  const a = await supabase.from('workout_plans').update({ is_active: true }).eq('id', id);
  if (a.error) return false;
  const b = await supabase.from('workout_plans').update({ is_active: false }).neq('id', id);
  return !b.error;
}
