// Phase 3, remaining acceptance checks: invalid prescriptions, two tabs switching the current plan at once,
// a failed Undo of a plan-wide swap, and onboarding creation that loses its answer or is interrupted by a reload.
// Needs pgmock.cjs (NO_PLAN_RPC=1 for a database without migration 024) and `next start -p 3100`.
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// UX-08: the new-plan form opens from "+ New plan" in the page header.
const openNewPlan = async p => { if (!(await p.getByPlaceholder('Plan name, e.g. My split').isVisible())) { await p.getByRole('button', { name: '+ New plan' }).click(); await new Promise(r => setTimeout(r, 300)); } };
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const dump = async () => (await fetch(API + '/__dump')).json();
const hook = (path, q) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const label = process.argv[2] || 'run';
(async () => {
  await fetch(API + '/__reset?seed=two', { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  const R = { label, steps: [] }; global.__R = R; global.__P = p; const note = (step, extra = {}) => R.steps.push({ step, ...extra });
  const msgs = async page => (await page.locator('[role=alert], [role=status]').allTextContents()).filter(Boolean);
  const plansA = async () => (await dump()).workout_plans.filter(x => x.user_id === 'uA').map(x => `${x.name}${x.is_active ? ' (current)' : ''}`);
  await p.goto(APP + '/login'); await sleep(1500);
  await p.locator('input[type=email]').fill('a@test.dev'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter'); await sleep(3000);

  // 1. Invalid prescriptions are refused before anything is written.
  await p.goto(APP + '/plan'); await sleep(2500);
  const add = p.locator('main section').filter({ hasText: 'Add an exercise' });
  const nums = add.locator('input[type=number]');
  const before = (await dump()).plan_exercises.length;
  const tries = [['0', '8', '12'], ['21', '8', '12'], ['3', '12', '8'], ['3', '0', '5'], ['3', '8', '601'], ['', '8', '12']];
  const out = [];
  for (const [s, mn, mx] of tries) {
    await add.locator('input').first().fill('Goblet Squat'); await sleep(300); await add.locator('input').first().press('Escape');
    await nums.nth(0).fill(s); await nums.nth(1).fill(mn); await nums.nth(2).fill(mx);
    await p.getByRole('button', { name: /^Add exercise$/ }).click(); await sleep(700);
    out.push(`${s || '(blank)'}x${mn}-${mx}: ${(await msgs(p)).join(' ') || '(no message)'}`);
  }
  note('Invalid prescriptions', { tried: out, rowsWritten: (await dump()).plan_exercises.length - before });
  // ...and editing an existing one to an invalid value is refused too.
  await p.getByRole('button', { name: /Leg Press/ }).first().click(); await sleep(500);
  const ed = p.locator('main li').filter({ hasText: 'Leg Press' }).locator('input[type=number]');
  await ed.nth(0).fill('3'); await ed.nth(1).fill('15'); await ed.nth(2).fill('10');
  await p.getByRole('button', { name: /^Save$/ }).first().click(); await sleep(800);
  const lp = (await dump()).plan_exercises.find(x => x.id === 'pe-uA-0');
  note('Edit to min 15 > max 10', { msg: await msgs(p), saved: `${lp.target_sets}x${lp.rep_min}-${lp.rep_max}` });

  // 2. Home suggestion: accept a plan-wide swap, then Undo fails once, then succeeds.
  await p.goto(APP + '/'); await sleep(3000);
  const card = p.locator('section[aria-label="Suggestion"]');
  note('Home suggestion shown', { text: (await card.count()) ? (await card.innerText()).slice(0, 120) : null });
  if (await card.count()) {
    await card.getByRole('button', { name: /Make it the default/ }).click(); await sleep(1500);
    const row = () => dump().then(d => d.plan_exercises.find(x => x.id === 'pe-uA-0').exercise_name);
    note('Accepted', { planRow: await row() });
    await hook('__failnext', { table: 'plan_exercises', method: 'PATCH', times: 1 });
    await p.getByRole('button', { name: /^Undo$/ }).click(); await sleep(1500);
    note('Undo while saving fails', { shown: (await p.locator('main').innerText()).match(/Could not undo[^\n]*|Undo finished only partly[^\n]*/)?.[0] ?? null, undoStillOffered: await p.getByRole('button', { name: /^Undo$/ }).count(), planRow: await row() });
    if (await p.getByRole('button', { name: /^Undo$/ }).count()) { await p.getByRole('button', { name: /^Undo$/ }).click(); await sleep(1500); }
    note('Undo again', { undoStillOffered: await p.getByRole('button', { name: /^Undo$/ }).count(), planRow: await row() });
  }

  // 3. Two tabs make different plans current at the same moment.
  await p.goto(APP + '/plan'); await sleep(2500);
  await openNewPlan(p); await p.getByPlaceholder('Plan name, e.g. My split').fill('Plan X'); await p.getByRole('button', { name: /^Create$/ }).click(); await sleep(2000);
  await openNewPlan(p); await p.getByPlaceholder('Plan name, e.g. My split').fill('Plan Y'); await p.getByRole('button', { name: /^Create$/ }).click(); await sleep(2000);
  const p2 = await ctx.newPage(); p2.on('dialog', d => d.accept());
  await p.goto(APP + '/plan'); await p2.goto(APP + '/plan'); await sleep(2500);
  const pick = async (page, name) => { const sel = page.getByRole('combobox', { name: 'Plan', exact: true }); const v = await sel.evaluate((s, n) => [...s.options].find(o => o.text.startsWith(n)).value, name); await sel.selectOption(v); await sleep(1200); };
  await pick(p, 'Plan X'); await pick(p2, 'Plan Y');
  // Old app: two writes each (this one on, then every other off). Hold back tab 1's second write so the four interleave.
  await hook('__delay', { table: 'workout_plans', method: 'PATCH', ms: 1500, times: 1, skip: 1 });
  await hook('__delay', { table: 'set_current_plan', method: 'POST', ms: 1500, times: 1 });
  await Promise.all([p.getByRole('button', { name: /^Make this my current plan$/ }).click(), sleep(150).then(() => p2.getByRole('button', { name: /^Make this my current plan$/ }).click())]);
  await sleep(4000);
  note('Two tabs switch the current plan at once', { plans: await plansA(), current: (await plansA()).filter(x => x.endsWith('(current)')).length });
  await p2.close();

  // 4. Onboarding: the save succeeds but every answer is lost (the browser's own resend too), then the person
  //    reloads and taps Create again. Then: Create, and leave the page before the answer arrives.
  const walk = async () => {
    R.walk = [];
    for (let i = 0; i < 16; i++) {
      R.walk.push(((await p.locator('main h1').first().textContent().catch(() => '')) || '').slice(0, 50));
      const create = p.getByRole('button', { name: /^(Create this plan|Switch to this plan)$/ }); if (await create.count()) return true;
      const opt = p.locator('main button[aria-pressed="false"], main button[role=radio][aria-checked="false"]').first();
      const cont = p.getByRole('button', { name: /^(Continue|Skip|None)$/ });
      if (await cont.count() && await cont.first().isEnabled()) { await cont.first().click().catch(() => {}); await sleep(500); continue; }
      const choice = p.locator('main button').filter({ hasNotText: /Back|Build it myself/ }).first();
      if (await opt.count()) await opt.click().catch(() => {}); else await choice.click().catch(() => {});
      await sleep(500);
    }
    return false;
  };
  await p.goto(APP + '/start?change=1'); await sleep(2500);
  const reached = await walk();
  const startPlans = (await plansA()).length;
  await hook('__failnext', { table: 'create_plan', method: 'POST', times: 8, after: 1 });
  await p.getByRole('button', { name: /^(Create this plan|Switch to this plan)$/ }).click(); await sleep(3500);
  note('Onboarding: saved but answer lost', { reachedCreate: reached, msg: await msgs(p), plansAdded: (await plansA()).length - startPlans });
  if (p.url().includes('/start')) { // still there with an error: reload and try again
    await p.reload(); await sleep(3000);
    await walk();
    await p.getByRole('button', { name: /^(Create this plan|Switch to this plan)$/ }).click(); await sleep(3500);
  }
  note('Onboarding: reload, Create again', { url: p.url(), plansAdded: (await plansA()).length - startPlans, current: (await plansA()).filter(x => x.endsWith('(current)')) });

  await p.goto(APP + '/start?change=1'); await sleep(2500); await walk();
  const start2 = (await plansA()).length;
  await hook('__delay', { table: 'create_plan', method: 'POST', ms: 2500, times: 1 });
  await p.getByRole('button', { name: /^(Create this plan|Switch to this plan)$/ }).click(); await sleep(300);
  await p.goto(APP + '/plan'); await sleep(3500); // leave before the answer; the server finishes the request anyway
  await p.goto(APP + '/start?change=1'); await sleep(2500); await walk();
  await p.getByRole('button', { name: /^(Create this plan|Switch to this plan)$/ }).click(); await sleep(3500);
  note('Onboarding: left mid-request, came back, Create again', { plansAdded: (await plansA()).length - start2 });

  // 5. Train: switch plans in the workout picker while the first plan's workouts are still loading.
  await p.goto(APP + '/log'); await sleep(3000);
  const choose = async name => {
    await p.getByRole('button', { name: 'Choose a different workout' }).click(); await sleep(400);
    const sel = p.locator('main select').first();
    const v = await sel.evaluate((s, n) => [...s.options].find(o => o.text.startsWith(n))?.value, name); await sel.selectOption(v);
  };
  await hook('__delay', { table: 'workout_days', method: 'GET', ms: 2500, times: 1 });
  await choose('Full Body'); await sleep(300); await choose('Plan uA'); await sleep(5000);
  const train = (await p.locator('main').innerText()).split('\n').slice(0, 4).join(' | ');
  note('Train: picked Full Body (slow), then Plan uA', { screen: train });

  R.rpc = (await (await fetch(API + '/__rpc')).json()).map(c => `${c.name} ${(c.a.p_request_id ?? c.a.p_plan_id ?? '').slice(0, 8)} ${c.a.p_name ?? ''}: ${c.outcome}`);
  R.errors = errs; console.log(JSON.stringify(R, null, 1)); await b.close();
})().catch(async e => { console.error(e.message.split('\n')[0]); try { global.__R.page = (await global.__P.locator('body').innerText()).slice(0, 600); } catch {} try { global.__R.rpc = (await (await fetch(API + '/__rpc')).json()).map(c => `${c.name} ${(c.a.p_request_id ?? '').slice(0, 8)}: ${c.outcome}`); } catch {} console.log(JSON.stringify(global.__R, null, 1)); process.exit(1); });
