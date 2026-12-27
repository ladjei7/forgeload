import { supabase } from './supabase';
import { readWithOccurrenceColumns } from './schemaCompat';
import { identityOf } from './occurrence';
import { RULES } from './rules';
import { HISTORY_PER_EXERCISE, identityFilter, type Block, type LiveRow } from './liveHistory';

// Reads the newest completed logs of each exercise in today's workout: one small query per exercise, newest
// first by workout completion time with fixed tie-breaks, at most HISTORY_PER_EXERCISE each. The work is bounded
// by the number of exercises, not by how much someone has logged (FL-03: a global unordered limit used to cut off
// the newest workouts once there were more than 500-1,000 matching logs).

export type HistoryRead = { rows: LiveRow[]; failed: boolean };

export async function loadLiveHistory(blocks: Block[], opts: { effort?: boolean; limit?: number } = {}): Promise<HistoryRead> {
  const byIdentity = new Map<string, Block>();
  for (const b of blocks) if (!byIdentity.has(identityOf(b))) byIdentity.set(identityOf(b), b);
  const limit = opts.limit ?? HISTORY_PER_EXERCISE;
  const select = (cols: boolean) => supabase.from('exercise_logs')
    .select(`id, workout_session_id,${cols ? ' plan_exercise_id,' : ''} exercise_name, exercise_id,${opts.effort ? ' effort,' : ''} target_sets, target_rep_min, target_rep_max, workout_sessions!inner(id, completed_at, is_deload), exercise_sets(set_number, reps, weight, set_type, skipped, rir)`);
  const results = await Promise.all([...byIdentity.values()].map(ex => readWithOccurrenceColumns<unknown[]>(cols => select(cols)
    .or(identityFilter(ex))
    .not('workout_sessions.completed_at', 'is', null)
    .order('workout_sessions(completed_at)', { ascending: false })
    .order('workout_session_id', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)).then(r => r, () => ({ data: null, error: { message: 'network' } }))));
  const failed = results.some(r => r.error);
  const rows = results.flatMap(r => (r.data ?? []) as unknown as LiveRow[]);
  // A lift trained often elsewhere can fill the limit before this block's own workouts come up (SCI-02). Only then, ask
  // for this block's newest logs directly.
  const full = new Set([...byIdentity.keys()].filter((_, i) => (results[i].data ?? []).length >= limit));
  const crowded = failed ? [] : blocks.filter(b => full.has(identityOf(b)) && !rows.some(r => r.plan_exercise_id === b.id));
  const own = await Promise.all(crowded.map(b => readWithOccurrenceColumns<unknown[]>(cols => cols
    ? select(cols).eq('plan_exercise_id', b.id).not('workout_sessions.completed_at', 'is', null)
      .order('workout_sessions(completed_at)', { ascending: false }).order('workout_session_id', { ascending: false }).order('id', { ascending: false }).limit(RULES.progression.historyWindow)
    : Promise.resolve({ data: [], error: null })).then(r => r, () => ({ data: null, error: { message: 'network' } }))));
  return { rows: [...rows, ...own.flatMap(r => (r.data ?? []) as unknown as LiveRow[])], failed: failed || own.some(r => r.error) };
}

/** Newest logs per exercise for "best so far" (sets only), at most `limit` each: the record to beat at Finish. */
export const BEST_PER_EXERCISE = 200;
export async function loadBestRows(blocks: Block[], limit = BEST_PER_EXERCISE): Promise<HistoryRead> {
  const byIdentity = new Map<string, Block>();
  for (const b of blocks) if (!byIdentity.has(identityOf(b))) byIdentity.set(identityOf(b), b);
  const results = await Promise.all([...byIdentity.values()].map(ex => Promise.resolve(supabase
    .from('exercise_logs')
    .select('id, workout_session_id, exercise_name, exercise_id, workout_sessions!inner(completed_at, is_deload), exercise_sets(set_number, reps, weight, set_type, skipped)')
    .or(identityFilter(ex))
    .not('workout_sessions.completed_at', 'is', null)
    .order('workout_sessions(completed_at)', { ascending: false })
    .order('workout_session_id', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)).then(r => r, () => ({ data: null, error: { message: 'network' } }))));
  return { rows: results.flatMap(r => (r.data ?? []) as unknown as LiveRow[]), failed: results.some(r => r.error) };
}
