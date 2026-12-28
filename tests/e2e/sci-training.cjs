// Training-science corrections (SCI-01 to SCI-12) in the real app: onboarding answers, the finished plan, the saved rows,
// Home, Train, swaps and the weekly schedule. Needs pgmock.cjs and `next start`. Screenshots: /tmp/sci-shots/<label>-*.png
//   node tests/e2e/sci-training.cjs [label] [profiles | units | jobs | areas | visits | swaps | choices ...]
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = process.env.API || 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const hook = (path, q = {}) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const dump = async () => (await fetch(API + '/__dump')).json();
const [label = 'run', ...only] = process.argv.slice(2);
const want = s => !only.length || only.includes(s);
fs.mkdirSync('/tmp/sci-shots', { recursive: true });
const R = { label, app: APP, steps: [] };
const note = (step, extra = {}) => R.steps.push({ step, ...extra });
/** `full`: the app scrolls inside the page, so make the window tall enough to show everything, then put it back. */
const shot = async (p, n, full = true) => { if (full) { const h = await p.evaluate(() => (document.getElementById('app-scroll') ?? document.scrollingElement).scrollHeight + 90).catch(() => 844); await p.setViewportSize({ width: 390, height: Math.min(6000, Math.max(844, h)) }); await sleep(150); }
  await p.screenshot({ path: `/tmp/sci-shots/${label}-${n}.png` }).catch(() => {}); if (full) await p.setViewportSize({ width: 390, height: 844 }); };
const flat = async l => (await l.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

async function open(b, seed) {
  await hook('__reset', { seed });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto(APP + '/login'); await sleep(800);
  await p.locator('input[type=email]').fill('t@example.com'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter');
  await p.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 }); await sleep(600);
  return { ctx, p, errs };
}
const { answer, pick, rendered, create, section, logSets, finish, startWorkout } = require('../support/person.cjs')(APP);
const savedPlan = d => { const pl = d.workout_plans.filter(x => x.user_id === 'u1' && x.is_active).at(-1); return d.workout_days.filter(x => x.plan_id === pl.id).sort((a, b) => a.sort_order - b.sort_order).map(w => [w.day_name, d.plan_exercises.filter(e => e.workout_day_id === w.id).sort((a, b) => a.sort_order - b.sort_order).map(e => [e.exercise_name, e.target_sets, e.rep_min, e.rep_max, d.exercises.find(x => x.id === e.exercise_id)?.tracking_type ?? null])]); };

