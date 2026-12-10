// Usage (outside the app, needs @electric-sql/pglite in a scratch folder):
//   node tests/db/migration024.mjs supabase/migrations/024_atomic_plans.sql supabase/rollbacks/024_atomic_plans_rollback.sql
// Runs migration 024 against a real Postgres (PGlite) with the production table shapes, policies and roles.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
const MIG = fs.readFileSync(process.argv[2], 'utf8');
const RB = fs.readFileSync(process.argv[3], 'utf8');
const db = new PGlite();
const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
const results = []; const ok = (name, cond, extra) => results.push({ ok: !!cond, name, ...(extra === undefined ? {} : { extra }) });

await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
insert into auth.users values ('${A}'), ('${B}');
create table public.exercises (id uuid primary key default gen_random_uuid(), name text not null, user_id uuid references auth.users(id));
create table public.workout_plans (id uuid primary key default gen_random_uuid(), name text not null, is_active boolean default true,
  created_at timestamptz default now(), user_id uuid not null default auth.uid() references auth.users(id));
create table public.workout_days (id uuid primary key default gen_random_uuid(), plan_id uuid not null references public.workout_plans(id) on delete cascade,
  day_name text not null, sort_order int not null default 0, user_id uuid not null default auth.uid() references auth.users(id));
create table public.plan_exercises (id uuid primary key default gen_random_uuid(), workout_day_id uuid not null references public.workout_days(id) on delete cascade,
  exercise_name text not null, target_sets int not null, rep_min int not null, rep_max int not null, sort_order int not null default 0,
  user_id uuid not null default auth.uid() references auth.users(id), exercise_id uuid references public.exercises(id) on delete set null);
create table public.workout_sessions (id uuid primary key default gen_random_uuid(), workout_day_id uuid references public.workout_days(id) on delete set null,
  day_name text, user_id uuid not null default auth.uid(), completed_at timestamptz);
