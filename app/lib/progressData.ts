import { supabase } from './supabase';
import type { PSession } from './progressStats';

// Everything Progress reads: every finished workout (in pages, oldest first, fixed order so pages never overlap or
// skip), and how each library exercise is tracked. FL-07: a single "first 500" read used to leave the newest
// workouts out of the month count, streak, records and charts once someone had more than 500.

export const PAGE = 500;
export const MAX_PAGES = 40; // 20,000 workouts; past that Progress says it is showing the first 20,000

export type ProgressRead = { sessions: PSession[]; tracking: Record<string, string>; complete: boolean };

export async function loadProgress(): Promise<ProgressRead> {
  const sessions: PSession[] = [];
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase.from('workout_sessions')
      .select('id, completed_at, is_deload, exercise_logs ( exercise_name, exercise_id, exercise_sets ( reps, weight, set_type, skipped ) )')
      .not('completed_at', 'is', null)
      .order('completed_at', { ascending: true }).order('id', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as PSession[];
    sessions.push(...rows);
    if (rows.length < PAGE) { complete = true; break; }
  }
  const ids = [...new Set(sessions.flatMap(s => (s.exercise_logs ?? []).map(l => l.exercise_id).filter((x): x is string => !!x)))];
  const tracking: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('exercises').select('id, tracking_type').in('id', ids.slice(i, i + 200));
    if (error) throw new Error(error.message); // measuring a lift the wrong way is worse than saying it didn't load
    for (const r of (data ?? []) as { id: string; tracking_type: string | null }[]) if (r.tracking_type) tracking[r.id] = r.tracking_type;
  }
  return { sessions, tracking, complete };
}
