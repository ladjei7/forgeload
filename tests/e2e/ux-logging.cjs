// UX-01, UX-02, UX-03, UX-17: logging a set you can trust. Needs pgmock.cjs (seed "ux": one lift in two blocks, after one
// finished workout, so both blocks have targets) and `next start`. Writes screenshots to /tmp/ux/<label>-*.png.
//   node tests/e2e/ux-logging.cjs [label] [scenario ...]     scenarios: confirm, finish, focus, a11y (default: all)
//   APP=http://localhost:3101 for another build. AXE=/path/to/axe.min.js for the accessibility checks.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const AXE = process.env.AXE || (() => { try { return require.resolve('axe-core/axe.min.js'); } catch { return '/tmp/axe/node_modules/axe-core/axe.min.js'; } })();
const hook = (path, q = {}) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const dump = async () => (await fetch(API + '/__dump')).json();
const [label = 'run', ...only] = process.argv.slice(2);
const want = s => !only.length || only.includes(s);
fs.mkdirSync('/tmp/ux', { recursive: true });

const R = { label, app: APP, steps: [] };
const note = (step, extra = {}) => { R.steps.push({ step, ...extra }); };
/** Sets saved in workouts other than the seeded past one. */
const newSets = async () => { const d = await dump(); const past = new Set(d.exercise_logs.filter(l => l.workout_session_id === 'sess-past').map(l => l.id)); return d.exercise_sets.filter(s => s.user_id === 'u1' && !past.has(s.exercise_log_id)); };

