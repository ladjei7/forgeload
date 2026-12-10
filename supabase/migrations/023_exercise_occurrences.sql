-- 023: exercise occurrences (FL-01). REVIEW BEFORE APPLYING. Not applied to any project by this change.
--
-- One exercise_logs row = one exercise OCCURRENCE in a workout (a block): the same lift can appear twice in a
-- workout with different prescriptions, and each block keeps its own log, sets, effort and prescription.
--
-- The app does not depend on these columns for correctness: each block's log id is derived from
-- (workout, plan block, exercise identity), so blocks never share a log even without them, and the app keeps
-- working (reads and writes fall back) on a database without this migration. The columns make the record
-- explicit and durable:
--   plan_exercise_id  which plan block this log was performed from. A snapshot, NOT a foreign key: plan blocks can be
--                     edited or deleted later and the history must survive that unchanged.
--   sort_order        the block's position in the workout when it was logged (0-based), for history and exports.
--
-- Additive only. No existing row is changed: logs written before this stay NULL in both columns, which means
-- "recorded before occurrences were tracked". Nothing is backfilled or inferred from names (see the diagnostic in
-- supabase/diagnostics/fl01_legacy_check.sql for rows that may already be affected).
--
-- Row-level security: unchanged. The existing "own rows" policy on exercise_logs covers every column.
-- Locking: ADD COLUMN with no default on PostgreSQL 11+ is a catalog-only change (no table rewrite).
-- Rollback: supabase/rollbacks/023_exercise_occurrences_rollback.sql (revert the app first; see that file).

alter table public.exercise_logs
  add column if not exists plan_exercise_id uuid,
  add column if not exists sort_order smallint;

do $$ begin
  alter table public.exercise_logs add constraint exercise_logs_sort_order_check check (sort_order is null or sort_order >= 0);
exception when duplicate_object then null; end $$;

comment on column public.exercise_logs.plan_exercise_id is
  'Plan block (plan_exercises.id) this occurrence was performed from, as a snapshot: not a foreign key, survives plan edits. NULL for logs recorded before occurrences were tracked (migration 023).';
comment on column public.exercise_logs.sort_order is
  'Position of this occurrence in its workout when logged (0-based). NULL for logs recorded before migration 023.';

-- History for a plan block is looked up by it; only rows that have one are indexed.
create index if not exists exercise_logs_plan_exercise_idx on public.exercise_logs (plan_exercise_id) where plan_exercise_id is not null;
