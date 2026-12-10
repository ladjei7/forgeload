// Migration 023 adds exercise_logs.plan_exercise_id and exercise_logs.sort_order (the snapshot of which plan block a
// logged occurrence came from, and its order in the workout). The app must keep working on a database that doesn't
// have them yet: correctness of FL-01 rests on the derived log id; the columns make the record explicit.

/** A PostgREST/Postgres error saying one of the 023 columns doesn't exist. */
export function isMissingOccurrenceColumn(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (err.code === 'PGRST204' || err.code === '42703' || /column/i.test(err.message ?? '')) && /plan_exercise_id|sort_order/.test(err.message ?? '');
}

let missing = false;
export const occurrenceColumnsKnownMissing = () => missing;

/**
 * Run a read that selects the 023 columns; if the database doesn't have them, run the same read without them.
 * `build(withColumns)` returns the query.
 */
export async function readWithOccurrenceColumns<T>(build: (withColumns: boolean) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>):
  Promise<{ data: T | null; error: { code?: string; message?: string } | null; withColumns: boolean }> {
  if (!missing) {
    const r = await build(true);
    if (!r.error || !isMissingOccurrenceColumn(r.error)) return { data: (r.data ?? null) as T | null, error: r.error, withColumns: true };
    missing = true;
  }
  const r = await build(false);
  return { data: (r.data ?? null) as T | null, error: r.error, withColumns: false };
}