(async () => {
  const { audited, buildFrom } = await import('../support/sciMatrix.ts');
  const { MOVEMENTS } = await import('../../app/lib/movements.ts');
  const b = await chromium.launch();
  const run = async (name, fn) => { if (!want(name)) return; try { await fn(); } catch (e) { note(`${name}: script error`, { error: e.message.split('\n').slice(0, 3).join(' | ') }); } };

  // The 13 rendered profiles of the handoff: what the screen shows is what the builder made, and what gets saved.
  await run('profiles', async () => {
    for (const n of [1, 4, 8, 9, 10, 15, 19, 22, 24, 25, 26, 27, 28]) {
      const [name, a] = audited.profiles[n - 1], id = `P${String(n).padStart(2, '0')}`;
      const { ctx, p, errs } = await open(b, 'sci');
      try {
        await answer(p, a);
        if (a[7]) { const alt = { 'ppl-arnold': 'PPL/Arnold', ap: 'Anterior/Posterior' }[a[7]]; await p.locator('main button', { has: p.getByText(alt, { exact: true }) }).click(); await sleep(300); }
        const plan = buildFrom(a), screen = await rendered(p), explain = await flat(p.locator('main div', { has: p.getByText('Why this split.') }).last());
        const expected = plan.tpl.days.map((d, i) => [d.name, d.exercises.map((e, j) => [...e, MOVEMENTS[e[0]].measure === 'seconds', plan.labels[i][j]])]);
        await shot(p, id);
        await create(p);
        const saved = savedPlan(await dump());
        // Saved rows keep every set count and range; every exercise is linked, and measured the way the plan is written.
        const rows = saved.map(([d, ex]) => [d, ex.map(e => e.slice(1, 4))]), wantRows = plan.tpl.days.map(d => [d.name, d.exercises.map(e => e.slice(1))]);
        const units = saved.every(([, ex], i) => ex.every((e, j) => e[4] && (e[4] === 'duration') === (MOVEMENTS[plan.tpl.days[i].exercises[j][0]].measure === 'seconds')));
        note(`${id} ${name}`, { answers: a, matches: JSON.stringify(screen) === JSON.stringify(expected), savedMatches: JSON.stringify(rows) === JSON.stringify(wantRows), allLinkedRightUnit: units, saved: saved.map(([d, ex]) => `${d}: ${ex.map(e => `${e[0]} ${e[1]}x${e[2]}-${e[3]}`).join(' / ')}`),
          notes: explain, first: screen.length ? undefined : screen, errors: errs });
      } catch (e) { note(`${id} ${name}`, { error: e.message.split('\n').slice(0, 2).join(' | ') }); }
      await ctx.close();
    }
  });

  // SCI-01: P25 through save, Train, a logged workout and the next target; a real plank; a colliding custom exercise.
  await run('units', async () => {
    let { ctx, p, errs } = await open(b, 'sci');
    await answer(p, audited.profiles[24][1]); await create(p);
    await startWorkout(p); const crunch = section(p, 'Cable Crunch');
    const rx = await flat(crunch); await crunch.getByRole('button', { name: 'Why?' }).click(); await sleep(200); const why = await flat(crunch); await crunch.scrollIntoViewIfNeeded(); await shot(p, 'P25-train-crunch', false);
    await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(1500); await logSets(p, 'Cable Crunch', 60, [15, 15]); await finish(p);
    const log = (await dump()).exercise_logs.find(l => l.exercise_name === 'Cable Crunch');
    // Two more workouts so the rotation returns to a day with the crunch: Full Body B is next and has it too (same range).
    await p.goto(APP + '/'); await sleep(1800); await p.getByRole('button', { name: /Show all|more/i }).first().click().catch(() => {}); await sleep(200); const home = await flat(p.locator('main section[aria-label="Next workout"]'));
    await startWorkout(p); const next = await flat(section(p, 'Cable Crunch'));
    note('SCI-01 crunch after a plank', { train: rx.slice(0, 260), why: why.match(/No history yet\.[^.]*\.[^.]*\./)?.[0] ?? null, logged: [log.target_rep_min, log.target_rep_max], home: home.match(/Cable Crunch.*$/)?.[0]?.slice(0, 90) ?? null, next: next.slice(0, 200), errors: errs });
    await ctx.close();

    ({ ctx, p, errs } = await open(b, 'sci'));
    await answer(p, audited.profiles[19][1]); const onScreen = (await rendered(p))[0][1].at(-1); await create(p);
    await startWorkout(p); const plank = await flat(section(p, 'Plank')); await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(1500); await logSets(p, 'Plank', 0, [45, 40]); await finish(p);
    await p.goto(APP + '/history'); await sleep(2000); const hist = await flat(p.locator('main')); await startWorkout(p); const again = await flat(section(p, 'Plank'));
    note('SCI-01 a real plank stays seconds', { onScreen, train: plank.slice(0, 200), history: hist.match(/Plank.{0,40}/)?.[0] ?? null, next: again.slice(0, 200), errors: errs });
    await ctx.close();

    ({ ctx, p, errs } = await open(b, 'sci-custom'));
    await answer(p, audited.profiles[19][1]); await create(p);
    const row = (await dump()).plan_exercises.find(e => e.exercise_name === 'Plank'); await startWorkout(p);
    note('SCI-01 own "Plank" in reps, none in the library', { linkedTo: row.exercise_id, range: [row.rep_min, row.rep_max], train: (await flat(section(p, 'Plank'))).slice(0, 200), errors: errs });
    await ctx.close();

    // The library didn't answer while saving: the rows are unlinked, and the plank is still seconds.
    ({ ctx, p, errs } = await open(b, 'sci'));
    await answer(p, audited.profiles[19][1]); await hook('__failnext', { table: 'search_exercises', method: 'POST', status: 500, times: 60 }); await create(p); await hook('__unfail');
    const loose = (await dump()).plan_exercises.filter(e => e.exercise_name === 'Plank'); await startWorkout(p);
    note('SCI-01 library lookup failed while saving', { linked: loose.map(e => e.exercise_id), train: (await flat(section(p, 'Plank'))).slice(0, 200), errors: errs });
    await ctx.close();
  });

  // SCI-02: P08 and P19. Lower A and Lower B do the same lift for different reps; each keeps its own number.
  await run('jobs', async () => {
    for (const [seed, lift, second] of [['sci-jobs', 'Leg Press', [190, [4, 4, 4]]], ['sci-jobs19', 'Machine Shoulder Press', null]]) {
      const { ctx, p, errs } = await open(b, seed);
      await p.goto(APP + '/'); await sleep(2200); const homeA = await flat(p.locator('main section[aria-label="Next workout"]'));
      await startWorkout(p); const s = section(p, lift), trainA = await flat(s); await s.getByRole('button', { name: 'Why?' }).click(); await sleep(200); const why = await flat(s); await shot(p, `${seed}-A`, false);
      // Do Lower A as asked; then Lower B is up, and must build on B.
      const reps = seed === 'sci-jobs' ? [8, 8, 8] : [6, 6, 6]; await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(1500); await logSets(p, lift, seed === 'sci-jobs' ? 150 : 100, reps); await finish(p);
      await p.goto(APP + '/'); await sleep(2200); const homeB = await flat(p.locator('main section[aria-label="Next workout"]')); await startWorkout(p); const trainB = await flat(section(p, lift)); await shot(p, `${seed}-B`, false);
      note(`SCI-02 ${seed}`, { homeA: homeA.match(new RegExp(`${lift}.*?Target [^ ]+`))?.[0] ?? homeA.slice(0, 300), trainA: trainA.slice(0, 260), why: why.match(/Last time \(.*?workout did this[^.]*\./)?.[0] ?? why.slice(200, 700), homeB: homeB.match(new RegExp(`${lift}.*?Target [^ ]+`))?.[0] ?? homeB.slice(0, 300), trainB: trainB.slice(0, 260), errors: errs });
      await ctx.close();
    }
  });

  // SCI-03 P22: what was read is shown and editable before anything changes.
  await run('areas', async () => {
    const { ctx, p, errs } = await open(b, 'sci'); const a = audited.profiles[21][1];
    await answer(p, a, { stopAtAreas: true }); const chips = async () => p.locator('main fieldset button').evaluateAll(xs => xs.filter(x => x.getAttribute('aria-pressed') === 'true').map(x => x.textContent.replace('✓ ', '')));
    const first = await chips(), said = await flat(p.locator('main fieldset [role=status]')); await shot(p, 'P22-confirm');
    await p.locator('main fieldset').getByRole('button', { name: 'Knees' }).click(); const both = await chips(); await p.reload(); await sleep(1200); const kept = await chips();
    await p.getByRole('button', { name: 'Continue' }).click(); await sleep(500); const withKnees = await flat(p.locator('main'));
    await p.getByRole('button', { name: '← Change my answers' }).click(); await sleep(200);
    await answer(p, a, { stopAtAreas: true }); await p.locator('textarea').fill('torn pec'); await sleep(200); const unmatched = [await chips(), await flat(p.locator('main fieldset [role=status]'))];
    // Turn everything off: the plan is the balanced one, and says nothing about areas.
    for (const c of await p.locator('main fieldset button[aria-pressed=true]').all()) await c.click();
    await p.getByRole('button', { name: 'Continue' }).click(); await sleep(400); const off = await flat(p.locator('main'));
    note('SCI-03 areas confirmed first', { first, said, both, kept, chip: withKnees.match(/Go easy: [a-z, ]+/)?.[0] ?? null, unmatched, offNote: /Going easy/.test(off), errors: errs });
    await ctx.close();
  });

  // SCI-08: four or six agreed before saving; weekly days follow the visits; 3 -> 4 -> 2 keeps old plans and the rotation.
  await run('visits', async () => {
    let { ctx, p, errs } = await open(b, 'sci');
    await answer(p, audited.profiles[9][1]); const main = p.locator('main'); const four = await flat(main); await shot(p, 'P10-visits');
    await p.getByRole('radio', { name: /^6 days/ }).click(); await sleep(200); const six = await flat(main); await p.getByRole('radio', { name: /^4 days/ }).click(); await create(p);
    const kept = await p.evaluate(() => { const k = Object.keys(localStorage).find(x => x.endsWith(':answers')); return k ? JSON.parse(localStorage.getItem(k)) : null; });
    note('SCI-08 P10 days', { four: [four.match(/\d days\. [^.]*\./)?.[0] ?? null, four.match(/4 days \(our suggestion\) About \d+ sets/)?.[0] ?? null, four.match(/6 days About \d+ sets/)?.[0] ?? null], six: six.match(/4 workouts you rotate through, 6 days a week/)?.[0] ?? null, saved: { days: kept?.days, visits: kept?.visits }, errors: errs });
    await ctx.close();

    ({ ctx, p, errs } = await open(b, 'sci'));
    await answer(p, audited.profiles[0][1]); const rot = (await flat(p.locator('main'))).match(/How it rotates\..*?weeks\. Hamstring[^.]*\./)?.[0] ?? null; await create(p);
    await p.goto(APP + '/plan'); await sleep(2200); await p.locator('main details[aria-label="Schedule"] > summary').click(); await p.getByRole('radio', { name: /^Weekly schedule/ }).click(); await sleep(300);
    const chosen = () => p.locator('main select[aria-label$=" workout"]').evaluateAll(xs => xs.filter(x => x.value).map(x => `${x.getAttribute('aria-label').split(' ')[0]} ${x.options[x.selectedIndex].text}`));
    const one = await chosen(), warn = await flat(p.locator('main details[aria-label="Schedule"] [role=note]')); await shot(p, 'P01-schedule');
    await p.getByRole('combobox', { name: "Days a week you'll train" }).selectOption('3'); await sleep(200); const three = await chosen(), warn3 = await p.locator('main details[aria-label="Schedule"] [role=note]').count();
    note('SCI-08 P01 weekly days', { rotation: rot, one, warn, three, warn3, savedSchedule: (await dump()).plan_schedules.length, errors: errs });
    await ctx.close();

    ({ ctx, p, errs } = await open(b, 'sci')); const base = ['some', 'muscle', 55, 'all', [], '', null];
    await answer(p, [3, ...base]); await create(p);
    // One workout done, then a long gap: the rotation goes on to B, it doesn't restart or skip.
    await startWorkout(p); await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(1500); await logSets(p, 'Barbell Back Squat', 135, [8]); await finish(p);
    await p.goto(APP + '/'); await sleep(2000); const after1 = (await flat(p.locator('main section[aria-label="Next workout"]'))).match(/Full Body [ABC]/)?.[0];
    await answer(p, [4, ...base], { change: true }); await create(p); await answer(p, [2, ...base], { change: true }); const two = (await flat(p.locator('main'))).match(/How it rotates\..*?weeks\./)?.[0] ?? null; await create(p);
    const d = await dump(); note('SCI-08 3 to 4 to 2 days', { after1, plans: d.workout_plans.filter(x => x.user_id === 'u1').map(x => `${x.name}${x.is_active ? ' (current)' : ''}: ${d.workout_days.filter(w => w.plan_id === x.id).length}`), logsKept: d.exercise_logs.length, two, errors: errs });
    await ctx.close();
  });

  // SCI-11: a lasting swap says what it costs, checks the range on a unit change, and Undo puts everything back.
  await run('swaps', async () => {
    let { ctx, p, errs } = await open(b, 'sci-swaps'); const rows = async ids => (await dump()).plan_exercises.filter(e => ids.includes(e.id)).map(e => `${e.id} ${e.exercise_name} ${e.target_sets}x${e.rep_min}-${e.rep_max}`);
    const before = await rows(['r1', 'r4']); await p.goto(APP + '/'); const card = p.getByRole('region', { name: 'Suggestion' }); await card.waitFor({ timeout: 10000 }); const offer = await flat(card); await card.scrollIntoViewIfNeeded(); await shot(p, 'swap-suggestion', false);
    await card.getByRole('button', { name: 'Make it the default' }).click(); await sleep(900); const accepted = await rows(['r1', 'r4']); await p.getByRole('button', { name: 'Undo' }).click(); await sleep(1200); const undone = await rows(['r1', 'r4']);
    note('SCI-11 suggestion', { before, offer, accepted, undone, errors: errs });
    // Plan: replace the plank with a cable crunch.
    await p.goto(APP + '/plan'); await sleep(2200); await p.locator('#row-r3').click(); await p.getByRole('button', { name: 'Replace this exercise' }).click(); await sleep(700);
    await p.getByLabel(/^Search exercises to replace Plank/).fill('Cable Crunch'); await sleep(1200); await p.locator('[role=group][aria-label^="Exercise results"]').getByRole('button', { name: /^Cable Crunch/ }).first().click(); await sleep(300);
    const prev = p.getByRole('group', { name: 'What this swap changes' }), says = await flat(prev), fields = await prev.locator('input').evaluateAll(xs => xs.map(x => x.value)); await prev.scrollIntoViewIfNeeded(); await shot(p, 'plan-replace', false);
    await prev.locator('input').nth(1).fill('12'); await p.getByRole('button', { name: 'Replace', exact: true }).click(); await sleep(1200); const replaced = await rows(['r3']); await p.getByRole('button', { name: 'Undo' }).click(); await sleep(1200);
    note('SCI-11 Plan replace with new units', { says, fields, replaced, undone: await rows(['r3']), errors: errs }); await ctx.close();
    // Train: today only (the plan is untouched), then in the plan too, then Undo.
    ({ ctx, p, errs } = await open(b, 'sci-swaps')); await startWorkout(p); await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(1500);
    const swapTo = async (from, to, plan) => { const s = section(p, from); await s.getByRole('button', { name: 'Swap exercise' }).click(); await sleep(700); await s.getByLabel('Search exercises').fill(to); await sleep(1200); await s.locator('[role=group][aria-label^="Exercise results"]').getByRole('button', { name: new RegExp('^' + to) }).first().click(); await sleep(300);
      if (plan) await s.getByRole('checkbox', { name: 'Also change it in my plan' }).check(); await sleep(200); const t = await flat(s.getByRole('group', { name: 'What this swap changes' })); await shot(p, `train-swap-${plan ? 'plan' : 'today'}`, false); await s.getByRole('button', { name: 'Swap', exact: true }).click(); await sleep(1800); return t; };
    const today = await swapTo('Plank', 'Cable Crunch', false), todayCard = (await flat(section(p, 'Cable Crunch'))).slice(0, 220), planToday = await rows(['r3']); await p.reload(); await sleep(2500); const afterReload = (await flat(section(p, 'Cable Crunch'))).slice(0, 120);
    const lasting = await swapTo('Romanian Deadlift', 'Leg Curl|^Lying Leg Curl', true), planNow = await rows(['r1']); await section(p, 'Lying Leg Curl').getByRole('button', { name: 'Undo' }).click(); await sleep(1800);
    note('SCI-11 Train swaps', { today, todayCard, planToday, afterReload, lasting, planNow, undone: await rows(['r1']), back: await section(p, 'Romanian Deadlift').count(), errors: errs }); await ctx.close();
  });

  // SCI-06 and SCI-09: the choices on the finished plan.
  await run('choices', async () => {
    let { ctx, p, errs } = await open(b, 'sci'); await answer(p, audited.profiles[3][1]); const before = await flat(p.locator('main'));
    await p.getByRole('button', { name: /^Make room: trade/ }).click(); await sleep(300); const traded = await rendered(p), text = await flat(p.locator('main')); await p.getByRole('button', { name: 'Undo the arms trade' }).click(); await sleep(200); const back = await rendered(p);
    note('SCI-06 P04 trade', { offer: before.match(/Arms: no extra sets.*?in Full Body C/)?.[0] ?? null, traded: traded[2], says: text.match(/Arms: \d+ more sets?[^.]*\./)?.[0] ?? null, back: back[2][1].at(-1)[0], errors: errs }); await ctx.close();
    ({ ctx, p, errs } = await open(b, 'sci')); await answer(p, audited.profiles[23][1]); const recommended = await rendered(p);
    await p.getByLabel(/Is there one lift you care about most/).selectOption('Barbell Row'); await p.getByRole('checkbox', { name: /Start with assisted pull-ups/ }).check(); await sleep(300); const chosen = await rendered(p); await shot(p, 'P24-choices'); await create(p);
    const d = await dump(), pull = d.plan_exercises.find(e => /Pull/.test(e.exercise_name) && !/Pulldown|Face/.test(e.exercise_name));
    note('SCI-09 priority and pull-ups', { was: recommended[1][1].slice(0, 2), now: chosen[1][1].slice(0, 2), saved: [pull.exercise_name, d.exercises.find(x => x.id === pull.exercise_id)?.tracking_type], errors: errs }); await ctx.close();
  });
  // SCI-09, independent review: every priority offered can be kept, whatever is chosen after it.
  await run('priority', async () => {
    const lift = p => p.getByLabel(/Is there one lift you care about most/), opts = p => lift(p).locator('option').allTextContents(), firsts = d => d.map(([n, e]) => [n, e[0].slice(0, 4).join(' ')]);
    const savedRows = async () => { const d = await dump(), plan = d.workout_plans.find(x => x.is_active); return d.workout_days.filter(x => x.plan_id === plan.id).sort((m, n) => m.sort_order - n.sort_order).map(x => [x.day_name, ...d.plan_exercises.filter(e => e.workout_day_id === x.id).sort((m, n) => m.sort_order - n.sort_order).map(e => `${e.exercise_name} ${e.target_sets}x${e.rep_min}-${e.rep_max}`)]); };
    let { ctx, p, errs } = await open(b, 'sci'); await answer(p, [3, 'new', 'strength', 25, 'mixed', [], '', null]);
    const offered = await opts(p), kept = {}; for (const n of offered.slice(1)) { await lift(p).selectOption(n); await sleep(120); const d = (await rendered(p)).filter(x => x[1].some(e => e[0] === n)); kept[n] = d.length > 0 && d.every(x => x[1][0][0] === n && x[1][0][2] === 4 && x[1][0][3] === 6); }
    await lift(p).selectOption(''); await sleep(150); await shot(p, 'priority-1-held'); note('SCI-09 review 1', { offered, kept, why: (await flat(p.locator('main'))).match(/Dumbbell Romanian Deadlift isn't listed[^.]*\./)?.[0] ?? null, hinge: (await rendered(p))[1][1].at(-1).slice(0, 4), errors: errs }); await ctx.close();

    ({ ctx, p, errs } = await open(b, 'sci')); await answer(p, [4, 'some', 'strength', 40, 'all', [], '', null]); await lift(p).selectOption('Pull Up'); const box = p.getByRole('checkbox', { name: /Start with assisted pull-ups/ }); await box.check(); await sleep(250);
    const on = { value: await lift(p).inputValue(), first: firsts(await rendered(p))[2], says: await flat(p.locator('main [role=status]', { hasText: 'priority' })) }; await shot(p, 'priority-2-assisted');
    await box.uncheck(); await sleep(250); const off = { value: await lift(p).inputValue(), first: firsts(await rendered(p))[2] }; await box.check(); await sleep(200); await create(p); note('SCI-09 review 2', { on, off, saved: (await savedRows())[2], errors: errs }); await ctx.close();

    ({ ctx, p, errs } = await open(b, 'sci')); await answer(p, [1, 'new', 'strength', 40, 'machines', ['arms'], '', null]); await lift(p).selectOption('Seated Cable Row'); await sleep(250);
    const makeRoom = p.getByRole('button', { name: /^Keep Seated Cable Row as my priority/ }), giveUp = p.getByRole('button', { name: /^Trade Seated Cable Row and drop the priority/ }), ask = [await flat(p.getByRole('group', { name: 'Make room for arms' }).locator('p')), await flat(makeRoom), await flat(giveUp)]; await shot(p, 'priority-3-choice');
    await makeRoom.click(); await sleep(250); const stays = { value: await lift(p).inputValue(), c: (await rendered(p))[2][1].map(e => e[0]), says: await flat(p.locator('main p', { hasText: /^Traded / })) }; await shot(p, 'priority-3-kept');
    await p.getByRole('button', { name: 'Undo the arms trade' }).click(); await sleep(200); await giveUp.click(); await sleep(250); const gone = { value: await lift(p).inputValue(), c: (await rendered(p))[2][1].map(e => e[0]) };
    await p.getByRole('button', { name: 'Undo the arms trade' }).click(); await lift(p).selectOption('Seated Cable Row'); await sleep(200); await makeRoom.click(); await sleep(200); await create(p); note('SCI-09 review 3', { ask, stays, gone, saved: (await savedRows())[2], errors: errs }); await ctx.close();
  });
  await b.close();
  console.log(JSON.stringify(R, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
