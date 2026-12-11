// Database contract check (CI): rebuild the production schema from the repository on a clean Postgres (PGlite) and
// check it has every column and function the app uses.
//   supabase/schema/baseline.sql (production as of 2026-11-04, after 001-010) + supabase/migrations/011.. in order
// Supabase-only pieces (auth, vault, pg_net, pg_cron) are stubbed; everything else is real Postgres 17.
// Usage (needs @electric-sql/pglite installed next to a copy of this file, see .github/workflows/ci.yml):
//   node replay.mjs <repo root>
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] ?? '.';
const migDir = path.join(root, 'supabase/migrations');
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
const results = [];
const ok = (name, cond, extra) => { results.push({ ok: !!cond, name }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond || extra === undefined ? '' : '  ' + JSON.stringify(extra)}`); };

// ---- Supabase platform stand-ins ----
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema extensions; create schema vault; create schema net; create schema cron;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_setting('request.jwt.claim.role', true) $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth, extensions to anon, authenticated, service_role;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret, description from vault.secrets;
create function vault.create_secret(s text, n text, d text default null) returns uuid language sql as $$ insert into vault.secrets (name, secret, description) values (n, s, d) returning id $$;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.unschedule(j bigint) returns boolean language sql as $$ delete from cron.job where jobid = j returning true $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;
`);
// pgcrypto's gen_random_bytes is referenced as extensions.gen_random_bytes
const stub = sql => sql
  .replace(/create extension if not exists pg_trgm with schema extensions;/gi, "create extension if not exists pg_trgm with schema extensions;")
  .replace(/^[ \t]*(drop|create) extension (if (not )?exists )?pg_(net|cron)[^;]*;/gim, '-- (stubbed: $&)');
await db.exec('create extension if not exists pgcrypto with schema extensions;');

// ---- Rules for the migrations folder ----
const inFolder = fs.readdirSync(migDir);
ok('no rollback script inside migrations/ (a migration tool would run it forward)', !inFolder.some(f => /rollback/i.test(f)), inFolder.filter(f => /rollback/i.test(f)));
ok('migration files are numbered NNN_name.sql', inFolder.every(f => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)), inFolder.filter(f => !/^\d{3}_[a-z0-9_]+\.sql$/.test(f)));
const newer = inFolder.filter(f => +f.slice(0, 3) >= 23);
const rb = fs.readdirSync(path.join(root, 'supabase/rollbacks'));
ok('every migration from 023 on has a rollback in supabase/rollbacks/', newer.every(f => rb.some(r => r.startsWith(f.slice(0, 3)))), newer.filter(f => !rb.some(r => r.startsWith(f.slice(0, 3)))));

// ---- Replay ----
const baseline = fs.readFileSync(path.join(root, 'supabase/schema/baseline.sql'), 'utf8');
try { await db.exec(stub(baseline)); ok('baseline.sql applies on a clean database', true); } catch (e) { ok('baseline.sql applies on a clean database', false, e.message); }
const files = inFolder.filter(f => /^\d{3}_.+\.sql$/.test(f) && !/rollback/i.test(f) && +f.slice(0, 3) >= 11).sort();
for (const f of files) {
  try { await db.exec(stub(fs.readFileSync(path.join(migDir, f), 'utf8'))); ok(`${f} applies`, true); }
  catch (e) { ok(`${f} applies`, false, e.message); }
}
// Migrations must be forward-only and replayable: re-running the newest ones (the ones written for re-runs) is safe.
for (const f of files.filter(f => +f.slice(0, 3) >= 23)) {
  try { await db.exec(stub(fs.readFileSync(path.join(migDir, f), 'utf8'))); ok(`${f} is safe to run twice`, true); }
  catch (e) { ok(`${f} is safe to run twice`, false, e.message); }
}

// ---- Contract: what the app reads and writes (same list as tests/smoke/hosted.cjs) ----
const CONTRACT = JSON.parse(fs.readFileSync(path.join(root, 'tests/contract/schema.json'), 'utf8'));
const cols = (await db.query(`select table_name, column_name from information_schema.columns where table_schema = 'public'`)).rows;
const have = new Set(cols.map(r => `${r.table_name}.${r.column_name}`));
const missing = Object.entries(CONTRACT.tables).flatMap(([t, list]) => list.split(',').map(c => `${t}.${c}`).filter(x => !have.has(x)));
ok(`every column the app uses exists (${Object.values(CONTRACT.tables).join(',').split(',').length} columns)`, missing.length === 0, missing);
const fns = new Set((await db.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace`)).rows.map(r => r.proname));
const missingFns = CONTRACT.functions.filter(f => !fns.has(f));
ok(`every function the app calls exists (${CONTRACT.functions.length})`, missingFns.length === 0, missingFns);
const rls = (await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).rows.map(r => r.relname);
ok('row-level security is on for every table', rls.length === 0, rls);
const anonExec = (await db.query(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1) and has_function_privilege('anon', p.oid, 'execute')`, [CONTRACT.authenticatedOnly])).rows.map(r => r.proname);
ok('signed-out callers cannot run account functions', anonExec.length === 0, anonExec);

const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} database contract checks passed`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Database contract (baseline + ${files.length} migrations on Postgres)\n\n${results.length - failed}/${results.length} passed\n\n${results.map(r => `- ${r.ok ? 'pass' : '**FAIL**'}: ${r.name}`).join('\n')}\n`);
process.exit(failed ? 1 : 0);
