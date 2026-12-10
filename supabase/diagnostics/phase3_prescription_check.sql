-- Read-only. Run before 024 (and before ever validating plan_exercises_prescription_check).
-- Counts plan exercises the new check would refuse on their next update, and plans with more than one "current".
select
  (select count(*) from public.plan_exercises) as plan_exercises,
  (select count(*) from public.plan_exercises
     where not (target_sets between 1 and 20 and rep_min between 1 and 600 and rep_max between rep_min and 600)) as outside_check,
  (select count(*) from (select user_id from public.workout_plans where is_active group by user_id having count(*) > 1) t) as users_with_several_current,
  (select count(*) from (select user_id from public.workout_plans group by user_id having count(*) filter (where is_active) = 0) t) as users_with_no_current;