async function open(b) {
  const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto(APP + '/login'); await sleep(1200);
  await p.locator('input[type=email]').fill('t@example.com'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter'); await sleep(2500);
  await p.goto(APP + '/log'); await sleep(2500);
  await p.getByRole('button', { name: /^Start workout$/ }).click(); await sleep(2500);
  return { ctx, p, errs };
}
const statusText = p => p.evaluate(() => [...document.querySelectorAll('main [role=status], main [role=alert]')].map(e => e.textContent.trim()).filter(Boolean));
const exMsg = async p => (await p.locator('main').innerText()).match(/(All sets (?:logged|saved)[^\n]*|\d+ sets? not saved to your account[^\n]*)/)?.[0] ?? null;
const shot = (p, name) => p.screenshot({ path: `/tmp/ux/${label}-${name}.png` }).catch(() => {});

(async () => {
  const b = await chromium.launch();
  try {
    // ---------- UX-17: Done, then "Yes, I did that" at set delays; double taps ----------
    if (want('confirm')) {
      for (const ms of [0, 100, 300, 599, 600, 900]) {
        await hook('__reset', { seed: 'ux' });
        const { ctx, p, errs } = await open(b);
        const at = await p.evaluate(async ms => {
          const done = document.querySelector('#set-pe1-0 button[aria-label^="Log set"]');
          const t0 = performance.now(); done.click();
          let yes; while (!(yes = [...document.querySelectorAll('button')].find(x => x.textContent === 'Yes, I did that'))) await new Promise(r => requestAnimationFrame(r));
          const wait = ms - (performance.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
          const at = Math.round(performance.now() - t0); yes.click(); return at;
        }, ms);
        await sleep(1500);
        const row = await p.locator('#set-pe1-0 button[aria-pressed]').getAttribute('aria-pressed');
        const count = (await p.locator('main').innerText()).match(/(\d+) of (\d+) sets? logged/)?.[0] ?? null;
        const saved = (await newSets()).length;
        await p.reload(); await sleep(3000);
        const afterReload = await p.locator('#set-pe1-0 button[aria-pressed]').getAttribute('aria-pressed');
        if (ms === 300) await shot(p, 'confirm-300ms');
        note(`Confirm at ${ms} ms`, { yesTappedAt: at, rowLogged: row === 'true', count, savedSets: saved, afterReload: afterReload === 'true', errors: errs });
        await ctx.close();
      }
      // Two taps on Yes in a row; two taps on ✓ while the prompt is open; Change.
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs } = await open(b);
      const dbl = await p.evaluate(async () => {
        const done = document.querySelector('#set-pe1-0 button[aria-label^="Log set"]'); done.click();
        let yes; while (!(yes = [...document.querySelectorAll('button')].find(x => x.textContent === 'Yes, I did that'))) await new Promise(r => requestAnimationFrame(r));
        yes.click(); yes.click(); await new Promise(r => setTimeout(r, 40)); yes.click();
        return true;
      });
      await sleep(1500);
      note('Yes tapped three times', { ran: dbl, rowLogged: (await p.locator('#set-pe1-0 button[aria-pressed]').getAttribute('aria-pressed')) === 'true', savedSets: (await newSets()).length });
      await p.evaluate(async () => { const d = document.querySelector('#set-pe2-0 button[aria-label^="Log set"]'); d.click(); await new Promise(r => setTimeout(r, 120)); d.click(); });
      await sleep(1200);
      note('✓ tapped twice fast on an untouched suggestion', { promptOpen: await p.getByText('Yes, I did that').count() > 0, rowLogged: (await p.locator('#set-pe2-0 button[aria-pressed]').getAttribute('aria-pressed')) === 'true', savedSets: (await newSets()).length });
      const change = p.getByRole('group', { name: /^Confirm set/ }).getByRole('button', { name: 'Change', exact: true });
      if (await change.count()) await change.first().click();
      await sleep(800);
      note('Change closes the prompt and logs nothing', { promptOpen: await p.getByText('Yes, I did that').count() > 0, savedSets: (await newSets()).length, errors: errs });
      await ctx.close();
    }

    // ---------- UX-01: Finish while the last set is still being acknowledged ----------
    if (want('finish')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs } = await open(b);
      await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 3000, times: 1 });
      const row = p.locator('#set-pe1-0');
      await row.locator('input').nth(0).fill('90'); await row.locator('input').nth(1).fill('5');
      await row.getByRole('button', { name: 'Log set 1' }).click(); await sleep(150);
      await p.getByRole('button', { name: 'Finish', exact: true }).click(); await sleep(700);
      const during = { status: await statusText(p), summary: /Workout done/.test(await p.locator('main').innerText()) };
      await shot(p, 'finish-during');
      await sleep(4500);
      const after = { status: await statusText(p), summary: /Workout done/.test(await p.locator('main').innerText()) };
      await shot(p, 'finish-after');
      const d = await dump();
      note('Finish tapped while the set is being acknowledged', { during, after, finished: d.workout_sessions.some(s => s.id !== 'sess-past' && s.completed_at), savedSets: (await newSets()).length, errors: errs });
      await ctx.close();

      // Slower than Finish waits: the warning shows, then clears by itself when the set lands (no second tap).
      await hook('__reset', { seed: 'ux' });
      { const { ctx, p, errs } = await open(b);
        await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 12000, times: 1 });
        const row = p.locator('#set-pe1-0');
        await row.locator('input').nth(0).fill('90'); await row.locator('input').nth(1).fill('5');
        await row.getByRole('button', { name: 'Log set 1' }).click(); await sleep(150);
        await p.getByRole('button', { name: /^(Finish|Saving…)$/ }).click(); await sleep(9500);
        const blocked = await statusText(p); await shot(p, 'finish-slow-blocked');
        await sleep(5000);
        const cleared = await statusText(p); await shot(p, 'finish-slow-cleared');
        note('Acknowledgement slower than Finish waits', { blocked, clearedWithoutTap: cleared, finished: (await dump()).workout_sessions.some(s => s.id !== 'sess-past' && s.completed_at), savedSets: (await newSets()).length, errors: errs });
        await ctx.close(); }

      // The server rejects the set: Finish keeps a Retry, and nothing is finished.
      await hook('__reset', { seed: 'ux' });
      { const { ctx, p, errs } = await open(b);
        await hook('__failnext', { table: 'exercise_sets', method: 'POST', times: 1, status: 400 });
        const row = p.locator('#set-pe1-0');
        await row.locator('input').nth(0).fill('90'); await row.locator('input').nth(1).fill('5');
        await row.getByRole('button', { name: 'Log set 1' }).click(); await sleep(1500);
        await p.getByRole('button', { name: /^(Finish|Saving…)$/ }).click(); await sleep(1500);
        const msg = await statusText(p); await shot(p, 'finish-failed');
        const retryButtons = await p.getByRole('button', { name: 'Retry' }).count();
        if (retryButtons) await p.getByRole('button', { name: 'Retry' }).first().click();
        await sleep(2000);
        note('Server rejects the set, then Retry', { msg, retryButtons, afterRetry: await statusText(p), savedSets: (await newSets()).length, finished: (await dump()).workout_sessions.some(s => s.id !== 'sess-past' && s.completed_at), errors: errs });
        await ctx.close(); }
    }

    // ---------- UX-01 (Focus) + UX-02: offline log in Focus, statuses, edit the saved set, refresh, reconnect ----------
    if (want('focus')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs } = await open(b);
      await p.locator('main button', { hasText: /^Focus mode/ }).click(); await sleep(600);
      await ctx.setOffline(true); await sleep(300);
      const fe = p.locator('#focus-entry');
      await fe.locator('input').nth(0).fill('90'); await fe.locator('input').nth(1).fill('4'); await fe.locator('input').nth(2).fill('2');
      await fe.getByRole('button', { name: 'Drop set' }).click();
      await fe.getByRole('button', { name: /Complete set/ }).click(); await sleep(1200);
      if (await p.getByRole('button', { name: '← Previous' }).isEnabled().catch(() => false)) { await p.getByRole('button', { name: '← Previous' }).click(); await sleep(500); }
      const card = p.locator('main');
      const offlineView = { status: await statusText(p), exerciseMessage: await exMsg(p), saysAllSavedForExercise: (await card.innerText()).includes('All sets saved for this exercise'), chip: (await p.locator('[aria-label="Saved sets"]').first().innerText().catch(() => null)) };
      await shot(p, 'focus-offline');
      note('Focus, offline: one set logged', offlineView);

      // UX-02: is there a way to edit the saved set from Focus?
      const chipButtons = await p.locator('[aria-label="Saved sets"] button').count();
      const timer = async () => (await p.locator('[role=timer]').innerText().catch(() => '')).match(/\d+:\d\d/)?.[0] ?? null;
      const secs = t => t ? +t.split(':')[0] * 60 + +t.split(':')[1] : null;
      note('Focus: saved set has an edit control', { editButtons: chipButtons });
      if (chipButtons) {
        // Cancel keeps the original
        await p.locator('[aria-label="Saved sets"] button').first().click(); await sleep(400);
        const ed = p.locator('[aria-label^="Edit set"]');
        await ed.locator('input').nth(1).fill('9');
        await ed.getByRole('button', { name: 'Cancel' }).click(); await sleep(400);
        note('Edit, then Cancel', { chip: await p.locator('[aria-label="Saved sets"]').first().innerText(), queuedReps: await p.evaluate(() => { const k = Object.keys(localStorage).find(x => /outbox/.test(x)); const ops = k ? JSON.parse(localStorage.getItem(k)).ops ?? JSON.parse(localStorage.getItem(k)) : []; return (Array.isArray(ops) ? ops : []).filter(o => o.kind === 'set').map(o => o.payload.reps); }) });
        // Save the correction, offline, with a double tap on Save
        const before = await timer();
        await p.locator('[aria-label="Saved sets"] button').first().click(); await sleep(400);
        await ed.locator('input').nth(1).fill('3');
        await shot(p, 'focus-editing');
        await p.evaluate(() => { const s = [...document.querySelectorAll('[aria-label^="Edit set"] button')].find(x => x.textContent.trim() === 'Save'); s.click(); s.click(); });
        await sleep(2200);
        const afterT = await timer();
        note('Edit to 90 × 3 offline, Save tapped twice', { chip: await p.locator('[aria-label="Saved sets"]').first().innerText(), timerBefore: before, timerAfter: afterT, timerKeptRunning: !!before && !!afterT && secs(afterT) < secs(before) && secs(before) - secs(afterT) < 10 });
        await shot(p, 'focus-edited');
      }

      // Refresh while the account is unreachable (page loads, writes refused), then reconnect.
      await hook('__fail', { on: '1' }); await ctx.setOffline(false); await sleep(2500);
      await p.reload(); await sleep(3500);
      if (!(await p.locator('[aria-label="Saved sets"]').count()) && await p.getByRole('button', { name: '← Previous' }).isEnabled().catch(() => false)) { await p.getByRole('button', { name: '← Previous' }).click(); await sleep(500); }
      note('After refresh, account unreachable', { status: await statusText(p), exerciseMessage: await exMsg(p), chip: await p.locator('[aria-label="Saved sets"]').first().innerText().catch(() => null), saysAllSavedForExercise: (await p.locator('main').innerText()).includes('All sets saved for this exercise'), serverSets: (await newSets()).length });
      await shot(p, 'focus-refreshed');
      await ctx.setOffline(true); await hook('__fail', { on: '0' }); await sleep(300); await ctx.setOffline(false); await sleep(4000);
      const sets = await newSets();
      note('Reconnected', { status: await statusText(p), exerciseMessage: await exMsg(p), chip: await p.locator('[aria-label="Saved sets"]').first().innerText().catch(() => null), serverSets: sets.map(s => ({ set: s.set_number, weight: s.weight, reps: s.reps, rir: s.rir, type: s.set_type })) });
      await shot(p, 'focus-synced');
      // Finish and open History: the set appears exactly once.
      await p.getByRole('button', { name: 'Finish', exact: true }).click(); await sleep(3500);
      await p.goto(APP + '/history'); await sleep(3000);
      const hist = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
      // The seeded past workout also has one 90 lb × 4.
      note('History after finishing', { mentions90x3: (hist.match(/90 lb × 3(?!\d)/g) ?? []).length, mentions90x4: (hist.match(/90 lb × 4(?!\d)/g) ?? []).length, serverSets: (await newSets()).length, errors: errs });
      await shot(p, 'history');
      await ctx.close();
    }

    // ---------- UX-03: progress, Focus and Deload separately accessible ----------
    if (want('a11y')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs } = await open(b);
      const axe = async () => { if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ path: AXE }); return p.evaluate(async () => { const r = await window.axe.run(document.querySelector('main'), { runOnly: ['nested-interactive', 'aria-allowed-role', 'aria-required-children', 'aria-prohibited-attr', 'button-name', 'aria-toggle-field-name', 'aria-progressbar-name'] }); return r.violations.map(v => ({ id: v.id, nodes: v.nodes.length })); }); };
      const state = async () => p.evaluate(() => {
        const pb = document.querySelector('[role=progressbar]');
        const named = n => [...document.querySelectorAll('main button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim().startsWith(n));
        const info = b => b && ({ role: b.getAttribute('role') || 'button', name: b.getAttribute('aria-label') || b.textContent.trim(), checked: b.getAttribute('aria-checked'), pressed: b.getAttribute('aria-pressed'), insideProgressbar: !!b.closest('[role=progressbar]') });
        return { progressbar: pb && { now: pb.getAttribute('aria-valuenow'), max: pb.getAttribute('aria-valuemax'), text: pb.getAttribute('aria-valuetext'), name: pb.getAttribute('aria-label') || pb.getAttribute('aria-labelledby'), interactiveInside: pb.querySelectorAll('button, input, a, [role=switch]').length }, focus: info(named('Focus')), deload: info(named('Deload')) };
      });
      const results = [];
      for (const [focusOn, deloadOn] of [[false, false], [false, true], [true, false], [true, true]]) {
        const s = await state();
        if (!!(s.focus?.checked === 'true' || s.focus?.pressed === 'true') !== focusOn) { await p.locator('main button', { hasText: /^Focus mode/ }).click(); await sleep(400); }
        const s2 = await state();
        if (!!(s2.deload?.checked === 'true') !== deloadOn) { await p.locator('main button', { hasText: /^Deload/ }).first().click(); await sleep(400); }
        results.push({ focusOn, deloadOn, violations: await axe(), state: await state() });
      }
      note('axe: Standard/Focus × Deload off/on', { results });
      // Keyboard: focus each switch and press Space / Enter.
      const kb = {};
      for (const [name, key] of [['Focus', ' '], ['Deload', 'Enter']]) {
        const loc = p.locator('main button', { hasText: new RegExp(`^${name}`) }).first();
        const before = await loc.evaluate(b => b.getAttribute('aria-checked') ?? b.getAttribute('aria-pressed'));
        await loc.focus(); await p.keyboard.press(key === ' ' ? 'Space' : 'Enter'); await sleep(400);
        const after = await p.locator('main button', { hasText: new RegExp(`^${name}`) }).first().evaluate(b => b.getAttribute('aria-checked') ?? b.getAttribute('aria-pressed'));
        kb[name] = { key: key === ' ' ? 'Space' : 'Enter', before, after, toggled: before !== after };
      }
      note('Keyboard toggles', kb);
      note('Accessibility tree (header)', { tree: await p.locator('main').ariaSnapshot().then(t => t.split('\n').slice(0, 14).join('\n')).catch(e => e.message), errors: errs });
      await shot(p, 'a11y');
      await ctx.close();
    }
  } catch (e) { R.error = e.message.split('\n')[0]; }
  console.log(JSON.stringify(R, null, 1));
  await b.close();
})();
