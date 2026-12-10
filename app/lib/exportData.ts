import { supabase } from './supabase';
import { orderWorkoutContents } from './exportFormat';
export { setsCsv, orderWorkoutContents } from './exportFormat';

type Row = Record<string, unknown>;

// Reads every row the signed-in user can see (row-level security limits it to their own), in pages of 500 in a
// fixed order (the table's order columns, then its key), so pages never overlap or skip rows (FL-09).
async function all(table: string, select: string, order: string[], ownOnly = false): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 500) {
    let q = supabase.from(table).select(select);
    if (ownOnly) q = q.not('user_id', 'is', null); // custom exercises: the built-in library has no owner
    for (const col of order) q = q.order(col, { ascending: true });
    const { data, error } = await q.range(from, from + 499);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = (data ?? []) as unknown as Row[];
    out.push(...rows);
    if (rows.length < 500) break;
  }
  return out;
}

const strip = (r: Row): Row => { const { user_id: _u, ...rest } = r; void _u; return rest; };

export type Export = {
  exported_at: string; app: string; note: string;
  /** false when any part could not be read; `missing` names those parts. Never reported as a complete export. */
  complete: boolean; missing: string[];
  units: Record<string, string>;
  plans: Row[]; sessions: Row[]; custom_exercises: Row[]; favorites_and_recents: Row[];
  training_preferences: Row[]; exercise_settings: Row[]; activity_log: Row[]; schedules: Row[]; schedule_answers: Row[];
  /** How each library exercise in your workouts is measured: reps or seconds, weight, added weight or assistance. */
  exercise_tracking: Record<string, { name: string; tracking_type: string | null; equipment: string | null; load_convention: string | null }>;
};

export async function buildExport(): Promise<Export> {
  const missing: string[] = [];
  // Optional parts: a failure is recorded and the export says it is incomplete (never an empty list passed off as complete).
  const optional = (name: string, p: Promise<Row[]>) => p.catch(() => { missing.push(name); return [] as Row[]; });
  const [plans, sessions, custom, prefs, tprefs, settings, events, schedules, answers] = await Promise.all([
    all('workout_plans', '*, workout_days(*, plan_exercises(*))', ['created_at', 'id']),
    all('workout_sessions', '*, workout_days(day_name), exercise_logs(*, exercise_sets(*))', ['created_at', 'id']),
    all('exercises', '*', ['name', 'id'], true),
    optional('favorites_and_recents', all('user_exercise_prefs', '*', ['exercise_id'])),
    optional('training_preferences', all('user_training_prefs', '*', ['user_id'])),
    optional('exercise_settings', all('exercise_settings', '*', ['exercise_key'])),
    optional('activity_log', all('user_events', '*', ['created_at', 'id'])),
    optional('schedules', all('plan_schedules', '*', ['plan_id'])),
    optional('schedule_answers', all('schedule_decisions', '*', ['created_at', 'id'])),
  ]);
  orderWorkoutContents(sessions);
  // Nested plan contents in plan order (the embedded lists come back in no fixed order).
  for (const p of plans) {
    p.workout_days = [...((p.workout_days as Row[] | null) ?? [])].sort((a, b) => (a.sort_order as number) - (b.sort_order as number) || String(a.id).localeCompare(String(b.id)));
    for (const d of p.workout_days as Row[]) d.plan_exercises = [...((d.plan_exercises as Row[] | null) ?? [])].sort((a, b) => (a.sort_order as number) - (b.sort_order as number) || String(a.id).localeCompare(String(b.id)));
  }
  const ids = [...new Set(sessions.flatMap(s => ((s.exercise_logs as Row[] | null) ?? []).map(l => l.exercise_id as string | null).filter((x): x is string => !!x)))];
  const exercise_tracking: Export['exercise_tracking'] = {};
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase.from('exercises').select('id, name, tracking_type, equipment, load_convention').in('id', ids.slice(i, i + 200));
      if (error) throw error;
      for (const r of (data ?? []) as { id: string; name: string; tracking_type: string | null; equipment: string | null; load_convention: string | null }[])
        exercise_tracking[r.id] = { name: r.name, tracking_type: r.tracking_type, equipment: r.equipment, load_convention: r.load_convention };
    }
  } catch { missing.push('exercise_tracking'); }
  const clean = (v: unknown): unknown => Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(strip(v as Row)).map(([k, x]) => [k, clean(x)])) : v;
  return {
    exported_at: new Date().toISOString(), app: 'Forgeload', complete: missing.length === 0, missing,
    note: 'Your own plans, workouts and custom exercises. Weights are stored and exported in pounds (kilogram entries are converted). The built-in exercise library is not included. Each exercise_logs entry is one exercise as performed in that workout, with its own prescription (target_sets, target_rep_min, target_rep_max); the same exercise can appear more than once in a workout. plan_exercise_id and sort_order (its plan block and order) are empty for workouts logged before they were recorded. exercise_tracking says how each library exercise is measured: for duration types, reps are seconds; for assisted_reps, weight is the assistance (less is harder).',
    units: { weight: 'pounds (lb)', weight_step_lb: 'pounds (lb)', reps: 'repetitions, or seconds for timed exercises (see exercise_tracking)', rest_seconds: 'seconds', set_type: 'working, warmup, drop, failure, top or backoff' },
    plans: clean(plans) as Row[], sessions: clean(sessions) as Row[], custom_exercises: clean(custom) as Row[], favorites_and_recents: clean(prefs) as Row[],
    training_preferences: clean(tprefs) as Row[], exercise_settings: clean(settings) as Row[], activity_log: clean(events) as Row[],
    schedules: clean(schedules) as Row[], schedule_answers: clean(answers) as Row[], exercise_tracking,
  };
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
