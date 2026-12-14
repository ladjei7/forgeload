// UX audit close-out (UX-04 to UX-16; UX-01/02/03/17 are in ux-logging.cjs, UX-10's volume also in r01-finish.cjs).
// Needs pgmock.cjs and `next start`. Screenshots: /tmp/uxa/<label>-*.png (iPhone-sized, 390 or 320 wide).
//   node tests/e2e/ux-audit.cjs [label] [scenario ...]   scenarios: ux04 ux05 ux06 ux07 ux08 ux09 ux10 ux11 ux12 ux13 ux14 ux15 ux16
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const AXE = process.env.AXE || (() => { try { return require.resolve('axe-core/axe.min.js'); } catch { return '/tmp/axe/node_modules/axe-core/axe.min.js'; } })();
const hook = (path, q = {}) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const dump = async () => (await fetch(API + '/__dump')).json();
const [label = 'run', ...only] = process.argv.slice(2);
const want = s => !only.length || only.includes(s);
fs.mkdirSync('/tmp/uxa', { recursive: true });
const R = { label, app: APP, steps: [] };
const note = (step, extra = {}) => R.steps.push({ step, ...extra });
// Thu Dec 10 2026, 18:00 in Chicago: the week fixtures are built around it.
const THURSDAY = new Date('2026-12-11T00:00:00Z');

async function open(b, { seed = 'ux', width = 390, height = 844, clock = null, light = false, path = '/' } = {}) {
  await hook('__reset', { seed });
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const dialogs = []; p.on('dialog', d => { dialogs.push(d.message()); return d.accept(); });
  if (clock) await p.clock.install({ time: clock });
  await p.goto(APP + '/login'); await sleep(1000);
  if (light) await p.evaluate(() => localStorage.setItem('fl-theme', 'light'));
  await p.locator('input[type=email]').fill('t@example.com'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter'); await sleep(2500);
  if (path !== '/') { await p.goto(APP + path); await sleep(2500); } else await sleep(500);
  return { ctx, p, errs, dialogs };
}
const shot = (p, n, full = false) => p.screenshot({ path: `/tmp/uxa/${label}-${n}.png`, fullPage: full }).catch(() => {});
const text = async p => (await p.locator('main').evaluate(m => m.innerText).catch(() => '')).replace(/[ \t]+/g, ' ');
/** Anything visible inside the scroller that reaches past the screen's right edge (or the page scrolls sideways). */
const overflow = p => p.evaluate(() => {
  const vw = document.documentElement.clientWidth, sc = document.getElementById('app-scroll') ?? document.scrollingElement;
  const out = [];
  for (const el of document.querySelectorAll('main *, nav[aria-label="Main"] *')) {
    const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
    if (!r.width || st.visibility === 'hidden' || st.display === 'none') continue;
    if (r.right > vw + 0.5) out.push(`${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''} "${(el.innerText || el.value || '').trim().slice(0, 30)}" right=${Math.round(r.right)}`);
  }
  // Report the outermost offenders only.
  return { viewport: vw, scrollWidth: sc.scrollWidth, sideways: sc.scrollWidth > sc.clientWidth + 1, offenders: out.slice(0, 6), count: out.length };
});
async function axe(p, rules) {
  if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ path: AXE });
  return p.evaluate(async rules => { const r = await window.axe.run(document.querySelector('main'), rules ? { runOnly: rules } : undefined); return r.violations.map(v => ({ id: v.id, nodes: v.nodes.length, sample: v.nodes[0]?.html?.slice(0, 120) })); }, rules);
}
/** WCAG contrast of each small text node with a positive (fl-ok) color, against its actual composited background. */
const okContrast = p => p.evaluate(() => {
  const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const bgOf = el => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } } let base = parse(getComputedStyle(document.body).backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 }; for (const l of layers.reverse()) base = over(l, base); return base; };
  const out = [];
  for (const el of document.querySelectorAll('main *')) {
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const st = getComputedStyle(el); const fg = parse(st.color); if (!fg) continue;
    const ok = getComputedStyle(document.documentElement).getPropertyValue('--fl-ok').trim();
    const okRgb = (() => { const d = document.createElement('i'); d.style.color = ok; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })();
    const okTint = /text-fl-ok/.test(el.className) || st.color === okRgb || /ok/.test(el.className);
    if (!okTint || parseFloat(st.fontSize) > 18.6) continue;
    const bg = bgOf(el); const L1 = lum(over(fg, bg)), L2 = lum(bg);
    out.push({ text: el.textContent.trim().slice(0, 24), size: st.fontSize, ratio: Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100 });
  }
  return out;
});

