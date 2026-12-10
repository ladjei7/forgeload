-- Rollback for 023_exercise_occurrences.sql. NOT a forward migration: run by hand only if 023 must be undone.
--
-- Order matters:
--   1. Revert the app first (deploy a version from before the occurrence change, or keep the new one: it detects a
--      missing column and stops sending/reading these two fields).
--   2. Only then, if the columns must go, run this.
--
-- What is lost: only the two snapshot columns (which plan block a log came from, and its order in the workout) for logs
-- written after 023. Every log, set, prescription, effort answer and RIR value stays. Logs keep their derived ids, so
-- blocks remain separate records; only the explicit block reference and order are gone.
--
-- Usually the safer choice is to leave the columns in place (they are nullable and unused by older app versions).

drop index if exists public.exercise_logs_plan_exercise_idx;
alter table public.exercise_logs drop constraint if exists exercise_logs_sort_order_check;
alter table public.exercise_logs drop column if exists sort_order;
alter table public.exercise_logs drop column if exists plan_exercise_id;
