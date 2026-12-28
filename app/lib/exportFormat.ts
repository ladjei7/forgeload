// Pure parts of the data export (ordering and CSV), unit tested without a database.
import { localParts } from './dates.ts';
import { trackingOr } from './movements.ts';

type Row = Record<string, unknown>;

/**
 * Each workout's exercises in workout order (logs saved before occurrences were recorded keep the order they came in),
 * and each exercise's sets by number then id. One log = one exercise occurrence (block), with its own prescription.
 * Mutates and returns `sessions`.
 */
export function orderWorkoutContents(sessions: Row[]): Row[] {
  for (const s of sessions) {
    const logs = ((s.exercise_logs as Row[] | null) ?? []).map((l, i) => ({ l, i }))
      .sort((a, b) => ((a.l.sort_order as number | null) ?? 1e9) - ((b.l.sort_order as number | null) ?? 1e9) || a.i - b.i).map(x => x.l);
    for (const l of logs) l.exercise_sets = [...((l.exercise_sets as Row[] | null) ?? [])].sort((a, b) => (a.set_number as number) - (b.set_number as number) || String(a.id).localeCompare(String(b.id)));
    s.exercise_logs = logs;
  }
  return sessions;
}

const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** reps or seconds; what the weight means (an external load, weight added to bodyweight, or assistance). */
export function measureColumns(tracking: string | null | undefined, weight: number): [string, string] {
  const seconds = tracking === 'duration' || tracking === 'weight_duration' || tracking === 'distance_duration';
  const meaning = tracking === 'assisted_reps' ? 'assistance' : tracking === 'added_weight_reps' || (tracking === 'bodyweight_reps' && weight > 0) ? 'added_to_bodyweight'
    : weight > 0 ? 'load' : 'bodyweight';
  return [seconds ? 'seconds' : 'reps', meaning];
}

export function setsCsv(x: { sessions: Row[]; exercise_tracking?: Record<string, { tracking_type: string | null }> }): string {
  // The first ten columns are unchanged; the rest were added later and only ever appended (FL-01, FL-09/12):
  // repeated exercises stay distinguishable, and reps_measure says whether "reps" are seconds, weight_meaning
  // whether the weight is a load, added weight or assistance.
  const lines = ['date,time,workout,deload,exercise,set,weight_lb,reps,rir,effort,order_in_workout,prescribed_sets,prescribed_reps,set_type,exercise_log_id,set_id,reps_measure,weight_meaning'];
  for (const s of x.sessions) {
    const logs = (s.exercise_logs as Row[] | null) ?? [];
    const day = (s.day_name as string | null) ?? ((s.workout_days as Row | Row[] | null) && (Array.isArray(s.workout_days) ? (s.workout_days as Row[])[0] : s.workout_days as Row))?.day_name;
    for (const l of logs) for (const st of ((l.exercise_sets as Row[] | null) ?? []))
      lines.push([...localParts(s.completed_at as string | null, s.session_date as string | null), day, s.is_deload ? 'yes' : 'no', l.exercise_name, st.set_number, st.weight, st.reps, st.rir, l.effort,
        l.sort_order == null ? '' : (l.sort_order as number) + 1, l.target_sets,
        l.target_rep_min == null ? '' : l.target_rep_max != null && l.target_rep_max !== l.target_rep_min ? `${l.target_rep_min}-${l.target_rep_max}` : l.target_rep_min,
        st.set_type, l.id, st.id, ...measureColumns(trackingOr(l.exercise_id ? x.exercise_tracking?.[l.exercise_id as string]?.tracking_type : null, String(l.exercise_name ?? '')), Number(st.weight) || 0)].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}

