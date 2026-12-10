// Phase 4: Home and Train agree on the newest history; Progress, records, History and Export with a long history.
// Needs pgmock.cjs (seed "long": 501 workouts, 1,001 Bench Press logs stored oldest first) and `next start`.
// node tests/e2e/phase4-history.cjs [label]   (APP=http://localhost:3101 for another build)
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const hook = (path, q) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const reqs = async () => (await fetch(API + '/__reqs')).json();
const clearReqs = () => fetch(API + '/__reqs', { method: 'DELETE' });
const label = process.argv[2] || 'run';
(async () => {
  await fetch(API + '/__reset?seed=long', { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 900 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  const R = { label, steps: [] }; const note = (step, extra = {}) => R.steps.push({ step, ...extra });
  const text = async () => (await p.locator('main').innerText().catch(() => '')).replace(/\s+\n/g, '\n');
  const logReads = async () => (await reqs()).filter(r => r.table === 'exercise_logs').map(r => `limit=${r.limit ?? 'none'} order=${r.order ?? 'none'}`);
  try {
    await p.goto(APP + '/login'); await sleep(1500);
    await p.locator('input[type=email]').fill('t@example.com'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter'); await sleep(3500);

    // Home
    await clearReqs(); await p.goto(APP + '/'); await sleep(4000);
    const home = await text();
    note('Home: up next', { bench: home.match(/Bench Press[\s\S]*?Target [^\n]+/)?.[0].replace(/\n/g, ' | '), exerciseLogReads: await logReads() });

    // Train
    await clearReqs(); await p.goto(APP + '/log'); await sleep(5000);
    const train = await text();
    const tgt = name => train.match(new RegExp(`${name}[\\s\\S]{0,400}?TODAY'S TARGET\\nWhy\\?\\n([^\\n]+)\\n+([^\\n]+)`, 'i'))?.slice(1).join(' | ') ?? null;
    note('Train: targets', {
      bench: tgt('Bench Press'), pullup: tgt('Assisted Pull-up'), plank: tgt('Plank'),
      benchLast: train.match(/Bench Press[\s\S]*?Last time: ([^\n]+)/)?.[1] ?? null,
      exerciseLogReads: await logReads() });

    // Progress
    await clearReqs(); await p.goto(APP + '/progress'); await sleep(6000);
    const prog = await text();
    const lift = name => prog.match(new RegExp(`\\n${name}\\n([^\\n]+)(\\n[^\\n]+)?`))?.slice(1).filter(Boolean).join(' | ') ?? null;
    note('Progress', { tiles: prog.match(/\d+\nworkouts? this month/)?.[0].replace('\n', ' ') ?? null, recentRecords: prog.match(/Recent records\n([\s\S]*?)\nYour lifts/)?.[1].split('\n').slice(0, 8).join(' | '),
      bench: lift('Bench Press'), pullup: lift('Assisted Pull-up'), plank: lift('Plank'),
      sessionPages: (await reqs()).filter(r => r.table === 'workout_sessions').map(r => `offset=${r.offset ?? 0} limit=${r.limit}`) });
    for (const name of ['Plank', 'Assisted Pull-up']) {
      const btn = p.locator('main button').filter({ hasText: name }).first();
      if (await btn.count()) { await btn.click(); await sleep(800); note(`Progress: ${name} opened`, { chart: (await p.locator('main li').filter({ hasText: name }).first().innerText()).split('\n').slice(0, 8).join(' | ') }); await btn.click(); }
    }

    // History: pages of 20, newest first, older on request; a failed page is an error, never "no workouts"
    await clearReqs(); await p.goto(APP + '/history'); await sleep(3500);
    const count = () => p.locator('main section').count();
    const first = await count();
    const older = p.getByRole('button', { name: /^Show older workouts$/ });
    const hasOlder = await older.count();
    if (hasOlder) { await older.click(); await sleep(2500); }
    const second = await count();
    if (await older.count()) { await hook('__failnext', { table: 'workout_sessions', method: 'GET', times: 1, status: 500 }); await older.click(); await sleep(2500); }
    note('History', { firstPage: first, olderButton: !!hasOlder, afterShowOlder: second, afterFailedPage: await count(),
      failedMessage: (await text()).match(/Couldn.t load older workouts[^\n]*/)?.[0] ?? null,
      headings: await p.locator('main section h2').evaluateAll(hs => [hs[0]?.textContent, hs.at(-1)?.textContent]),
      dates: await p.locator('main section > p').evaluateAll(ps => [ps[0]?.textContent, ps.at(-1)?.textContent]) });

    // Export: preferences can't be read: the export must say it is incomplete
    await p.goto(APP + '/settings'); await sleep(2500);
    await p.evaluate(() => { URL.revokeObjectURL = () => {}; window.__dl = []; const orig = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__dl.push({ name: this.download, href: this.href }); return; } return orig.call(this); }; });
    await hook('__failnext', { table: 'user_training_prefs', method: 'GET', times: 1, status: 500 });
    await p.getByRole('button', { name: /JSON/ }).first().click(); await sleep(5000);
    const dl = await p.evaluate(async () => { const d = window.__dl.at(-1); if (!d) return null; const t = await (await fetch(d.href)).text(); const j = JSON.parse(t); return { name: d.name, complete: j.complete, missing: j.missing, sessions: j.sessions.length, firstSession: j.sessions[0]?.completed_at, lastSession: j.sessions.at(-1)?.completed_at, units: j.units?.reps, tracking: Object.keys(j.exercise_tracking ?? {}).length }; });
    note('Export with preferences unreadable', { shown: (await text()).match(/(Downloaded[^\n]*|Export failed[^\n]*)/)?.[0] ?? null, file: dl });

    // Train when history can't be read: says so, never "first time"
    await hook('__failnext', { table: 'exercise_logs', method: 'GET', times: 1, status: 500 });
    await p.goto(APP + '/log'); await sleep(5000);
    const t2 = await text();
    note('Train with history unreadable', { banner: t2.match(/Your past workouts didn.t load[^\n]*/)?.[0] ?? null, saysFirstTime: t2.match(/[^\n]*(First time|No history yet)[^\n]*/)?.[0] ?? false, targets: t2.match(/TODAY'S TARGET\nWhy\?\n[^\n]+\n+[^\n]+/gi)?.map(x => x.split('\n').slice(2).join(' | ')) });
  } catch (e) { R.error = e.message.split('\n')[0]; }
  R.errors = errs; console.log(JSON.stringify(R, null, 1)); await b.close();
})();
