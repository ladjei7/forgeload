// Phase 2: two tabs of the same browser. Tab 2 has A's unsynced work; tab 1 signs A out and B in.
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = 'http://localhost:3100';
(async () => {
  await fetch(API + '/__reset?seed=two', { method: 'POST' }); await fetch(API + '/__fail?on=0', { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 800 } });
  const t1 = await ctx.newPage(), t2 = await ctx.newPage(); const errs = [];
  for (const t of [t1, t2]) { t.on('pageerror', e => errs.push(e.message)); t.on('dialog', d => d.accept()); }
  const signIn = async (p, email) => { await p.locator('input[type=email]').fill(email); await p.locator('input[type=password]').fill('pw'); await p.getByRole('button', { name: /^Sign in$/ }).click(); await sleep(3000); };
  await t1.goto(APP + '/login'); await sleep(1500); await signIn(t1, 'a@test.dev');
  await t2.goto(APP + '/log'); await sleep(2500);
  await t2.getByRole('button', { name: /^Start/ }).first().click(); await sleep(2000);
  await fetch(API + '/__fail?on=1', { method: 'POST' });
  await t2.locator('input[aria-label="Leg Press set 1 weight in kilograms"]').fill('100'); await t2.locator('input[aria-label="Leg Press set 1 reps"]').fill('8');
  await t2.getByRole('button', { name: /^Log set 1$/ }).first().click(); await sleep(1200);
  const R = { tab2Before: t2.url() };
  // Tab 1: A signs out, connection back, B signs in.
  await t1.goto(APP + '/settings'); await sleep(2000);
  await t1.getByRole('button', { name: /^Sign out$/ }).click(); await sleep(3000);
  R.tab2AfterSignOut = t2.url();
  await fetch(API + '/__fail?on=0', { method: 'POST' });
  await signIn(t1, 'b@test.dev'); await sleep(4000);
  // give tab 2 every chance to (wrongly) send A's queue
  await t2.evaluate(() => { window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(3000);
  const db = await (await fetch(API + '/__dump')).json();
  R.tab2AfterBSignedIn = t2.url();
  R.tab2Shows = (await t2.locator('main').innerText().catch(() => '')).slice(0, 80);
  R.aQueue = JSON.parse((await t1.evaluate(() => localStorage.getItem('fl-outbox-uA'))) || '[]').map(o => o.kind + (o.failed ? ':' + o.failed : ''));
  R.rows = { A: db.exercise_sets.filter(x => x.user_id === 'uA').length, B: db.exercise_sets.filter(x => x.user_id === 'uB').length };
  R.errors = errs;
  console.log(JSON.stringify(R, null, 1)); await b.close(); process.exit(0);
})();
