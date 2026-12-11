-- Read-only. First supervised cohort: did people finish a first workout, and come back for a second?
-- Run on production only with the owner's approval. Returns counts per signup week; no names or emails.
with people as (
  select u.id, date_trunc('week', u.created_at) as signup_week, u.created_at from auth.users u
),
done as (
  select s.user_id, s.completed_at, row_number() over (partition by s.user_id order by s.completed_at) as n
  from public.workout_sessions s
  where s.completed_at is not null
    and exists (select 1 from public.exercise_logs l join public.exercise_sets x on x.exercise_log_id = l.id where l.workout_session_id = s.id)
)
select p.signup_week::date as signup_week,
  count(*) as signed_up,
  count(d1.user_id) as finished_workout_1,
  count(d1.user_id) filter (where d1.completed_at < p.created_at + interval '7 days') as finished_workout_1_within_7_days,
  count(d2.user_id) as finished_workout_2,
  count(d2.user_id) filter (where d2.completed_at < d1.completed_at + interval '14 days') as returned_within_14_days
from people p
left join done d1 on d1.user_id = p.id and d1.n = 1
left join done d2 on d2.user_id = p.id and d2.n = 2
group by 1 order by 1;
