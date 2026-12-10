-- Rollback for 024_atomic_plans.sql. NOT a forward migration: run by hand only if 024 must be undone.
--
-- Order: the app needs no revert first. When the functions are missing it falls back to its previous
-- separate writes (each failure undone by deleting the partial plan), so it keeps working either way.
--
-- What is lost: only the request ids on plans created after 024 (retries of an old request could then make a
-- second plan) and the prescription check on plan exercises. Every plan, workout, exercise and logged set stays.

drop function if exists public.create_plan(uuid, text, boolean, jsonb);
drop function if exists public.set_current_plan(uuid);
alter table public.plan_exercises drop constraint if exists plan_exercises_prescription_check;
drop index if exists public.workout_plans_user_request_key;
alter table public.workout_plans drop column if exists client_request_id;
