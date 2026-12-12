// Phase 5: setup instructions, effort check-ins (shown = asked), paused rest timer, loading vs empty, small screens.
// Needs pgmock.cjs (seed "control": three machine exercises, 3 x 8-12) and `next start`.
// node tests/e2e/phase5-guidance.cjs [label]   (APP=http://localhost:3101 for another build)
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const hook = (path, q) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const dump = async () => (await fetch(API + '/__dump')).json();
const label = process.argv[2] || 'run';
(async () => {
  await fetch(API + '/__reset?seed=control', { method: 'POST' });
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 850 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  const R = { label, steps: [] }; const note = (step, extra = {}) => R.steps.push({ step, ...extra });
  const text = async () => (await p.locator('main').innerText().catch(() => ''));
  const ls = () => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => /effort|checkins|:rest$/.test(k)).map(k => [k.replace(/^fl-u:u1:/, ''), JSON.parse(localStorage.getItem(k))])));
  const logSet = async (exId, i, w, r) => {
    R.at = `logSet ${exId} ${i}`;
    const row = p.locator(`#set-${exId}-${i}`);
    await row.locator('input').nth(0).fill(String(w)); await row.locator('input').nth(1).fill(String(r));
    await row.getByRole('button', { name: `Log set ${i + 1}` }).click(); await sleep(700);
  };
  const efforts = async () => (await dump()).exercise_logs.filter(l => l.user_id === 'u1').map(l => `${l.exercise_name}: ${l.effort ?? '-'}`);
  try {
    await p.goto(APP + '/login'); await sleep(1500);
    await p.locator('input[type=email]').fill('t@example.com'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter'); await sleep(3000);

    // FL-17: loading is not "no plan"; a failed read is an error, not "no plan"
    await hook('__delay', { table: 'workout_plans', method: 'GET', ms: 2500, times: 1 });
    await p.goto(APP + '/plan'); await sleep(700);
    note('Plan page while the plan list loads', { shows: (await text()).split('\n').slice(0, 3).join(' | ') });
    await sleep(3000);
    await hook('__failnext', { table: 'workout_plans', method: 'GET', times: 1, status: 500 });
    await p.goto(APP + '/plan'); await sleep(2500);
    note('Plan page when the plan list fails', { shows: (await text()).split('\n').slice(0, 3).join(' | ') });
    await hook('__failnext', { table: 'workout_plans', method: 'GET', times: 1, status: 500 });
    await p.goto(APP + '/log'); await sleep(3000);
    note('Train when the plan list fails', { shows: (await text()).split('\n').slice(0, 3).join(' | ') });

    // One-set grammar: make Leg Press 1 set (Plan > Edit)
    await p.goto(APP + '/plan'); await sleep(2500);
    await p.locator('main li').filter({ hasText: 'Leg Press' }).getByRole('button', { name: /Edit/ }).first().click(); await sleep(400);
    const ed = p.locator('main li').filter({ hasText: 'Leg Press' }).locator('input[type=number]');
    await ed.nth(0).fill('1'); await p.getByRole('button', { name: /^Save$/ }).first().click(); await sleep(1200);
    note('Plan: one-set prescription', { line: (await text()).match(/Leg Press\n[^\n]+/)?.[0].replace('\n', ' | ') });

    // FL-14: setup instructions for a novice's first machine
    await p.goto(APP + '/log'); await sleep(3500);
    await p.locator('main').getByRole('button', { name: /How to do it/ }).first().click(); await sleep(600);
    const how = await text();
    note('How to do it: Leg Press', { setup: how.match(/Set up\n[^\n]+/)?.[0].replace('\n', ': ') ?? null, rep: how.match(/Each rep\n[^\n]+/)?.[0].replace('\n', ': ') ?? null, watch: how.match(/Watch for\n[^\n]+/)?.[0].replace('\n', ': ') ?? null, firstTime: how.match(/Not sure what you could do[^\n]*/)?.[0] ?? null });

    // FL-15: start, then leave before finishing anything: nothing counts as asked
    await p.getByRole('button', { name: /^Start workout$/ }).click(); await sleep(3000);
    const st = await ls();
    note('Started, nothing finished yet', { picked: Object.entries(st).filter(([k]) => k.startsWith('checkins-')).map(([, v]) => v)[0] ?? null, effortAsked: st['effort-asked'] ?? {}, shown: Object.entries(st).filter(([k]) => k.startsWith('effort-shown-')).map(([, v]) => v)[0] ?? null });

    // Grid mode. Picks are made per workout; the one not picked never asks by itself.
    const picked = Object.keys(st.picked ?? Object.entries(st).filter(([k]) => k.startsWith('checkins-')).map(([, v]) => v)[0] ?? {});
    const all = ['pe1', 'pe2', 'pe3'], other = all.find(x => !picked.includes(x)), [pa, pb] = all.filter(x => picked.includes(x));
    const sets = id => (id === 'pe1' ? 1 : 3);
    const finish = async id => { for (let i = 0; i < sets(id); i++) await logSet(id, i, 100, 10); };
    const nameOf = { pe1: 'Leg Press', pe2: 'Machine Chest Press', pe3: 'Chest-Supported Machine Row' };
    R.picked = picked.map(x => nameOf[x]);

    // Not picked: rate it by hand, change it, reload
    await finish(other);
    const qo = await p.locator(`#effort-${other}`).count();
    const openCard = async id => { const card = p.locator(`#set-${id}-0`).locator('xpath=ancestor::section[1]'); if (!(await p.locator(`#set-${id}-0`).count())) { await p.locator('section').filter({ hasText: nameOf[id] }).getByRole('button', { name: /^Show$/ }).first().click(); await sleep(400); } return card; };
    R.at = 'rate other'; await openCard(other); await p.locator('section').filter({ hasText: nameOf[other] }).getByRole('button', { name: /^Rate effort$/ }).first().click(); await sleep(300);
    R.at = 'manageable'; await p.locator(`#effort-${other}`).getByRole('button', { name: /^Manageable/ }).click(); await sleep(1500);
    const answered = await efforts();
    if (!(await p.locator('section').filter({ hasText: nameOf[other] }).getByRole('button', { name: /^Change$/ }).count())) await openCard(other).catch(() => {});
    await p.locator('section').filter({ hasText: nameOf[other] }).getByRole('button', { name: /^Change$/ }).first().click(); await sleep(300);
    await p.locator(`#effort-${other}`).getByRole('button', { name: /^Easy/ }).click(); await sleep(1500);
    const changed = await efforts();
    const askedO = Object.keys((await ls())['effort-asked'] ?? {});
    await p.reload(); await sleep(3500);
    note(`Grid: ${nameOf[other]} (not picked) rated by hand, changed, reload`, { proactiveQuestion: qo > 0, answered, changed, askedAfter: askedO, afterReload: await (async () => { await openCard(other).catch(() => {}); const t = await p.locator('section').filter({ hasText: nameOf[other] }).first().innerText(); return t.match(/Felt: [^\n]+/)?.[0] ?? t.replace(/\n/g, ' | ').slice(-220); })() });

    // First picked: the question appears when it's finished; only then does it count as asked. Answer it.
    await finish(pa);
    const qa = await p.locator(`#effort-${pa}`).count();
    const sta = await ls();
    if (qa) { await p.locator(`#effort-${pa}`).getByRole('button', { name: /^Very hard/ }).click(); await sleep(1500); }
    note(`Grid: ${nameOf[pa]} (picked) finished and answered`, { questionShown: qa > 0, askedAfterShown: Object.keys(sta['effort-asked'] ?? {}), shown: Object.entries(sta).filter(([k]) => k.startsWith('effort-shown-')).map(([, v]) => Object.keys(v))[0] ?? null, efforts: await efforts() });

    // Second picked: skip ("Not now"), then rate it by hand; skip and answer are kept apart. Reload.
    await finish(pb);
    const qb = await p.locator(`#effort-${pb}`).count();
    if (qb) { await p.locator(`#effort-${pb}`).getByRole('button', { name: /^Not now$/ }).click(); await sleep(800); }
    const skipped = await ls();
    const effAfterSkip = await efforts();
    await openCard(pb).catch(() => {});
    const rate = p.locator('section').filter({ hasText: nameOf[pb] }).getByRole('button', { name: /^Rate effort$/ });
    if (await rate.count()) { await rate.last().click(); await sleep(300); await p.locator(`#effort-${pb}`).getByRole('button', { name: /^Not sure/ }).click(); await sleep(1500); }
    await p.reload(); await sleep(3500);
    note(`Grid: ${nameOf[pb]} (picked) skipped, then rated by hand, reload`, { questionShown: qb > 0, skips: Object.entries(skipped).filter(([k]) => k.startsWith('effort-skips-')).map(([, v]) => v)[0] ?? null, effortsAfterSkip: effAfterSkip, efforts: await efforts(), feltAfterReload: await (async () => { await openCard(pb).catch(() => {}); return (await p.locator('section').filter({ hasText: nameOf[pb] }).first().innerText()).match(/Felt: [^\n]+/)?.[0] ?? null; })() });

    // FL-16: pause the rest timer, let its old end time pass, reload: still paused with its time
    await openCard(pb).catch(() => {});
    await p.locator(`#set-${pb}-${sets(pb) - 1}`).getByRole('button').last().click(); await sleep(500); // undo the last set
    await logSet(pb, sets(pb) - 1, 100, 10);
    const pause = p.getByRole('button', { name: 'Pause rest' });
    const hasTimer = await pause.count();
    if (hasTimer) { await sleep(1200); await pause.click(); await sleep(500); }
    const restBefore = (await ls()).rest;
    await p.evaluate(() => { const k = 'fl-u:u1:rest'; const r = JSON.parse(localStorage.getItem(k)); r.end = Date.now() - 10 * 60 * 1000; localStorage.setItem(k, JSON.stringify(r)); });
    await p.reload(); await sleep(3500);
    note('Paused timer, old end time 10 min ago, reload', { timerBefore: restBefore, shownAfter: await p.locator('[aria-label="Resume rest"]').count() ? (await p.locator('[aria-label="Resume rest"]').locator('xpath=../..').innerText()).replace(/\n/g, ' | ') : null });
    if (await p.getByRole('button', { name: 'Resume rest' }).count()) { await p.getByRole('button', { name: 'Resume rest' }).click(); await sleep(2200); note('Resumed', { timer: (await p.getByRole('button', { name: 'Pause rest' }).locator('xpath=../..').innerText()).replace(/\n/g, ' | ') }); }

    // Small target and narrow screens
    const add = await p.getByRole('button', { name: '+ Add set' }).first().boundingBox();
    note('"+ Add set" tap target', { height: add && Math.round(add.height), width: add && Math.round(add.width) });
    for (const [w, h, scheme] of [[320, 640, 'light'], [320, 640, 'dark'], [740, 360, 'dark']]) {
      await p.setViewportSize({ width: w, height: h }); await p.emulateMedia({ colorScheme: scheme }); await sleep(600);
      const o = await p.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth }));
      await p.screenshot({ path: `/tmp/p5-${w}x${h}-${scheme}.png` });
      note(`Train at ${w}x${h} ${scheme}`, { horizontalOverflow: o.scrollW > o.clientW, ...o });
    }
    // Focus mode: a new workout, finish the first exercise in Focus mode; reload keeps the answer
    await p.setViewportSize({ width: 393, height: 850 });
    await p.getByRole('button', { name: /^Finish$/ }).click(); await sleep(3000);
    if (await p.getByRole('button', { name: /^Done$/ }).count()) { await p.getByRole('button', { name: /^Done$/ }).click(); await sleep(2000); }
    const oldPicks = new Set(Object.keys(await ls()).filter(k => k.startsWith('checkins-')));
    await p.getByRole('button', { name: /^Start workout$/ }).click(); await sleep(3000);
    // Picks are random per workout: go to the first picked exercise and finish it.
    const st2 = await ls(); const pickKeys = Object.keys(st2).filter(k => k.startsWith('checkins-'));
    const newKey = pickKeys.find(k => !oldPicks.has(k)) ?? pickKeys[pickKeys.length - 1];
    const picked2 = Object.keys(st2[newKey] ?? {}); const order = ['pe1', 'pe2', 'pe3'];
    const target = order.find(x => picked2.includes(x)) ?? 'pe1';
    await p.locator('main button', { hasText: /^Focus mode/ }).click(); await sleep(800); // a switch since UX-03
    for (let i = 0; i < order.indexOf(target); i++) { await p.getByRole('button', { name: /^Next/ }).first().click(); await sleep(500); }
    const fe = p.locator('#focus-entry');
    const focusInputs = await fe.locator('input').count();
    for (let n = 0; n < 6 && focusInputs && !(await p.locator('[id^="effort-"]').count()); n++) {
      if (!(await p.locator('main').innerText()).includes(nameOf[target]) || !(await fe.locator('input').count())) break;
      await fe.locator('input').nth(0).fill('100'); await fe.locator('input').nth(1).fill('10'); await fe.getByRole('button', { name: /Complete set/ }).click(); await sleep(1500);
    }
    const fq = await p.locator('[id^="effort-"]').count();
    if (fq) { await p.locator('[id^="effort-"]').first().getByRole('button', { name: /^Not sure/ }).click(); await sleep(1500); }
    await p.reload(); await sleep(3500);
    note('Focus mode: finish, answer, reload', { picked: picked2.map(x => nameOf[x]), finished: nameOf[target], focusEntry: focusInputs > 0, questionShown: fq > 0, efforts: (await efforts()).slice(-3), screen: (await text()).split('\n').filter(Boolean).slice(4, 14).join(' | ') });
  } catch (e) { R.error = e.message.split('\n')[0]; await p.screenshot({ path: '/tmp/p5-error.png' }).catch(() => {}); }
  R.errors = errs; console.log(JSON.stringify(R, null, 1)); await b.close();
})();