alter table public.exercises enable row level security; alter table public.workout_plans enable row level security;
alter table public.workout_days enable row level security; alter table public.plan_exercises enable row level security;
alter table public.workout_sessions enable row level security;
create policy "visible" on public.exercises for select using (user_id is null or user_id = (select auth.uid()));
create policy "own rows" on public.workout_plans for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.workout_days for all using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and exists (select 1 from public.workout_plans p where p.id = plan_id and p.user_id = (select auth.uid())));
create policy "own rows" on public.plan_exercises for all using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and exists (select 1 from public.workout_days d where d.id = workout_day_id and d.user_id = (select auth.uid())));
create policy "own rows" on public.workout_sessions for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on public.exercises to anon;
-- Library and data that exists before the migration (one row outside the new check, from before validation).
insert into public.exercises (id, name) values ('00000000-0000-4000-8000-0000000000e1', 'Bench Press');
insert into public.exercises (id, name, user_id) values ('00000000-0000-4000-8000-0000000000e2', 'B private lift', '${B}');
insert into public.workout_plans (id, name, is_active, user_id) values ('00000000-0000-4000-8000-0000000000p1', 'Old plan', true, '${A}');
insert into public.workout_days (id, plan_id, day_name, user_id) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000p1', 'Old day', '${A}');
insert into public.plan_exercises (workout_day_id, exercise_name, target_sets, rep_min, rep_max, user_id) values ('00000000-0000-4000-8000-0000000000d1', 'Legacy odd row', 3, 12, 8, '${A}');
insert into public.workout_sessions (workout_day_id, day_name, user_id, completed_at) values ('00000000-0000-4000-8000-0000000000d1', 'Old day', '${A}', now());
`.replaceAll('0000000000p1', '0000000000f1'));

await db.exec(MIG);
ok('migration applies', true);
await db.exec(MIG);
ok('migration is safe to re-run', true);

const as = async (uid, sql, params = []) => {
  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return { rows: (await db.query(sql, params)).rows }; } catch (e) { return { error: e.message }; } finally { await db.exec('reset role'); }
};
const count = async (sql) => Number((await db.query(sql)).rows[0].n);
const day = (name, ex) => ({ name, exercises: ex });
const ex = (name, sets, a, b, id = null) => ({ name, exercise_id: id, sets, rep_min: a, rep_max: b });
const R1 = '11111111-1111-4111-8111-111111111111', R2 = '22222222-2222-4222-8222-222222222222';
const call = (uid, rid, name, current, days) => as(uid, 'select public.create_plan($1, $2, $3, $4::jsonb) as r', [rid, name, current, JSON.stringify(days)]);
const plansOf = uid => count(`select count(*) n from public.workout_plans where user_id = '${uid}'`);

const before = { plans: await plansOf(A), days: await count('select count(*) n from public.workout_days'), ex: await count('select count(*) n from public.plan_exercises') };

// Fails at the second workout: nothing from the first workout may remain.
let r = await call(A, R1, 'PPL', false, [day('Push', [ex('Bench Press', 3, 6, 10, '00000000-0000-4000-8000-0000000000e1')]), day('Pull', [ex('Row', 3, 12, 8)])]);
ok('invalid prescription in workout 2 is refused', r.error && /invalid prescription for Row/.test(r.error), r.error);
ok('...and nothing was saved', await plansOf(A) === before.plans && await count('select count(*) n from public.workout_days') === before.days);

// Retry the same request, fixed: one whole plan.
r = await call(A, R1, 'PPL', false, [day('Push', [ex('Bench Press', 3, 6, 10, '00000000-0000-4000-8000-0000000000e1')]), day('Pull', [ex('Row', 3, 8, 12), ex('Plank', 2, 30, 60)])]);
ok('retry creates the whole plan', r.rows?.[0].r.created === true, r);
const pid = r.rows?.[0].r.plan_id;
ok('plan has 2 workouts and 3 exercises, in order', await count(`select count(*) n from public.workout_days where plan_id = '${pid}'`) === 2
  && await count(`select count(*) n from public.plan_exercises e join public.workout_days d on d.id = e.workout_day_id where d.plan_id = '${pid}'`) === 3
  && (await db.query(`select string_agg(d.day_name || ':' || e.exercise_name || '#' || e.sort_order, ',' order by d.sort_order, e.sort_order) s from public.plan_exercises e join public.workout_days d on d.id = e.workout_day_id where d.plan_id = '${pid}'`)).rows[0].s === 'Push:Bench Press#0,Pull:Row#0,Pull:Plank#1');
ok('rows belong to A', await count(`select count(*) n from public.plan_exercises e join public.workout_days d on d.id = e.workout_day_id where d.plan_id = '${pid}' and e.user_id = '${A}' and d.user_id = '${A}'`) === 3);
ok('not current (p_current false): old plan still current', (await db.query(`select string_agg(name, ',') s from public.workout_plans where user_id = '${A}' and is_active`)).rows[0].s === 'Old plan');

// Same request again (lost answer): same plan, nothing new.
r = await call(A, R1, 'PPL', false, [day('Push', [])]);
ok('same request again returns the same plan, created=false', r.rows?.[0].r.plan_id === pid && r.rows?.[0].r.created === false, r);
ok('...and makes nothing new', await plansOf(A) === before.plans + 1);

// A deliberately separate request: a second plan, made current atomically.
r = await call(A, R2, 'PPL', true, [day('Push', [ex('Bench Press', 3, 6, 10)])]);
ok('a distinct request makes a second plan', r.rows?.[0].r.created === true && r.rows[0].r.plan_id !== pid);
const pid2 = r.rows?.[0].r.plan_id;
ok('p_current: exactly the new plan is current', (await db.query(`select array_agg(id) a from public.workout_plans where user_id = '${A}' and is_active`)).rows[0].a.join() === pid2);

// Same request id from another account is independent (unique per account) and cannot see A's plan.
r = await call(B, R1, 'B plan', false, []);
ok('B with the same request id gets its own plan', r.rows?.[0].r.created === true && r.rows[0].r.plan_id !== pid);

// Library links must be visible to the caller.
r = await call(A, '33333333-3333-4333-8333-333333333333', 'X', false, [day('D', [ex('Sneaky', 3, 8, 12, '00000000-0000-4000-8000-0000000000e2')])]);
ok("A cannot link B's private exercise", r.error && /unknown exercise/.test(r.error), r.error);

// Other refusals.
ok('anonymous caller refused', /not signed in/.test((await call(null, '44444444-4444-4444-8444-444444444444', 'X', false, [])).error ?? ''));
ok('missing request id refused', /request id required/.test((await as(A, `select public.create_plan(null, 'X', false, '[]'::jsonb)`)).error ?? ''));
ok('blank name refused', /1-80/.test((await call(A, '55555555-5555-4555-8555-555555555555', '  ', false, [])).error ?? ''));
ok('15 workouts refused', /at most 14/.test((await call(A, '66666666-6666-4666-8666-666666666666', 'X', false, Array.from({ length: 15 }, (_, i) => day('D' + i, [])))).error ?? ''));
ok('21 sets refused', /invalid prescription/.test((await call(A, '77777777-7777-4777-8777-777777777777', 'X', false, [day('D', [ex('E', 21, 8, 12)])])).error ?? ''));
ok('non-numeric sets refused', !!(await call(A, '88888888-8888-4888-8888-888888888888', 'X', false, [day('D', [{ name: 'E', sets: 'three', rep_min: 8, rep_max: 12 }])])).error);
await db.exec('reset role; set role anon;');
let anonErr = null; try { await db.query(`select public.create_plan('99999999-9999-4999-8999-999999999999', 'X', false, '[]'::jsonb)`); } catch (e) { anonErr = e.message; } await db.exec('reset role');
ok('anon role has no execute permission', /permission denied/.test(anonErr ?? ''), anonErr);

// set_current_plan.
r = await as(A, 'select public.set_current_plan($1) as r', [pid]);
ok('set_current_plan: exactly one current', !r.error && (await db.query(`select array_agg(id) a from public.workout_plans where user_id = '${A}' and is_active`)).rows[0].a.join() === pid);
const bPlan = (await db.query(`select id from public.workout_plans where user_id = '${B}' limit 1`)).rows[0].id;
r = await as(A, 'select public.set_current_plan($1) as r', [bPlan]);
ok("A cannot make B's plan current", /plan not found/.test(r.error ?? ''));
ok("...and B's plan is untouched", (await db.query(`select is_active from public.workout_plans where id = '${bPlan}'`)).rows[0].is_active === false);

// Direct writes: the new check refuses bad prescriptions; the legacy odd row is still there.
r = await as(A, `insert into public.plan_exercises (workout_day_id, exercise_name, target_sets, rep_min, rep_max) select id, 'Bad', 0, 8, 12 from public.workout_days where plan_id = '${pid}' limit 1`);
ok('direct insert of 0 sets refused by the check', /plan_exercises_prescription_check/.test(r.error ?? ''), r.error);
ok('existing row outside the check is kept (NOT VALID)', await count(`select count(*) n from public.plan_exercises where exercise_name = 'Legacy odd row'`) === 1);

// Deleting a plan keeps completed history.
await as(A, `delete from public.workout_plans where name = 'Old plan'`);
ok('history survives deleting its plan', await count(`select count(*) n from public.workout_sessions where day_name = 'Old day' and workout_day_id is null and completed_at is not null`) === 1);

// Rollback, then re-apply.
await db.exec(RB);
ok('rollback runs', await count(`select count(*) n from pg_proc where proname in ('create_plan','set_current_plan')`) === 0
  && await count(`select count(*) n from information_schema.columns where table_name = 'workout_plans' and column_name = 'client_request_id'`) === 0);
ok('rollback keeps every plan', await count('select count(*) n from public.workout_plans') >= 3);
await db.exec(MIG);
ok('re-apply after rollback', await count(`select count(*) n from pg_proc where proname = 'create_plan'`) === 1);

console.log(results.map(x => `${x.ok ? 'PASS' : 'FAIL'}  ${x.name}${x.ok || x.extra === undefined ? '' : '  ' + JSON.stringify(x.extra)}`).join('\n'));
console.log(`${results.filter(x => x.ok).length}/${results.length} passed`);
process.exit(results.every(x => x.ok) ? 0 : 1);
