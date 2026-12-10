// Phase 2 reproduction: A signs out with unsynced work, B signs in on the same browser (same tab, client navigation).
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = 'http://localhost:3100';
const dump = async () => (await fetch(API + '/__dump')).json();
const label = process.argv[2] || 'run';
(async () => {
  await fetch(API + '/__reset?seed=two', { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  const R = { label, steps: [] };
  const note = (step, extra = {}) => { R.steps.push({ step, ...extra }); };
  const ls = () => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('fl-')).map(k => [k, localStorage.getItem(k).slice(0, 300)])));
  const signIn = async email => {
    await p.locator('input[type=email]').fill(email); await p.locator('input[type=password]').fill('pw-' + email);
    await p.getByRole('button', { name: /^Sign in$/ }).click(); await sleep(3000);
  };

  // A signs in, writes an onboarding draft with an injury note, starts a workout offline and logs a set + effort.
  await p.goto(APP + '/login'); await sleep(1500); await signIn('a@test.dev');
  await p.goto(APP + '/start'); await sleep(2000);
  // walk to the injury step if present: type into any textarea found on the way
  for (let i = 0; i < 14; i++) {
    const ta = p.locator('textarea'); if (await ta.count()) { await ta.first().fill('A private note: left knee ACL reconstruction'); await sleep(800); break; }
    const opt = p.locator('main button[aria-pressed="false"]').first(); if (await opt.count()) { await opt.click().catch(() => {}); await sleep(500); }
    const next = p.getByRole('button', { name: /^Continue$/ }); if (await next.count() && await next.first().isEnabled()) { await next.first().click().catch(() => {}); await sleep(500); }
  }
  note('A: onboarding draft saved on device', { draftKeys: Object.keys(await ls()).filter(k => /start|change|answers/.test(k)), hasInjury: /ACL/.test(JSON.stringify(await ls())) });
  await p.goto(APP + '/log'); await sleep(2500);
  await p.getByRole('button', { name: /^Start/ }).first().click(); await sleep(2000);
  await fetch(API + '/__fail?on=1', { method: 'POST' });
  await p.locator('input[aria-label="Leg Press set 1 weight in kilograms"], input[aria-label="Leg Press set 1 weight in pounds"]').first().fill('100');
  await p.locator('input[aria-label="Leg Press set 1 reps"]').fill('10');
  await p.getByRole('button', { name: /^Log set 1$/ }).first().click(); await sleep(1200);
  const rate = p.getByRole('button', { name: 'Rate effort' }); if (await rate.count()) { await rate.first().click(); await sleep(300); await p.getByRole('group', { name: /How challenging/ }).getByRole('button', { name: /^Easy/ }).click(); await sleep(800); }
  const aQueue = (await ls())['fl-outbox-uA'] ? JSON.parse((await p.evaluate(() => localStorage.getItem('fl-outbox-uA')))).map(o => o.kind + (o.failed ? ':' + o.failed : '')) : null;
  note('A: offline, logged 1 set + effort; queue on device', { aQueue });

  // A signs out from Settings (client navigation), connection comes back, B signs in on the same tab.
  await p.goto(APP + '/settings'); await sleep(2000);
  // A had turned notifications on here (server binding exists for A on this device).
  await p.evaluate(() => { localStorage.setItem('fl-push-bound', 'uA'); localStorage.setItem('fl-u:uA:push-enabled', '1'); });
  await fetch(API + '/__fail?on=0', { method: 'POST' }); // connection is back while still signed in (the push detach needs it)
  await fetch(API + '/__fail?on=1', { method: 'POST' });
  await p.getByRole('button', { name: /^Sign out$/ }).click(); await sleep(2500);
  note('A signed out', { url: p.url(), pushCalls: await (await fetch(API + '/__push')).json() });
  await fetch(API + '/__fail?on=0', { method: 'POST' });
  await signIn('b@test.dev');
  await sleep(4000);
  // nudge the auto-sync (it also runs every 20 s and on visibility change)
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(3000);
  const db = await dump();
  const aOps = JSON.parse((await p.evaluate(() => localStorage.getItem('fl-outbox-uA'))) || '[]');
  note('B signed in; connection back', {
    url: p.url(),
    aQueueNow: aOps.map(o => o.kind + (o.failed ? ':' + o.failed : '')),
    rowsForA: db.exercise_logs.filter(l => l.user_id === 'uA').length + db.exercise_sets.filter(s => s.user_id === 'uA').length,
    rowsForB: db.exercise_logs.filter(l => l.user_id === 'uB').length + db.exercise_sets.filter(s => s.user_id === 'uB').length,
  });
  // B opens onboarding: does A's private draft show up?
  await p.goto(APP + '/start'); await sleep(2000);
  let sawA = false;
  for (let i = 0; i < 14; i++) {
    const ta = p.locator('textarea'); if (await ta.count()) { sawA = /ACL/.test(await ta.first().inputValue()); break; }
    const opt = p.locator('main button[aria-pressed="false"]').first(); if (await opt.count()) { await opt.click().catch(() => {}); await sleep(500); }
    const next = p.getByRole('button', { name: /^Continue$/ }); if (await next.count() && await next.first().isEnabled()) { await next.first().click().catch(() => {}); await sleep(500); }
  }
  note("B opens onboarding: A's injury note offered to B?", { sawA, stepText: (await p.locator('main').innerText()).slice(0, 120) });
  note('device storage after B signed in', { keys: Object.keys(await ls()) });
  await p.goto(APP + '/settings'); await sleep(2000);
  await p.getByRole('button', { name: /^Sign out$/ }).click(); await sleep(3000);
  await signIn('a@test.dev'); await sleep(4000);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(3000);
  const db2 = await dump();
  note('A signs back in', {
    aQueueNow: JSON.parse((await p.evaluate(() => localStorage.getItem('fl-outbox-uA'))) || '[]').map(o => o.kind + (o.failed ? ':' + o.failed : '')),
    aRows: db2.exercise_logs.filter(l => l.user_id === 'uA').map(l => ({ name: l.exercise_name, effort: l.effort, sets: db2.exercise_sets.filter(x => x.exercise_log_id === l.id).map(x => `${x.weight}x${x.reps}`) })),
    bRows: db2.exercise_logs.filter(l => l.user_id === 'uB').length,
    pushCalls: await (await fetch(API + '/__push')).json(),
  });
  R.errors = errs;
  require('fs').writeFileSync(`p2-${label}.json`, JSON.stringify(R, null, 1));
  console.log(JSON.stringify(R, null, 1)); await b.close(); process.exit(0);
})();
