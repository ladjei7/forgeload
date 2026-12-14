// Phase 3 (FL-02, FL-06): plan writes land in the plan on screen and are all-or-nothing.
// Needs pgmock.cjs (NO_PLAN_RPC=1 to behave like a database without migration 024) and `next start -p 3100`.
// node tests/e2e/phase3-plans.cjs [label]
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// UX-08: the new-plan form opens from "+ New plan" in the page header.
// UX-08: templates sit under the folded "Change your plan" section.
const openChange = async p => { const d = p.locator('main details', { has: p.getByRole('heading', { name: 'Change your plan' }) }); if (!(await d.evaluate(e => e.open).catch(() => true))) { await d.locator('summary').click(); await new Promise(r => setTimeout(r, 300)); } };
const openNewPlan = async p => { if (!(await p.getByPlaceholder('Plan name, e.g. My split').isVisible())) { await p.getByRole('button', { name: '+ New plan' }).click(); await new Promise(r => setTimeout(r, 300)); } };
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const dump = async () => (await fetch(API + '/__dump')).json();
const hook = (path, q) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const label = process.argv[2] || 'run';
(async () => {
  await fetch(API + '/__reset?seed=two', { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  const R = { label, steps: [] };
  const note = (step, extra = {}) => R.steps.push({ step, ...extra });
  const mine = async () => { const d = await dump(); const plans = d.workout_plans.filter(x => x.user_id === 'uA');
    return plans.map(pl => ({ name: pl.name, active: pl.is_active, days: d.workout_days.filter(x => x.plan_id === pl.id).sort((a, c) => a.sort_order - c.sort_order).map(x => `${x.day_name}(${d.plan_exercises.filter(e => e.workout_day_id === x.id).length})`) })); };
  const screen = async () => p.evaluate(() => {
    const lab = [...document.querySelectorAll('main label')].find(l => l.querySelector('span.sr-only')?.textContent === 'Plan');
    const sel = lab?.querySelector('select'); const plan = sel ? sel.options[sel.selectedIndex]?.text : document.querySelector('main h1 + div p')?.textContent;
    const wk = [...document.querySelectorAll('main section')].find(x => x.querySelector('h2')?.textContent === 'Workouts');
    const pills = wk ? [...wk.querySelectorAll('button[aria-pressed]')].map(x => x.textContent) : [];
    const status = wk ? (wk.innerText.match(/Loading workouts\.\.\.|No workouts yet/) || [null])[0] : null;
    return { plan, workouts: pills, status, dayHeading: document.querySelector('main section h2.text-xl')?.textContent ?? null };
  });

  await p.goto(APP + '/login'); await sleep(1500);
  await p.locator('input[type=email]').fill('a@test.dev'); await p.locator('input[type=password]').fill('pw');
  await p.locator('input[type=password]').press('Enter'); await sleep(3000);
  await p.goto(APP + '/plan'); await sleep(2500);

  // FL-02a: create a second plan, then add its first workout before the plan list reloads (slow read).
  await hook('__delay', { table: 'workout_plans', method: 'GET', ms: 3000, times: 2 });
  await hook('__delay', { table: 'create_plan', method: 'POST', ms: 2500, times: 1 }); // slow save (new app)
  await openNewPlan(p); await p.getByPlaceholder('Plan name, e.g. My split').fill('Second plan');
  await p.getByRole('button', { name: /^Create$/ }).click(); await sleep(400);
  const box = p.getByPlaceholder('New workout, e.g. Push');
  const addEnabled = await p.getByRole('button', { name: /^Add$/ }).isEnabled().catch(() => null);
  note('FL-02a: right after Create (plan list still loading)', { ...(await screen()), addWorkoutEnabled: addEnabled });
  if (addEnabled) { await box.fill('New day'); await p.getByRole('button', { name: /^Add$/ }).click({ timeout: 1500 }).catch(() => {}); }
  await sleep(6000);
  note('FL-02a: after both settle', { screen: await screen(), db: await mine() });
  // Once settled, add the workout to the plan on screen.
  if (!(await mine()).some(x => x.name === 'Second plan' && x.days.some(d => d.startsWith('New day')))) {
    await box.fill('New day'); await p.getByRole('button', { name: /^Add$/ }).click(); await sleep(2000);
  }
  note('FL-02a: add once the screen settles', { screen: await screen(), db: await mine() });

  // FL-02b: switch to the first plan (its workouts load slowly), then straight back to the second.
  const sel = p.getByRole('combobox', { name: 'Plan', exact: true });
  const ids = await sel.evaluate(s => [...s.options].map(o => [o.value, o.text]));
  const first = ids.find(([, t]) => t.startsWith('Plan uA'))[0], second = ids.find(([, t]) => t.startsWith('Second plan'))[0];
  await hook('__delay', { table: 'workout_days', method: 'GET', ms: 2500, times: 1 });
  await sel.selectOption(first); await sleep(300); await sel.selectOption(second); await sleep(4000);
  const s2 = await screen();
  note('FL-02b: late answer for the first plan arrives after switching back', s2);
  // Add an exercise to whatever workout is on screen.
  if (s2.dayHeading) {
    const picker = p.locator('main section').filter({ hasText: 'Add an exercise' }).locator('input').first();
    await picker.fill('Goblet Squat'); await sleep(600); await picker.press('Escape'); await sleep(200); // close the results list, as a person would
    const addEx = p.getByRole('button', { name: /^Add exercise$/ });
    const ready = await addEx.isEnabled({ timeout: 1000 }).catch(() => false) || await p.waitForFunction(() => ![...document.querySelectorAll('button')].find(b => b.textContent === 'Add exercise')?.closest('fieldset')?.disabled, null, { timeout: 20000 }).then(() => true, () => false);
    if (ready) {
      const err = await addEx.click({ timeout: 15000 }).then(() => null, e => e.message);
      if (err) {
        const box = await addEx.boundingBox().catch(() => null);
        const top = box && await p.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? `${el.tagName}.${el.className}`.slice(0, 160) + ' | ' + (el.textContent ?? '').slice(0, 80) : null; }, [box.x + box.width / 2, box.y + box.height / 2]);
        note('FL-02b: exercises never became editable', { clickError: err.split('\n').slice(-8).join(' / ').slice(-900), box, viewport: p.viewportSize(), elementOnTop: top });
        await p.screenshot({ path: '/tmp/p3-fl02b.png', fullPage: true }).catch(() => {});
      }
      await sleep(2000);
    }
    else {
      const reqs = await fetch(API + '/__reqs').then(r => r.json()).catch(() => []);
      note('FL-02b: exercises never became editable', { loadingShown: (await p.locator('main').innerText()).includes('Loading exercises'), exerciseReads: reqs.filter(r => String(r.path ?? r.url ?? '').includes('plan_exercises')).slice(-4) });
      await p.screenshot({ path: '/tmp/p3-fl02b.png', fullPage: true }).catch(() => {});
    }
  }
  note('FL-02b: after adding an exercise to the workout on screen', { screen: await screen(), db: await mine() });

  // FL-06: template save fails partway (exercises insert), then the person retries.
  await hook('__failnext', { table: 'plan_exercises', method: 'POST', times: 1 });
  await hook('__failnext', { table: 'create_plan', method: 'POST', times: 1 });
  const tplSel = p.locator('select').last(); const tplName = await tplSel.evaluate(s => s.options[s.selectedIndex].text);
  await openChange(p); await p.getByRole('button', { name: /^Add this template$/ }).click(); await sleep(3000);
  const msg1 = await p.locator('[role=alert], [role=status]').allTextContents();
  note('FL-06: first attempt (fails partway)', { msg: msg1, db: (await mine()).filter(x => x.name === tplName) });
  await openChange(p); await p.getByRole('button', { name: /^Add this template$/ }).click(); await sleep(3000);
  note('FL-06: retry', { msg: await p.locator('[role=alert], [role=status]').allTextContents(), db: (await mine()).filter(x => x.name === tplName) });

  // FL-06b: the save succeeds but the answer is lost; the retry must not make a second copy.
  // times 2: the browser resends a POST once by itself when the connection drops; that answer is lost too.
  await hook('__failnext', { table: 'create_plan', method: 'POST', times: 2, after: 1 });
  await hook('__failnext', { table: 'plan_exercises', method: 'POST', times: 2, after: 1 });
  await tplSel.selectOption({ index: 1 }); const tpl2 = await tplSel.evaluate(s => s.options[s.selectedIndex].text);
  await openChange(p); await p.getByRole('button', { name: /^Add this template$/ }).click(); await sleep(3000);
  const lostMsg = await p.locator('[role=alert], [role=status]').allTextContents();
  note('FL-06b: saved, but the answer was lost', { msg: lostMsg, db: (await mine()).filter(x => x.name === tpl2) });
  if (lostMsg.join(' ').match(/wrong|Could not/)) { await openChange(p); await p.getByRole('button', { name: /^Add this template$/ }).click(); await sleep(3000); }
  note('FL-06b: retry', { msg: await p.locator('[role=alert], [role=status]').allTextContents(), db: (await mine()).filter(x => x.name === tpl2) });

  // An intentionally separate second request makes a second copy.
  await openChange(p); await p.getByRole('button', { name: /^Add this template$/ }).click(); await sleep(3000);
  note('Second deliberate add', { db: (await mine()).filter(x => x.name === tpl2).length });

  R.rpc = (await (await fetch(API + '/__rpc')).json()).map(c => `${c.name} ${(c.a.p_request_id ?? c.a.p_plan_id ?? '').slice(0, 8)} ${c.a.p_name ?? ''}: ${c.outcome}`);
  R.errors = errs; console.log(JSON.stringify(R, null, 1)); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
