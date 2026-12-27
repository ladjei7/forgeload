import { supabase } from './supabase';

export type FullPlanRow = { id: string; dayId: string; day: string; name: string; exerciseId: string | null; sets: number; repMin: number; repMax: number };
/** Every exercise row of a plan with its workout's name and how it's measured. Null if it couldn't be read. */
export async function loadPlanRows(planId: string): Promise<{ rows: FullPlanRow[]; tracking: Record<string, string> } | null> {
  try {
    const { data: days, error } = await supabase.from('workout_days').select('id, day_name, sort_order').eq('plan_id', planId).order('sort_order');
    if (error || !days?.length) return null;
    const names = new Map((days as { id: string; day_name: string }[]).map(d => [d.id, d.day_name]));
    const { data: ex, error: exErr } = await supabase.from('plan_exercises').select('id, workout_day_id, exercise_name, exercise_id, target_sets, rep_min, rep_max').in('workout_day_id', [...names.keys()]).order('sort_order');
    if (exErr) return null;
    const rows = ((ex ?? []) as { id: string; workout_day_id: string; exercise_name: string; exercise_id: string | null; target_sets: number; rep_min: number; rep_max: number }[])
      .map(r => ({ id: r.id, dayId: r.workout_day_id, day: names.get(r.workout_day_id) ?? 'Workout', name: r.exercise_name, exerciseId: r.exercise_id, sets: r.target_sets, repMin: r.rep_min, repMax: r.rep_max }));
    return { rows, tracking: await loadTracking(rows.map(r => r.exerciseId)) };
  } catch { return null; }
}
export async function loadTracking(ids: (string | null)[]): Promise<Record<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return {};
  try { const { data } = await supabase.from('exercises').select('id, tracking_type').in('id', want); return Object.fromEntries(((data ?? []) as { id: string; tracking_type: string }[]).map(r => [r.id, r.tracking_type])); } catch { return {}; }
}
