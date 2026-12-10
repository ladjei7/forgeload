-- FL-01 legacy check. READ ONLY: counts only, changes nothing, returns no workout contents.
-- Finds history that may already be affected by the shared-log defect (one log for two blocks of the same lift).
-- Run per project (dev first). On production, run only with the owner's approval.
with dup_numbers as (   -- a log holding two sets with the same set number: the signature of two blocks merged
  select exercise_log_id from public.exercise_sets group by exercise_log_id, set_number having count(*) > 1
), repeated_days as (    -- plan days that list the same lift more than once (the precondition)
  select workout_day_id from public.plan_exercises
  group by workout_day_id, coalesce(exercise_id::text, 'name:' || lower(trim(exercise_name))) having count(*) > 1
), over_prescribed as (  -- logs with more sets than their prescription, on a day that repeats that lift
  select l.id from public.exercise_logs l
  join public.workout_sessions s on s.id = l.workout_session_id
  where s.workout_day_id in (select workout_day_id from repeated_days)
    and l.target_sets is not null
    and (select count(*) from public.exercise_sets x where x.exercise_log_id = l.id) > l.target_sets
)
select
  (select count(*) from public.exercise_logs)                                        as total_logs,
  (select count(distinct exercise_log_id) from dup_numbers)                          as logs_with_duplicate_set_numbers,
  (select count(distinct l.user_id) from public.exercise_logs l where l.id in (select exercise_log_id from dup_numbers)) as people_affected,
  (select count(*) from repeated_days)                                               as plan_days_repeating_a_lift,
  (select count(*) from public.workout_sessions where workout_day_id in (select workout_day_id from repeated_days)) as workouts_on_those_days,
  (select count(*) from over_prescribed)                                             as logs_over_prescription_on_those_days,
  (select count(*) from public.workout_sessions where completed_at is null)          as open_workouts_now;
