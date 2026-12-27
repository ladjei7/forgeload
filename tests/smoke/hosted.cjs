// Hosted smoke test for one deployed release candidate (a Vercel preview or production deployment).
// Read-only, except the starter-plan check (step 5), which needs SMOKE_WRITE=true and runs only on forgeload-dev. Run by CI on every successful deployment; runs by hand too:
//   BASE_URL=https://... EXPECT_SHA=<commit> EXPECT_PROJECT=<supabase ref> node tests/smoke/hosted.cjs
// Optional: SMOKE_EMAIL + SMOKE_PASSWORD (a disposable test account on the database this deployment uses) to sign in
// and open every main screen; PROBE_DB=true to check the database schema the app needs (anonymous, zero rows read);
// VERCEL_BYPASS for previews behind Vercel deployment protection.
const { chromium, devices } = require('playwright');
const fs = require('fs');

const env = k => (process.env[k] ?? '').trim();
const BASE = env('BASE_URL').replace(/\/$/, ''), SHA = env('EXPECT_SHA'), PROJECT = env('EXPECT_PROJECT');
const KNOWN = { lwngtnwpycohbqimwqoh: 'forgeload-dev', ltvhszozgzgymsbexgps: 'production' };
const headers = env('VERCEL_BYPASS') ? { 'x-vercel-protection-bypass': env('VERCEL_BYPASS'), 'x-vercel-set-bypass-cookie': 'true' } : {};
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: ok === true ? true : ok === false ? false : ok, detail }); console.log(`${ok === 'skip' ? 'SKIP' : ok ? 'PASS' : 'FAIL'}  ${name}${ok === true ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };

// What the app reads and writes (columns and functions). A missing one means this build and its database disagree.
const CONTRACT = {
  workout_plans: 'id,name,is_active,created_at,client_request_id',
  workout_days: 'id,plan_id,day_name,sort_order',
  plan_exercises: 'id,workout_day_id,exercise_name,exercise_id,target_sets,rep_min,rep_max,sort_order',
  workout_sessions: 'id,workout_day_id,session_date,started_at,completed_at,created_at,day_name,is_deload,notes',
  exercise_logs: 'id,workout_session_id,exercise_name,exercise_id,effort,target_sets,target_rep_min,target_rep_max,plan_exercise_id,sort_order',
  exercise_sets: 'id,exercise_log_id,set_number,reps,weight,rir,set_type,skipped,completed',
  exercises: 'id,name,tracking_type,load_convention,equipment,mechanic,instructions,muscle_group,is_unilateral,user_id',
  exercise_settings: 'exercise_key,weight_step_lb,rest_seconds,updated_at',
  user_training_prefs: 'user_id,comfort,ask_effort,track_rir,unit,deload_until',
  user_events: 'id,kind,payload,created_at',
  plan_schedules: 'plan_id,mode,week_start,slots',
  schedule_decisions: 'id,plan_id,occurrence_date,workout_day_id,action',
};
// Functions checked without running them: anonymous callers have no permission, so the database answers
// "permission denied" (it exists) or "not found" (it doesn't).
const RPC = { create_plan: { p_request_id: null, p_name: null, p_current: false, p_days: [] }, set_current_plan: { p_plan_id: null } };

(async () => {
  if (!BASE) { console.error('BASE_URL is required'); process.exit(2); }
  // 1. Which build is this, and which database does it use?
  let version = null;
  try { const r = await fetch(`${BASE}/api/version`, { headers }); version = r.ok ? await r.json() : { status: r.status }; } catch (e) { version = { error: String(e) }; }
  check('Build identity readable at /api/version', !!version?.commit, version);
  if (SHA) check('Deployed commit is the release candidate', version?.commit === SHA, { deployed: version?.commit, expected: SHA });
  if (PROJECT) check(`Uses the expected database (${KNOWN[PROJECT] ?? PROJECT})`, version?.supabaseProject === PROJECT, { uses: version?.supabaseProject, expected: PROJECT });

  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], extraHTTPHeaders: headers });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  // 2. Isolation: the shipped JavaScript talks to exactly one Supabase project.
  const bundles = await p.evaluate(async () => Promise.all([...document.scripts].map(s => s.src).filter(Boolean).map(async s => fetch(s).then(r => r.text()))));
  const all = bundles.join('\n');
  const clientHosts = [...new Set([...all.matchAll(/"https:\/\/([a-z0-9]{20})\.supabase\.co"/g)].map(m => m[1]))];
  const isolated = clientHosts.length === 1 && (!PROJECT || clientHosts[0] === PROJECT);
  check('Bundle is wired to one database only, the expected one', isolated, clientHosts.map(h => KNOWN[h] ?? h));
  // Wrong database: stop here. Never probe it or sign in to it (it may be production).
  if (!isolated) { check('Database schema check', 'skip', 'not run: wrong database'); check('Signed-in screens', 'skip', 'not run: wrong database'); return finish(b, version, errs); }
  const key = all.match(/sb_publishable_[A-Za-z0-9_-]{20,}/)?.[0] ?? all.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/)?.[0] ?? null;

  // 3. Schema compatibility: every column and function this build needs exists in its database.
  if (env('PROBE_DB') === 'true' && clientHosts.length === 1 && key) {
    const api = `https://${clientHosts[0]}.supabase.co/rest/v1`;
    const h = { apikey: key, Authorization: `Bearer ${key}` };
    const missing = [];
    for (const [table, cols] of Object.entries(CONTRACT)) {
      const r = await fetch(`${api}/${table}?select=${cols}&limit=0`, { headers: h });
      if (!r.ok) { const e = await r.json().catch(() => ({})); if (e.code !== '42501') missing.push(`${table}: ${e.code ?? r.status} ${e.message ?? ''}`.trim()); }
    }
    for (const [fn, args] of Object.entries(RPC)) {
      const r = await fetch(`${api}/rpc/${fn}`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
      const e = await r.json().catch(() => ({}));
      if (e.code === 'PGRST202' || e.code === '42883') missing.push(`rpc ${fn}: ${e.code}`);
    }
    check(`Database has every column and function this build uses (${Object.keys(CONTRACT).length} tables, ${Object.keys(RPC).length} functions)`, missing.length === 0, missing);
  } else check('Database schema check', 'skip', env('PROBE_DB') === 'true' ? 'no client key found in the bundle' : 'PROBE_DB not set');

  // 4. Signed-in pass through every main screen (read-only).
  if (env('SMOKE_EMAIL') && env('SMOKE_PASSWORD')) {
    await p.locator('input[type=email]').fill(env('SMOKE_EMAIL'));
    await p.locator('input[type=password]').fill(env('SMOKE_PASSWORD'));
    await p.locator('input[type=password]').press('Enter');
    await p.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {});
    check('Signs in', !p.url().includes('/login'), p.url());
    const bad = /Couldn.t load|didn.t load|Something went wrong|Could not load/;
    for (const [path, expect] of [['/', /UP NEXT|Start with a plan|IN PROGRESS/i], ['/log', /Start workout|Workout in progress|Start a workout/i], ['/plan', /Your plan/], ['/progress', /Progress/], ['/history', /All workouts/], ['/library', /Library\s*\n?\s*\+ New/], ['/settings', /SIGNED IN|Signed in|Sign out/i]]) {
      await p.goto(`${BASE}${path}`, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
      const t = await p.locator('main').innerText().catch(() => '');
      check(`Opens ${path}`, expect.test(t) && !bad.test(t), t.split('\n').filter(Boolean).slice(0, 3).join(' | '));
    }
    // 5. Starter plan, written and removed again. Only with SMOKE_WRITE, only when this is the exact release candidate, and
    // only on forgeload-dev: the server, the shipped JavaScript and the expected project must all say so.
    const DEV = 'lwngtnwpycohbqimwqoh';
    const mayWrite = !!SHA && version?.commit === SHA && [PROJECT, version?.supabaseProject, clientHosts[0]].every(x => x === DEV) && version?.environment !== 'production' && !p.url().includes('/login') && !!key;
    if (env('SMOKE_WRITE') !== 'true') check('Starter plan on the hosted preview', 'skip', 'SMOKE_WRITE not set');
    else if (!mayWrite) check('Starter plan on the hosted preview', false, 'not run: commit and forgeload-dev were not both confirmed');
    else await require('./starterPlan.cjs')(p, { BASE, rest: `https://${DEV}.supabase.co/rest/v1`, key, check });
    await p.goto(`${BASE}/settings`, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: /^Sign out$/ }).click().catch(() => {});
    await p.waitForTimeout(2500);
    check('Signs out', p.url().includes('/login'), p.url());
  } else check('Signed-in screens', 'skip', 'SMOKE_EMAIL / SMOKE_PASSWORD not set');
  return finish(b, version, errs);
})().catch(e => { console.error(e); process.exit(1); });

async function finish(b, version, errs) {
  check('No page errors', errs.length === 0, errs.slice(0, 3));
  await b.close();
  const failed = results.filter(r => r.ok === false).length, passed = results.filter(r => r.ok === true).length, skipped = results.length - failed - passed;
  const summary = `### Hosted smoke: ${BASE}\n\nCommit ${version?.commit ?? '?'} · ${version?.environment ?? '?'} · database ${KNOWN[version?.supabaseProject] ?? version?.supabaseProject ?? '?'}\n\n${passed} passed, ${failed} failed, ${skipped} skipped\n\n| Check | Result |\n|---|---|\n${results.map(r => `| ${r.name} | ${r.ok === true ? 'pass' : r.ok === false ? 'FAIL' : 'skipped'} |`).join('\n')}\n`;
  if (env('GITHUB_STEP_SUMMARY')) fs.appendFileSync(env('GITHUB_STEP_SUMMARY'), summary);
  fs.writeFileSync('smoke-result.json', JSON.stringify({ base: BASE, version, results }, null, 1));
  process.exit(failed ? 1 : 0);
}
