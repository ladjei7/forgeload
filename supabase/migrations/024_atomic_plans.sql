-- 024: atomic plan creation and current-plan switching (FL-06, FL-02). REVIEW BEFORE APPLYING.
--
-- Problem: a plan from a template was saved as three separate writes (plan, workouts, exercises). A failure
-- between them left a half-built plan; a retry built another one. A lost answer after a successful save also
-- made a retry build a second copy. Switching the current plan was two writes that could interleave.
--
-- This adds:
--   workout_plans.client_request_id  the id of the request that created the plan (nullable). One request makes
--                                    at most one plan per account (unique per user). Plans made before this,
--                                    or by an older app version, stay NULL.
--   create_plan(...)                 creates a plan with all its workouts and exercises in ONE transaction, or
--                                    nothing. Repeating a request id returns the plan it already made.
--   set_current_plan(plan)           marks exactly one of the caller's plans current, in one statement.
--   plan_exercises prescription check  sets 1-20, reps/seconds 1-600, min <= max. NOT VALID: existing rows are
--                                    not checked or changed (see supabase/diagnostics/phase3_prescription_check.sql).
--
-- Security: both functions are SECURITY INVOKER, so the existing "own rows" policies apply to every row they
-- read or write; they only act for auth.uid() and refuse anonymous callers. Library links (exercise_id) must be
-- exercises the caller can see. Execute is granted to authenticated only.
-- Additive only: no existing row is changed. Older app versions keep working (they never send the new column).
-- The app detects a database without this migration and falls back to its previous writes, now undone on failure.
-- Rollback: supabase/rollbacks/024_atomic_plans_rollback.sql.

alter table public.workout_plans add column if not exists client_request_id uuid;
create unique index if not exists workout_plans_user_request_key
  on public.workout_plans (user_id, client_request_id) where client_request_id is not null;
comment on column public.workout_plans.client_request_id is
  'Id of the app request that created this plan (create_plan). Makes retries return the same plan. NULL for older plans.';

do $$ begin
  alter table public.plan_exercises add constraint plan_exercises_prescription_check
    check (target_sets between 1 and 20 and rep_min between 1 and 600 and rep_max between rep_min and 600) not valid;
exception when duplicate_object then null; end $$;

create or replace function public.create_plan(p_request_id uuid, p_name text, p_current boolean default false, p_days jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_plan uuid;
  v_day uuid;
  v_name text := btrim(coalesce(p_name, ''));
  d jsonb; e jsonb;
  i int := 0; j int;
  v_sets int; v_min int; v_max int; v_ex uuid; v_ex_name text;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if p_request_id is null then raise exception 'request id required' using errcode = '22023'; end if;
  if char_length(v_name) not between 1 and 80 then raise exception 'plan name must be 1-80 characters' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_days, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_days, '[]'::jsonb)) > 14 then
    raise exception 'workouts must be a list of at most 14' using errcode = '22023';
  end if;

  -- Same request again (a retry, or a lost answer): return what it already made.
  select id into v_plan from public.workout_plans where user_id = v_uid and client_request_id = p_request_id;
  if found then return jsonb_build_object('plan_id', v_plan, 'created', false); end if;

  begin
    insert into public.workout_plans (name, is_active, user_id, client_request_id)
      values (v_name, coalesce(p_current, false), v_uid, p_request_id) returning id into v_plan;
  exception when unique_violation then
    -- The same request committed concurrently.
    select id into v_plan from public.workout_plans where user_id = v_uid and client_request_id = p_request_id;
    return jsonb_build_object('plan_id', v_plan, 'created', false);
  end;

  for d in select value from jsonb_array_elements(coalesce(p_days, '[]'::jsonb)) loop
    if char_length(btrim(coalesce(d->>'name', ''))) not between 1 and 60 then
      raise exception 'workout name must be 1-60 characters' using errcode = '22023';
    end if;
    insert into public.workout_days (plan_id, day_name, sort_order, user_id)
      values (v_plan, btrim(d->>'name'), i, v_uid) returning id into v_day;
    j := 0;
    for e in select value from jsonb_array_elements(coalesce(d->'exercises', '[]'::jsonb)) loop
      v_ex_name := btrim(coalesce(e->>'name', ''));
      v_sets := (e->>'sets')::int; v_min := (e->>'rep_min')::int; v_max := (e->>'rep_max')::int;
      v_ex := nullif(e->>'exercise_id', '')::uuid;
      if char_length(v_ex_name) not between 1 and 120 then raise exception 'exercise name must be 1-120 characters' using errcode = '22023'; end if;
      if v_sets is null or v_min is null or v_max is null or v_sets not between 1 and 20 or v_min not between 1 and 600 or v_max not between v_min and 600 then
        raise exception 'invalid prescription for %', v_ex_name using errcode = '22023';
      end if;
      if v_ex is not null and not exists (select 1 from public.exercises x where x.id = v_ex) then
        raise exception 'unknown exercise for %', v_ex_name using errcode = '22023';
      end if;
      insert into public.plan_exercises (workout_day_id, exercise_name, exercise_id, target_sets, rep_min, rep_max, sort_order, user_id)
        values (v_day, v_ex_name, v_ex, v_sets, v_min, v_max, j, v_uid);
      j := j + 1;
    end loop;
    i := i + 1;
  end loop;

  if coalesce(p_current, false) then
    update public.workout_plans set is_active = (id = v_plan) where user_id = v_uid;
  end if;
  return jsonb_build_object('plan_id', v_plan, 'created', true);
end;
$$;

create or replace function public.set_current_plan(p_plan_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from public.workout_plans where id = p_plan_id and user_id = v_uid) then
    raise exception 'plan not found' using errcode = '22023';
  end if;
  -- One statement over all of the caller's plans: concurrent switches end with exactly one current plan.
  update public.workout_plans set is_active = (id = p_plan_id) where user_id = v_uid;
  return p_plan_id;
end;
$$;

revoke all on function public.create_plan(uuid, text, boolean, jsonb) from public, anon;
revoke all on function public.set_current_plan(uuid) from public, anon;
grant execute on function public.create_plan(uuid, text, boolean, jsonb) to authenticated;
grant execute on function public.set_current_plan(uuid) to authenticated;