(async () => {
  const b = await chromium.launch();
  const run = async (name, fn) => { if (!want(name)) return; try { await fn(); } catch (e) { note(`${name}: script error`, { error: e.message.split('\n')[0] }); } };

  // UX-04: Home and Plan at 320/375/390, normal and 200% root text, with a weekly schedule and a long workout name.
  await run('ux04', async () => {
    for (const width of [320, 375, 390]) for (const scale of [1, 2]) {
      const { ctx, p } = await open(b, { seed: 'week-rest', width, clock: THURSDAY });
      const setScale = () => p.evaluate(s => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale);
      await setScale(); await sleep(400);
      const home = await overflow(p);
      if (scale === 2 && width === 390) await shot(p, 'ux04-home-390-200', true);
      await p.goto(APP + '/plan'); await sleep(2500); await setScale();
      // Open the long-named workout and the weekly schedule.
      const long = p.getByRole('button', { name: /Control B/ }).first(); if (await long.count()) { await long.click(); await sleep(1200); }
      const sched = p.locator('main details[aria-label="Schedule"] > summary'); if (await sched.count()) { await sched.click(); await sleep(400); }
      const plan = await overflow(p);
      const weekdays = await p.evaluate(() => ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(w => { const el = [...document.querySelectorAll('main *')].find(e => e.children.length === 0 && e.textContent.trim() === w); if (!el) return [w, 'missing']; const r = el.getBoundingClientRect(); return [w, r.right <= document.documentElement.clientWidth + 0.5 ? 'fits' : `cut at ${Math.round(r.right)}`]; }));
      const actions = await p.evaluate(() => ['Rename', 'Remove'].map(n => { const el = [...document.querySelectorAll('main button')].find(e => e.textContent.trim() === n); if (!el) return [n, 'missing']; const r = el.getBoundingClientRect(); return [n, r.right <= document.documentElement.clientWidth + 0.5 ? 'fits' : `cut at ${Math.round(r.right)}`]; }));
      if (width === 390 && scale === 2) await shot(p, 'ux04-plan-390-200', true);
      if (width === 320 && scale === 1) await shot(p, 'ux04-plan-320-100', true);
      note(`UX-04 ${width}px ${scale * 100}%`, { home, plan, weekdays: Object.fromEntries(weekdays), actions: Object.fromEntries(actions) });
      await ctx.close();
    }
  });

  // UX-05: the same catalog exercise (Leg Press) gives the same written cues in Library, Plan and Train; a custom
  // exercise with none gets an honest fallback; the video link says it is an external search.
  await run('ux05', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'week', path: '/library' });
    const cueText = async scope => (await scope.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await p.getByRole('textbox', { name: /Search exercises/ }).fill('leg press'); await sleep(1500);
    await p.locator('main li').filter({ hasText: /^Leg Press/ }).first().locator('button').first().click(); await sleep(800);
    const lib = await cueText(p.locator('main li').filter({ hasText: /^Leg Press/ }).first());
    await shot(p, 'ux05-library');
    await p.getByRole('textbox', { name: /Search exercises/ }).fill('forgeload qa'); await sleep(1500);
    await p.locator('main li').filter({ hasText: /ForgeLoad QA Cable Row/ }).first().locator('button').first().click(); await sleep(800);
    const custom = await cueText(p.locator('main li').filter({ hasText: /ForgeLoad QA Cable Row/ }).first());
    await p.goto(APP + '/plan'); await sleep(2500);
    await p.getByRole('button', { name: /Control B/ }).first().click(); await sleep(1200);
    const planRow = p.locator('main li').filter({ hasText: /^Leg Press/ }).first();
    await planRow.getByRole('button', { name: /How to do it/ }).click(); await sleep(800);
    const plan = await cueText(planRow);
    await p.goto(APP + '/log'); await sleep(2500);
    const other = p.getByRole('button', { name: /Control B/ }); if (await other.count()) { await other.first().click(); await sleep(1200); }
    const trainHow = p.getByRole('button', { name: /How to do it/ }).first();
    let train = ''; if (await trainHow.count()) { await trainHow.click(); await sleep(800); train = await cueText(p.locator('main')); }
    const cue = t => ({ setup: /Set up/.test(t), eachRep: /Each rep/.test(t), watch: /Watch for/.test(t), noNotes: /No technique notes yet/.test(t), videoLabel: (t.match(/(Watch a video|Search YouTube[^↗]*|YouTube search[^↗]*)/) ?? [null])[0] });
    note('UX-05 guidance', { library: cue(lib), plan: cue(plan), train: cue(train), customLibrary: { ...cue(custom), fallback: (custom.match(/No written steps[^.]*\.|No technique notes yet\./) ?? [null])[0] },
      sameFirstCue: (() => { const f = t => (t.match(/Set up\s*1?\.?\s*([^.]{10,80})/) ?? [])[1]?.trim(); return { library: f(lib) ?? null, plan: f(plan) ?? null, train: f(train) ?? null }; })(), errors: errs });
    await ctx.close();
  });

  // UX-06: Home's two cards agree on how the plan follows the week: rotation, rest day, planned day, missed day, in progress.
  await run('ux06', async () => {
    for (const v of ['week', 'week-rest', 'week-planned', 'week-missed', 'week-active']) {
      const { ctx, p, errs } = await open(b, { seed: v, clock: THURSDAY });
      const t = await text(p);
      const weekCard = await p.locator('section[aria-label="This week"]').innerText().catch(() => '');
      await shot(p, `ux06-${v}`);
      const hero = (await p.locator('main section').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220);
      const prompt = (t.match(/You planned [^\n]*/) ?? [null])[0];
      note(`UX-06 ${v}`, { hero, prompt, weekCard: weekCard.replace(/\s+/g, ' ').slice(0, 300), errors: errs });
      await ctx.close();
    }
  });

  // UX-07: three finished workouts on two days this week (plus one late Sunday, last week in Chicago time).
  await run('ux07', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'week', clock: THURSDAY });
    const card = (await p.locator('section[aria-label="This week"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    const recent = (await p.locator('main section').filter({ hasText: 'Recent workouts' }).innerText().catch(() => '')).replace(/\s+/g, ' ');
    const dots = await p.locator('section[aria-label="This week"] [aria-label$=": trained"]').count();
    await shot(p, 'ux07-home');
    note('UX-07 this week', { card: card.slice(0, 160), dotsDone: dots, recent: recent.slice(0, 200), errors: errs });
    await ctx.close();
  });

  // UX-08: New plan reachable from the top; a Replace picker names its task and the Add picker isn't also offered;
  // focus returns to the edited row after Save.
  await run('ux08', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'ux', path: '/plan' });
    const create = await p.evaluate(() => { const el = [...document.querySelectorAll('main button, main a')].find(e => /^(\+ )?New plan$|^Create$/.test(e.textContent.trim())); if (!el) return null; const r = el.getBoundingClientRect(); return { text: el.textContent.trim(), y: Math.round(r.top + (document.getElementById('app-scroll')?.scrollTop ?? 0)) }; });
    const row = p.locator('main li').filter({ hasText: /ForgeLoad QA Cable Row/ }).first();
    await row.getByRole('button', { name: /Edit/ }).first().click(); await sleep(500);
    await p.getByRole('button', { name: 'Replace this exercise' }).first().click(); await sleep(500);
    const pickers = await p.evaluate(() => [...document.querySelectorAll('main input')].filter(i => /search/i.test(i.getAttribute('aria-label') ?? i.placeholder ?? '')).map(i => i.getAttribute('aria-label')));
    await shot(p, 'ux08-replace');
    await p.getByRole('button', { name: 'Cancel' }).first().click(); await sleep(300);
    const sets = p.locator('main li').filter({ hasText: /ForgeLoad QA Cable Row/ }).first().getByRole('spinbutton').first();
    if (await sets.count()) await sets.fill('2'); else await p.locator('main li input[inputmode="numeric"]').first().fill('2');
    await p.getByRole('button', { name: 'Save', exact: true }).first().click(); await sleep(1500);
    const focus = await p.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()} "${(a.textContent || '').trim().slice(0, 50)}"` : null; });
    const sections = await p.evaluate(() => [...document.querySelectorAll('main details > summary, main [aria-expanded]')].map(e => (e.textContent || '').trim().slice(0, 30)).filter(t => /Schedule|Change your plan|template/i.test(t)));
    note('UX-08 plan editing', { create, scrollHeight: await p.evaluate(() => document.getElementById('app-scroll')?.scrollHeight ?? null), pickersWhileReplacing: pickers, focusAfterSave: focus, expandable: sections, errors: errs });
    await ctx.close();
  });

  // UX-09: search while the answer is pending (delayed, and two answers out of order) in Plan's picker and Library.
  await run('ux09', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'ux', path: '/plan' });
    const add = p.locator('main section').filter({ hasText: 'Add an exercise' }).getByRole('textbox').first();
    await hook('__delay', { table: 'search_exercises', method: 'POST', ms: 1800, times: 1 });
    await add.fill('leg press'); await sleep(500);
    const pending = (await p.locator('[aria-label^="Exercise results"], [role=group][aria-label*="results"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await shot(p, 'ux09-plan-pending');
    await sleep(2200);
    const settled = (await p.locator('[aria-label^="Exercise results"], [role=group][aria-label*="results"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    // Out of order: the answer for "plank" is held back until after the answer for "leg press calf".
    await add.fill(''); await sleep(300);
    await hook('__delay', { table: 'search_exercises', method: 'POST', ms: 2500, times: 1 });
    await add.fill('plank'); await sleep(400); await add.fill('leg press calf'); await sleep(600);
    const mid = (await p.locator('[aria-label^="Exercise results"], [role=group][aria-label*="results"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sleep(2800);
    const late = (await p.locator('[aria-label^="Exercise results"], [role=group][aria-label*="results"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    // A settled search with no results offers Create; a pending one never does.
    await hook('__delay', { table: 'search_exercises', method: 'POST', ms: 1500, times: 1 });
    await add.fill('zzqx row'); await sleep(400);
    const emptyPending = (await p.locator('main').innerText()).includes('Add "zzqx row"');
    await sleep(2000);
    const emptySettled = (await p.locator('main').innerText()).includes('Add "zzqx row"');
    await add.fill('');
    // Library: a new query while the previous results are on screen.
    await p.goto(APP + '/library'); await sleep(2500);
    const box = p.getByRole('textbox', { name: /Search exercises/ });
    await box.fill('plank'); await sleep(1500);
    await hook('__delay', { table: 'search_exercises', method: 'POST', ms: 1800, times: 1 });
    await box.fill('leg press'); await sleep(500);
    const libPending = { plankShown: await p.locator('main li').filter({ hasText: /^Plank/ }).count(), text: (await text(p)).slice(0, 200) };
    await shot(p, 'ux09-library-pending');
    await sleep(2200);
    const libSettled = await p.locator('main li').filter({ hasText: /Leg Press/ }).count();
    note('UX-09 search pending', { plan: { pending, settled, outOfOrderMid: mid, outOfOrderLate: late, emptyPending, emptySettled }, library: { pending: libPending, settledLegPressItems: libSettled }, errors: errs });
    await ctx.close();
  });

  // UX-10: a workout left open 20 h 26 min with two legacy sets, resumed, three sets logged in blocks, finished.
  await run('ux10', async () => {
    const { ctx, p, errs, dialogs } = await open(b, { seed: 'overnight' });
    // Resume from Home in one tap, then read the elapsed time and the long-open note in Train.
    const resume = p.getByRole('link', { name: /Resume/ }).or(p.getByRole('button', { name: /Resume/ })).first();
    const resumeShown = await resume.count();
    await resume.click(); await sleep(3500);
    const resumedAt = p.url().replace(APP, '');
    const elapsedLabel = await p.locator('[aria-label^="Open for"], [aria-label^="Elapsed"]').first().getAttribute('aria-label').catch(() => null);
    const elapsedShown = await p.locator('[aria-label^="Open for"], [aria-label^="Elapsed"]').first().innerText().catch(() => null);
    const trainNote = await p.locator('main p[role=note]').first().innerText().catch(() => null);
    await shot(p, 'ux10-resumed');
    const logRow = async (blk, i, w, r) => { const row = p.locator(`#set-${blk}-${i}`); await row.locator('input').nth(0).fill(String(w)); await row.locator('input').nth(1).fill(String(r)); await row.getByRole('button', { name: `Log set ${i + 1}` }).click(); await sleep(900); };
    await logRow('pe1', 0, 90, 5); await logRow('pe2', 0, 60, 10); await logRow('pe2', 1, 60, 9);
    await p.getByRole('button', { name: /^(Finish|Saving…)$/ }).click(); await sleep(4000);
    const t = await text(p);
    await shot(p, 'ux10-summary', true);
    const d = await dump(); const sess = d.workout_sessions.find(x => x.id === 'sess-open');
    const logs = d.exercise_logs.filter(l => l.workout_session_id === 'sess-open'); const sets = d.exercise_sets.filter(x => logs.some(l => l.id === x.exercise_log_id));
    note('UX-10 overnight summary', { resume: { shown: resumeShown, landedOn: resumedAt, elapsedLabel, elapsedShown, trainNote }, prompts: dialogs, time: (t.match(/TIME\s*\n?\s*([^\n]+)/i) ?? [])[1] ?? null, longNote: (t.match(/[^\n]*(open for|left open|long time)[^\n]*/i) ?? [null])[0], sets: +(t.match(/SETS\s*\n\s*(\d+)/i)?.[1] ?? NaN),
      total: (t.match(/Total lifted:? ?([\d,]+) lb/) ?? [])[1] ?? null, scopeNote: (t.match(/[^\n]*(saved without a block|Also saved|earlier sets|legacy)[^\n]*/i) ?? [null])[0], stored: { finished: !!sess?.completed_at, sets: sets.length, volume: sets.reduce((v, x) => v + x.weight * x.reps, 0) }, errors: errs });
    await ctx.close();
  });

  // UX-11: four lifts, two with history; same-day workouts; a record that names what it is; badges that add up.
  await run('ux11', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'progress', path: '/progress' });
    const t = await text(p);
    const lifts = await p.locator('main section').filter({ hasText: 'Your lifts' }).locator('li > button').allInnerTexts();
    const legPress = p.locator('main section').filter({ hasText: 'Your lifts' }).locator('li').filter({ hasText: /^Leg Press/ }).first();
    const lp = (await legPress.innerText()).replace(/\s+/g, ' ');
    const cable = p.locator('main section').filter({ hasText: 'Your lifts' }).locator('li').filter({ hasText: /ForgeLoad QA Cable Row/ }).first();
    await cable.locator('button').first().click(); await sleep(600);
    const rows = await cable.locator('tbody tr').allInnerTexts();
    const chart = cable.locator('svg[role=img]');
    await chart.focus(); await p.keyboard.press('ArrowLeft'); await sleep(200);
    const chartLeft = (await cable.locator('[aria-live=polite]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await p.keyboard.press('ArrowRight'); await sleep(200);
    const chartRight = (await cable.locator('[aria-live=polite]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await shot(p, 'ux11-progress', true);
    note('UX-11 progress', { headline: t.split('\n').find(l => /lift|stronger|workouts done/i.test(l)) ?? null, lifts: lifts.map(x => x.replace(/\s+/g, ' ')), legPressRow: lp, cableRows: rows.map(x => x.replace(/\s+/g, ' ')), chartLeft, chartRight,
      records: (await p.locator('main section').filter({ hasText: 'Recent records' }).innerText()).replace(/\s+/g, ' ').slice(0, 300), errors: errs });
    await ctx.close();
  });

  // UX-12: every small positive badge on Progress has at least 4.5:1 contrast, both themes.
  await run('ux12', async () => {
    for (const light of [false, true]) {
      const { ctx, p, errs } = await open(b, { seed: 'progress', path: '/progress', light });
      await p.locator('main section').filter({ hasText: 'Your lifts' }).locator('li').filter({ hasText: /ForgeLoad QA Cable Row/ }).first().locator('button').first().click(); await sleep(600);
      const c = await okContrast(p); const ax = await axe(p, ['color-contrast']);
      await shot(p, `ux12-${light ? 'light' : 'dark'}`);
      note(`UX-12 ${light ? 'light' : 'dark'}`, { min: c.length ? Math.min(...c.map(x => x.ratio)) : null, badges: c.slice(0, 8), axeContrast: ax, errors: errs });
      await ctx.close();
    }
  });

  // UX-13: onboarding position and instructions (the change-training-days path, which pre-selects answers).
  await run('ux13', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'control', path: '/start?change=1' });
    const steps = [];
    for (let i = 0; i < 7; i++) {
      const pos = await p.evaluate(() => { const el = [...document.querySelectorAll('main *')].find(e => /^Step \d of \d$/.test((e.textContent || '').trim()) && e.children.length === 0); const pb = document.querySelector('main [role=progressbar]'); return { visible: el ? el.textContent.trim() : null, progressbar: pb ? { now: pb.getAttribute('aria-valuenow'), max: pb.getAttribute('aria-valuemax'), text: pb.getAttribute('aria-valuetext'), label: pb.getAttribute('aria-label') } : null }; });
      const t = await text(p);
      const h1 = await p.locator('main h1').innerText().catch(() => '');
      const instr = await p.locator('main h1 + p').innerText().catch(() => '');
      const ax = i === 0 || i === 6 ? await axe(p, ['aria-prohibited-attr', 'aria-allowed-attr']) : undefined;
      steps.push({ i: i + 1, h1, instruction: instr, position: pos, axe: ax, skipText: i === 6 ? (t.match(/No injuries, skip/) ?? [null])[0] : undefined, fieldLabel: i === 6 ? await p.locator('main textarea, main input[type=text]').first().evaluate(e => e.labels?.[0]?.innerText ?? e.getAttribute('aria-label')).catch(() => null) : undefined });
      if (i === 0) await shot(p, 'ux13-step1');
      if (i === 3) { await shot(p, 'ux13-focus'); await p.getByRole('button', { name: 'Continue' }).click(); await sleep(500); continue; }
      if (i === 6) { await shot(p, 'ux13-injury'); await p.getByRole('button', { name: 'No injuries, skip' }).click(); await sleep(900); steps.push({ i: 8, afterSkip: (await p.locator('main h1').innerText().catch(() => '')) }); break; }
      const card = p.locator('main button[aria-pressed], main button[role=radio], main .space-y-3 > button').first();
      await card.click(); await sleep(700);
    }
    note('UX-13 onboarding', { steps, errors: errs });
    await ctx.close();
  });

  // UX-14: the custom exercise form says what can be tracked; timed and assisted lifts work end to end.
  await run('ux14', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'ux', path: '/library' });
    await p.getByRole('button', { name: '+ New' }).click(); await sleep(400);
    const form = p.locator('main section[aria-label="New exercise"]');
    const options = await form.locator('select').nth(2).locator('option').allInnerTexts().catch(() => []);
    const explainer = (await p.locator('#tracking-help').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await shot(p, 'ux14-form');
    // 1) Create a custom timed hold and a custom assisted lift in Library.
    const make = async (name, muscle, equipment, tracking) => {
      if (!(await form.count())) { await p.getByRole('button', { name: '+ New' }).click(); await sleep(400); }
      await form.locator('input').first().fill(name);
      await form.locator('select').nth(0).selectOption(muscle); await form.locator('select').nth(1).selectOption(equipment); await form.locator('select').nth(2).selectOption(tracking);
      await sleep(200); const weightMeans = await form.getByText(/Weight means|Assistance means/).allInnerTexts();
      await form.getByRole('button', { name: 'Save' }).click(); await sleep(1500);
      return weightMeans;
    };
    const wsMeans = await make('Wall Sit Custom', 'Quads', 'Bodyweight', 'duration');
    const apMeans = await make('Band Pull-up Custom', 'Back', 'Band', 'assisted_reps');
    let d = await dump();
    const stored = Object.fromEntries(d.exercises.filter(x => /Custom$/.test(x.name)).map(x => [x.name, { tracking: x.tracking_type, load: x.load_convention, user: x.user_id }]));
    // 2) Add both to the plan's workout.
    await p.goto(APP + '/plan'); await sleep(2500);
    const add = async (name, min, max) => {
      const box = p.getByRole('combobox', { name: /Search exercises to add/ }).or(p.getByLabel(/Search exercises to add/)).first();
      await box.fill(name); await sleep(1500);
      await p.locator('[role=group][aria-label^="Exercise results"]').getByRole('button', { name: new RegExp(name) }).first().click(); await sleep(300);
      const sec = p.locator('main div', { has: p.getByRole('heading', { name: /^Add an exercise to/ }) }).last();
      await sec.getByLabel('Sets').fill('1'); await sec.getByLabel('Min reps').fill(String(min)); await sec.getByLabel('Max reps').fill(String(max));
      await sec.getByRole('button', { name: 'Add exercise' }).click(); await sleep(1800);
    };
    await add('Wall Sit Custom', 30, 45); await add('Band Pull-up Custom', 8, 10);
    // 3) Log one set of each in Train.
    await p.goto(APP + '/log'); await sleep(3000);
    await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(2500);
    const train = {};
    for (const [name, w, r] of [['Wall Sit Custom', 0, 45], ['Band Pull-up Custom', 40, 10]]) {
      const sec = p.locator(`main section[aria-label="${name}"]`);
      await sec.scrollIntoViewIfNeeded().catch(() => {});
      const t = (await sec.innerText().catch(() => '')).replace(/\s+/g, ' ');
      train[name] = { text: t.slice(0, 260), sec: /\bsec\b/i.test(t), assist: /lb assist/i.test(t) && /Weight is the assistance/.test(t) };
      const inputs = sec.locator('input'); await inputs.nth(0).fill(String(w)); await inputs.nth(1).fill(String(r));
      await sec.getByRole('button', { name: 'Log set 1' }).click(); await sleep(1200);
    }
    await shot(p, 'ux14-train', true);
    await p.getByRole('button', { name: /^(Finish|Saving…)$/ }).click(); await sleep(4500);
    const summary = (await text(p)).replace(/\s+/g, ' ');
    await p.getByRole('button', { name: 'Done' }).click().catch(() => {}); await sleep(800);
    // Next time: the targets move the right way (more seconds; less assistance).
    await p.goto(APP + '/log'); await sleep(3500);
    const next = {};
    for (const name of ['Wall Sit Custom', 'Band Pull-up Custom']) next[name] = ((await p.locator(`main section[aria-label="${name}"]`).innerText().catch(() => '')).replace(/\s+/g, ' ')).slice(0, 200);
    // 4) History, Progress and the CSV export.
    await p.goto(APP + '/history?from=home'); await sleep(3000);
    const hist = (await text(p)).replace(/\s+/g, ' ');
    await shot(p, 'ux14-history');
    await p.goto(APP + '/progress'); await sleep(3000);
    const prog = (await text(p)).replace(/\s+/g, ' ');
    await p.goto(APP + '/settings'); await sleep(2500);
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }).catch(() => null), p.getByRole('button', { name: 'Download sets (CSV)' }).click()]);
    const csv = dl ? fs.readFileSync(await dl.path(), 'utf8') : '';
    const head = csv.split('\n')[0].split(',');
    const rowsFor = name => csv.split('\n').filter(l => l.includes(name)).map(l => { const c = l.split(','); return { weight_lb: c[head.indexOf('weight_lb')], reps: c[head.indexOf('reps')], reps_measure: c[head.indexOf('reps_measure')], weight_meaning: c[head.indexOf('weight_meaning')] }; });
    const pick = (t, name) => (t.match(new RegExp(`${name}[^]{0,80}`)) ?? [null])[0];
    note('UX-14 custom timed and assisted', {
      trackingOptions: options, explainer, weightMeansShown: { timed: wsMeans, assisted: apMeans }, stored,
      train, summaryTotal: (summary.match(/(No t|T)otal lifted[^.]*/) ?? [null])[0], nextTime: next,
      history: { wallSit: pick(hist, 'Wall Sit Custom'), pullup: pick(hist, 'Band Pull-up Custom') },
      progress: { wallSit: pick(prog, 'Wall Sit Custom'), pullup: pick(prog, 'Band Pull-up Custom') },
      csv: { wallSit: rowsFor('Wall Sit Custom'), pullup: rowsFor('Band Pull-up Custom') }, errors: errs });
    await ctx.close();
  });

  // UX-15: Home's first action reviews; only Train's Start creates a workout; Resume is one tap.
  // UX-09 regression: the search for "Leg Press" fails; the picker offers Retry (never "Add as custom"), and Retry
  // finds the existing lift, which is then added to the plan with no duplicate exercise created.
  await run('ux09retry', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'ux', path: '/plan' });
    const before = await dump();
    const exBefore = before.exercises.length;
    const box = p.getByLabel(/Search exercises to add/).first();
    await hook('__failnext', { table: 'search_exercises', method: 'POST', status: 500, times: 1 });
    await box.fill('Leg Press'); await sleep(1500);
    const picker = p.locator('[role=group][aria-label^="Exercise results"]').first();
    const failed = (await picker.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const createWhileFailed = await p.getByRole('button', { name: /Add "Leg Press" as a custom/ }).count();
    const retryShown = await p.getByRole('button', { name: 'Retry search' }).count();
    await shot(p, 'ux09-failed');
    if (!retryShown) { note('UX-09 failed search then Retry', { failed, retryShown, createWhileFailed, errors: errs }); await ctx.close(); return; }
    await p.getByRole('button', { name: 'Retry search' }).click();
    const createDuringRetry = await p.getByRole('button', { name: /Add "Leg Press" as a custom/ }).count();
    await sleep(1500);
    const afterRetry = (await picker.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const createAfterRetry = await p.getByRole('button', { name: /Add "Leg Press" as a custom/ }).count();
    const focusAfterRetry = await p.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await shot(p, 'ux09-retried');
    await picker.getByRole('button', { name: /^Leg Press Machine|^Leg Press\b/ }).first().click(); await sleep(300);
    await p.getByRole('button', { name: 'Add exercise' }).click(); await sleep(1800);
    const after = await dump();
    const added = after.plan_exercises.filter(x => !before.plan_exercises.some(y => y.id === x.id)).map(x => ({ name: x.exercise_name, exercise_id: x.exercise_id }));
    // A settled, successful empty search still offers Create.
    await box.fill('Zzqx Sled Drag'); await sleep(1500);
    const createForEmpty = await p.getByRole('button', { name: /Add "Zzqx Sled Drag" as a custom/ }).count();
    note('UX-09 failed search then Retry', { failed, retryShown, createWhileFailed, createDuringRetry, afterRetry, createAfterRetry, focusAfterRetry,
      added, exercisesBefore: exBefore, exercisesAfter: after.exercises.length, legPressRows: after.exercises.filter(x => /^leg press$/i.test(x.name)).length, createForEmpty, errors: errs });
    await ctx.close();
  });

  // UX-14 regression: a distance_duration exercise in the workout is explained and can't be logged, in Standard and
  // Focus; the Cable Row blocks before and after it log and finish as usual.
  await run('ux14guard', async () => {
    const { ctx, p, errs, dialogs } = await open(b, { seed: 'uxdistance', path: '/log' });
    await sleep(1500);
    const erg = () => p.locator('main section[aria-label^="Rowing Erg Distance"]');
    const read = async () => ({ note: await erg().locator('[role=note]').innerText().catch(() => null), inputs: await erg().locator('input').count(),
      logButtons: await erg().getByRole('button', { name: /Log set|Complete set|Hit target/ }).count(), swap: await erg().getByRole('button', { name: 'Swap exercise' }).count() });
    const preview = await read();
    await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(2500);
    const standard = await read();
    // Standard: log the first Cable Row block (before the erg).
    const first = p.locator('main section[aria-label^="ForgeLoad QA Cable Row"]').first();
    await first.locator('input').nth(0).fill('90'); await first.locator('input').nth(1).fill('5');
    await first.getByRole('button', { name: 'Log set 1' }).click(); await sleep(1200);
    await shot(p, 'ux14-guard-standard', true);
    const progressStandard = await p.getByRole('progressbar').first().getAttribute('aria-valuemax').catch(() => null);
    // Focus: it opens on the next loggable block, not the erg; Previous shows the erg with the same guard.
    await p.locator('main button', { hasText: /^Focus mode/ }).click(); await sleep(800);
    const focusOpensOn = await p.locator('main section[aria-label]').first().getAttribute('aria-label');
    await p.getByRole('button', { name: '← Previous' }).click(); await sleep(500);
    const focus = await read();
    const focusPosition = await p.locator('main').getByText(/^Exercise \d of \d$/).innerText().catch(() => null);
    await shot(p, 'ux14-guard-focus');
    await p.getByRole('button', { name: 'Next →' }).click(); await sleep(500);
    // Log both sets of the second Cable Row block in Focus.
    for (let k = 0; k < 2; k++) {
      const entry = p.locator('#focus-entry'); const ins = entry.locator('input');
      await ins.nth(0).fill('80'); await ins.nth(1).fill('10');
      await entry.getByRole('button', { name: /Complete set|Hit target/ }).click(); await sleep(1500);
      const later = p.getByRole('button', { name: /Later|Skip/ }); if (await later.count()) { await later.first().click(); await sleep(400); }
    }
    await p.locator('main button', { hasText: /^Focus mode/ }).click(); await sleep(600);
    await p.getByRole('button', { name: /^Finish$/ }).click(); await sleep(4500);
    const summary = (await text(p)).replace(/\s+/g, ' ');
    const d = await dump();
    const sess = d.workout_sessions.find(x => x.id !== 'sess-past' && x.completed_at);
    const logs = d.exercise_logs.filter(l => l.workout_session_id === sess?.id);
    const setsOf = l => d.exercise_sets.filter(x => x.exercise_log_id === l.id).map(x => `${x.weight}x${x.reps}`);
    note('UX-14 distance_duration guard', { preview, standard, progressStandard, focusOpensOn, focus, focusPosition, finishPrompts: dialogs,
      summary: { sets: (summary.match(/SETS (\d+)/) ?? [])[1] ?? null, total: (summary.match(/Total lifted: ([\d,]+) lb/) ?? [])[1] ?? null },
      stored: { finished: !!sess, logs: logs.map(l => ({ name: l.exercise_name, sets: setsOf(l) })) }, errors: errs });
    await ctx.close();
  });

  await run('ux15', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'week' });
    const homeAction = (await p.locator('main a, main button').filter({ hasText: /Start workout|Review & start|Train anyway/ }).first().innerText().catch(() => null));
    const before = (await dump()).workout_sessions.length;
    await p.locator('main a, main button').filter({ hasText: /Start workout|Review & start|Train anyway/ }).first().click(); await sleep(2500);
    const afterHomeTap = (await dump()).workout_sessions.length;
    const trainAction = await p.locator('main button').filter({ hasText: /^Start workout$/ }).count();
    await shot(p, 'ux15-train-preview');
    await p.getByRole('button', { name: /^Start workout$/ }).click(); await sleep(2500);
    const afterStart = (await dump()).workout_sessions.length;
    await p.goto(APP + '/'); await sleep(2500);
    const resume = await p.locator('main a').filter({ hasText: /Resume workout/ }).count();
    await shot(p, 'ux15-home');
    note('UX-15 start', { homeAction, sessionsCreatedByHomeTap: afterHomeTap - before, trainStartButtons: trainAction, sessionsCreatedByTrainStart: afterStart - afterHomeTap, resumeOnHome: resume, errors: errs });
    await ctx.close();
  });

  // UX-16: Library keeps its search and filters across a tab round trip and offers Clear; back links go where you came from.
  await run('ux16', async () => {
    const { ctx, p, errs } = await open(b, { seed: 'week', path: '/library' });
    await p.getByRole('textbox', { name: /Search exercises/ }).fill('leg'); await sleep(300);
    const muscleSel = p.getByLabel('Filter by muscle'); const mOpts = await muscleSel.locator('option').evaluateAll(os => os.map(o => o.value).filter(Boolean)); const mPick = mOpts.includes('Quads') ? 'Quads' : mOpts[0]; await muscleSel.selectOption(mPick);
    await sleep(1200);
    await p.locator('nav[aria-label="Main"] a', { hasText: 'Plan' }).click(); await sleep(1800);
    await p.locator('nav[aria-label="Main"] a', { hasText: 'Library' }).click(); await sleep(1800);
    const kept = { query: await p.getByRole('textbox', { name: /Search exercises/ }).inputValue().catch(() => null), muscle: await p.getByLabel('Filter by muscle').inputValue().catch(() => null), musclePicked: mPick, clear: await p.getByRole('button', { name: /^Clear/ }).count() };
    const libFromNav = (await p.locator('main').innerText()).match(/Back to [A-Za-z]+/)?.[0] ?? null;
    await shot(p, 'ux16-library-return');
    await p.goto(APP + '/plan'); await sleep(2500);
    await p.locator('main a', { hasText: /Browse the exercise library/ }).first().click(); await sleep(2000);
    const libFromPlan = (await p.locator('main').innerText()).match(/Back to [A-Za-z]+/)?.[0] ?? null;
    await p.goto(APP + '/'); await sleep(2500);
    await p.locator('main a', { hasText: 'See all' }).click(); await sleep(2500);
    const histFromHome = (await p.locator('main a').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    const histFromHomeHref = await p.locator('main a').first().getAttribute('href').catch(() => null);
    await p.goto(APP + '/progress'); await sleep(2500);
    await p.locator('main a', { hasText: 'All workouts' }).click(); await sleep(2500);
    const histFromProgress = (await p.locator('main a').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    note('UX-16 navigation', { libraryAfterTabTrip: kept, libraryBackLink: { fromNav: libFromNav, fromPlan: libFromPlan }, historyBackLink: { fromHome: histFromHome, fromHomeHref: histFromHomeHref, fromProgress: histFromProgress }, errors: errs });
    await ctx.close();
  });

  console.log(JSON.stringify(R, null, 1));
  await b.close();
})();
