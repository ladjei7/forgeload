import { supabase } from './supabase';
import { orderWorkoutContents } from './exportFormat';
export { setsCsv, orderWorkoutContents } from './exportFormat';

type Row = Record<string, unknown>;

// Reads every row the signed-in user can see (row-level security limits it to their own),
// in pages of 500 so large histories are not cut off.
async function all(table: string, select: string, order = 'created_at'): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase.from(table).select(select).range(from, from + 499);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = (data ?? []) as unknown as Row[];
    out.push(...rows);
    if (rows.length < 500) break;
  }
  void order;
  return out;
}

const strip = (r: Row): Row => { const { user_id: _u, ...rest } = r; void _u; return rest; };

export type Export = {
  exported_at: string; app: string; note: string;
  plans: Row[]; sessions: Row[]; custom_exercises: Row[]; favorites_and_recents: Row[];
  training_preferences: Row[]; activity_log: Row[]; schedules: Row[]; schedule_answers: Row[];
};

export async function buildExport(): Promise<Export> {
  const [plans, sessions, custom, prefs, tprefs, events, schedules, answers] = await Promise.all([
    all('workout_plans', '*, workout_days(*, plan_exercises(*))'),
    all('workout_sessions', '*, workout_days(day_name), exercise_logs(*, exercise_sets(*))'),
    all('exercises', '*').then(r => r.filter(x => x.user_id)),
    all('user_exercise_prefs', '*').catch(() => [] as Row[]),
    all('user_training_prefs', '*').catch(() => [] as Row[]),
    all('user_events', '*').catch(() => [] as Row[]),
    all('plan_schedules', '*', 'updated_at').catch(() => [] as Row[]),
    all('schedule_decisions', '*').catch(() => [] as Row[]),
  ]);
  orderWorkoutContents(sessions);
  const clean = (v: unknown): unknown => Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(strip(v as Row)).map(([k, x]) => [k, clean(x)])) : v;
  return {
    exported_at: new Date().toISOString(), app: 'Forgeload',
    note: 'Your own plans, workouts and custom exercises. Weights are stored and exported in pounds (kilogram entries are converted). The built-in exercise library is not included. Each exercise_logs entry is one exercise as performed in that workout, with its own prescription (target_sets, target_rep_min, target_rep_max); the same exercise can appear more than once in a workout. plan_exercise_id and sort_order (its plan block and order) are empty for workouts logged before they were recorded.',
    plans: clean(plans) as Row[], sessions: clean(sessions) as Row[], custom_exercises: clean(custom) as Row[], favorites_and_recents: clean(prefs) as Row[],
    training_preferences: clean(tprefs) as Row[], activity_log: clean(events) as Row[],
    schedules: clean(schedules) as Row[], schedule_answers: clean(answers) as Row[],
  };
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
