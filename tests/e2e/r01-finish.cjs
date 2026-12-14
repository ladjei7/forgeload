// R-01: Finish must report the workout it actually saved, including sets logged or corrected while it waits.
// Needs pgmock.cjs (seed "ux": one lift in two blocks, 1 + 2 prescribed sets) and `next start`.
//   node tests/e2e/r01-finish.cjs [label] [scenario ...]   scenarios: during, correct, cancel, retry, plain
const { chromium, devices } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const API = 'http://localhost:54321', APP = process.env.APP || 'http://localhost:3100';
const hook = (path, q = {}) => fetch(`${API}/${path}?${new URLSearchParams(q)}`, { method: 'POST' });
const dump = async () => (await fetch(API + '/__dump')).json();
const [label = 'run', ...only] = process.argv.slice(2);
const want = s => !only.length || only.includes(s);
fs.mkdirSync('/tmp/r01', { recursive: true });
const R = { label, app: APP, steps: [] };
const note = (step, extra = {}) => R.steps.push({ step, ...extra });

/** This workout's saved sets (not the seeded earlier one), and whether it is finished. */
async function saved() {
  const d = await dump();
  const sess = d.workout_sessions.find(s => s.id !== 'sess-past' && s.user_id === 'u1');
  const logs = d.exercise_logs.filter(l => sess && l.workout_session_id === sess.id);
  const sets = d.exercise_sets.filter(s => logs.some(l => l.id === s.exercise_log_id))
    .map(s => ({ block: logs.find(l => l.id === s.exercise_log_id).plan_exercise_id, set: s.set_number, weight: s.weight, reps: s.reps }))
    .sort((a, b) => a.block.localeCompare(b.block) || a.set - b.set);
  return { finished: !!sess?.completed_at, sets, volume: sets.reduce((v, s) => v + s.weight * s.reps, 0) };
}
/** The workout row itself: 'none' once discarded. */
async function stored() {
  const d = await dump();
  const sess = d.workout_sessions.find(s => s.id !== 'sess-past' && s.user_id === 'u1');
  if (!sess) return { workout: 'none', sets: 0 };
  const logs = d.exercise_logs.filter(l => l.workout_session_id === sess.id);
  return { workout: sess.completed_at ? 'finished' : 'open', sets: d.exercise_sets.filter(x => logs.some(l => l.id === x.exercise_log_id)).length };
}
/** History after a reload: how many workouts are listed for today (the seeded one is Dec 8). */
async function historyToday(p) {
  if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
  await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
  const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
  return { workouts: (t.match(/QA – two prescriptions/g) ?? []).length, mentions90x5: (t.match(/90 lb × 5(?!\d)/g) ?? []).length };
}
const discardBtn = p => p.getByRole('button', { name: /^(Discard workout|Discarding…)$/ });
async function open(b, { resume = false } = {}) {
  const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const dialogs = []; let answer = true;
  p.on('dialog', d => { dialogs.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  await p.goto(APP + '/login'); await sleep(1200);
  await p.locator('input[type=email]').fill('t@example.com'); await p.locator('input[type=password]').fill('pw'); await p.locator('input[type=password]').press('Enter'); await sleep(2500);
  await p.goto(APP + '/log'); await sleep(2500);
  if (!resume) { await p.getByRole('button', { name: /^Start workout$/ }).click(); await sleep(2500); } else await sleep(1000);
  return { ctx, p, errs, dialogs, setAnswer: v => { answer = v; } };
}
async function logRow(p, block, i, w, r) {
  const row = p.locator(`#set-${block}-${i}`);
  await row.locator('input').nth(0).fill(String(w)); await row.locator('input').nth(1).fill(String(r));
  await row.getByRole('button', { name: `Log set ${i + 1}` }).click();
}
const finishBtn = p => p.getByRole('button', { name: /^(Finish|Saving…|Finishing…)$/ });
async function summary(p) {
  const t = await p.locator('main').innerText().catch(() => '');
  if (!/Workout done/.test(t)) return null;
  // UX-14: a workout with no weighted sets says "No total lifted" instead of "0 lb"; it still means 0 lb lifted.
  return { exercises: +(t.match(/EXERCISES\s*\n\s*(\d+)/i)?.[1] ?? NaN), sets: +(t.match(/SETS\s*\n\s*(\d+)/i)?.[1] ?? NaN), totalLifted: t.match(/Total lifted: ([\d,]+) lb/)?.[1] ?? (/No total lifted: this workout has only assisted, bodyweight or timed sets/.test(t) ? '0' : null), totalUnavailable: /Total lifted unavailable/.test(t), mentions320: /\b320\b/.test(t), recordLines: [...t.matchAll(/^(.+?: .+?) \(best was (.+?)\)$/gm)].map(m => `${m[1]} | best was ${m[2]}`), records: (t.match(/New best|Personal best|record/gi) ?? []).length };
}
/** After Done, History (reloaded) for this workout: the sets it lists. The seeded earlier workout is Dec 8. */
async function history(p) {
  if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
  await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
  const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
  const count = s => (t.match(new RegExp(s.replace(/[×]/g, '×') + '(?!\\d)', 'g')) ?? []).length;
  return { '90 lb × 5': count('90 lb × 5'), '90 lb × 3': count('90 lb × 3'), '60 lb × 10': count('60 lb × 10'), '60 lb × 9': count('60 lb × 9') };
}
const shot = (p, n) => p.screenshot({ path: `/tmp/r01/${label}-${n}.png` }).catch(() => {});

(async () => {
  const b = await chromium.launch();
  try {
    // 1. The reported sequence: 90 × 5 (save held ~5 s), Finish, then 60 × 10 in block 2 while it says Saving….
    if (want('during')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs, dialogs } = await open(b);
      await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 5000, times: 1 });
      await logRow(p, 'pe1', 0, 90, 5); await sleep(150);
      await finishBtn(p).click(); await sleep(400);
      const label1 = await finishBtn(p).innerText().catch(() => null);
      const enabledDuring = await p.locator('#set-pe2-0 input').first().isEditable().catch(() => false);
      if (enabledDuring) await logRow(p, 'pe2', 0, 60, 10);
      await shot(p, 'during-saving');
      await sleep(8000);
      const sum = await summary(p); await shot(p, 'during-summary');
      const db = await saved();
      note('Set logged while Finish waits', { finishLabel: label1, acceptedDuringWait: enabledDuring, prompts: dialogs, summary: sum, db, history: await history(p), errors: errs });
      await ctx.close();
    }
    // 2. A saved set corrected (Focus) while Finish waits for another set.
    if (want('correct')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs, dialogs } = await open(b);
      await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
      await logRow(p, 'pe2', 0, 60, 10); await sleep(1500);
      await p.locator('main button', { hasText: /^Focus mode/ }).click(); await sleep(600);
      await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 5000, times: 1 });
      const fe = p.locator('#focus-entry');
      await fe.locator('input').nth(0).fill('60'); await fe.locator('input').nth(1).fill('9');
      await fe.getByRole('button', { name: /Complete set/ }).click(); await sleep(150);
      await finishBtn(p).click(); await sleep(400);
      // Back to block 1 and correct 90 × 5 to 90 × 3.
      for (let i = 0; i < 3 && !(await p.locator('[aria-label="Saved sets"] button', { hasText: '90×5' }).count()); i++) { await p.getByRole('button', { name: '← Previous' }).click().catch(() => {}); await sleep(400); }
      let corrected = false;
      if (await p.locator('[aria-label="Saved sets"] button', { hasText: '90×5' }).count()) {
        await p.locator('[aria-label="Saved sets"] button', { hasText: '90×5' }).click(); await sleep(300);
        const ed = p.locator('[aria-label^="Edit set"]');
        if (await ed.count()) { await ed.locator('input').nth(1).fill('3'); await ed.getByRole('button', { name: 'Save' }).click(); corrected = true; }
      }
      await shot(p, 'correct-during');
      await sleep(8000);
      const sum = await summary(p); await shot(p, 'correct-summary');
      note('Saved set corrected while Finish waits', { corrected, prompts: dialogs, summary: sum, db: await saved(), history: await history(p), errors: errs });
      await ctx.close();
    }
    // 3. Cancel at the prompt: back to an editable workout with everything kept; Finish again works.
    if (want('cancel')) {
      await hook('__reset', { seed: 'ux' });
      const o = await open(b); const { ctx, p, errs, dialogs } = o;
      await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 4000, times: 1 });
      await logRow(p, 'pe1', 0, 90, 5); await sleep(150);
      o.setAnswer(false);
      await finishBtn(p).click(); await sleep(400);
      if (await p.locator('#set-pe2-0 input').first().isEditable().catch(() => false)) await logRow(p, 'pe2', 0, 60, 10);
      await sleep(7000);
      const afterCancel = { prompts: [...dialogs], summary: await summary(p), finishLabel: await finishBtn(p).innerText().catch(() => null), editable: await p.locator('#set-pe2-1 input').first().isEditable().catch(() => false), db: await saved() };
      await shot(p, 'cancel-back');
      o.setAnswer(true);
      await logRow(p, 'pe2', 1, 60, 9); await sleep(1500);
      await finishBtn(p).click(); await sleep(3000);
      note('Cancel at the prompt, then log the last set and Finish', { afterCancel, promptsAfter: dialogs.slice(afterCancel.prompts.length), summary: await summary(p), db: await saved(), errors: errs });
      await ctx.close();
    }
    // 4. A rejected save: Finish is held, Retry saves it, Finish then works.
    if (want('retry')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs, dialogs } = await open(b);
      await hook('__failnext', { table: 'exercise_sets', method: 'POST', times: 1, status: 400 });
      await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
      await finishBtn(p).click(); await sleep(1500);
      const held = { warning: (await p.locator('main [role=alert]').allInnerTexts()).join(' | '), finished: (await saved()).finished };
      await p.getByRole('button', { name: 'Retry' }).first().click(); await sleep(2000);
      await finishBtn(p).click(); await sleep(3000);
      note('Rejected save, Retry, Finish', { held, prompts: dialogs, summary: await summary(p), db: await saved(), errors: errs });
      await ctx.close();
    }
    // 6. After confirming, logging pauses visibly until the workout is closed; if closing fails, editing comes back.
    if (want('pause')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs, dialogs } = await open(b);
      await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
      await hook('__delay', { table: 'workout_sessions', method: 'PATCH', ms: 3000, times: 1 });
      await finishBtn(p).click(); await sleep(700);
      const during = { finishLabel: await finishBtn(p).innerText().catch(() => null), notice: await p.getByText('Logging is paused').count() > 0,
        couldTapLog: await p.locator('#set-pe2-0').getByRole('button', { name: 'Log set 1' }).click({ timeout: 800 }).then(() => true, () => false),
        inert: await p.locator('#set-pe2-0').evaluate(e => !!e.closest('[inert]')).catch(() => null) };
      await shot(p, 'pause-closing');
      await sleep(4000);
      note('Logging paused while the workout closes', { during, prompts: dialogs, summary: await summary(p), db: await saved(), errors: errs });
      await ctx.close();

      await hook('__reset', { seed: 'ux' });
      const o2 = await open(b);
      await logRow(o2.p, 'pe1', 0, 90, 5); await sleep(1500);
      await hook('__failnext', { table: 'workout_sessions', method: 'PATCH', times: 1, status: 500 });
      await finishBtn(o2.p).click(); await sleep(2500);
      const failed = { error: (await o2.p.locator('main').innerText()).includes('Could not finish the workout'), finishLabel: await finishBtn(o2.p).innerText().catch(() => null), rowEditable: await o2.p.locator('#set-pe2-0 input').first().isEditable().catch(() => false), finished: (await saved()).finished };
      await logRow(o2.p, 'pe2', 0, 60, 10); await sleep(1500);
      await finishBtn(o2.p).click(); await sleep(3000);
      note('Closing fails, then editing and Finish again', { failed, prompts: o2.dialogs, summary: await summary(o2.p), db: await saved(), errors: o2.errs });
      await o2.ctx.close();
    }
    // 7. Undo the only set while Finish waits: the workout is empty, so it offers Discard instead of finishing.
    if (want('undo')) {
      for (const answer of [false, true]) {
        await hook('__reset', { seed: 'ux' });
        const o = await open(b); const { ctx, p, errs, dialogs } = o;
        await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 5000, times: 1 });
        await logRow(p, 'pe1', 0, 90, 5); await sleep(150);
        o.setAnswer(answer);
        await finishBtn(p).click(); await sleep(800);
        await p.locator('#set-pe1-0 button[aria-pressed]').click(); // the ✓ again: undo
        await shot(p, `undo-saving-${answer ? 'discard' : 'cancel'}`);
        await sleep(8000);
        const after = { prompts: [...dialogs], summary: await summary(p), stored: await stored(), editable: await p.locator('#set-pe1-0 input').first().isEditable().catch(() => false), startScreen: await p.getByRole('button', { name: /^Start workout$/ }).count() > 0 };
        await shot(p, `undo-after-${answer ? 'discard' : 'cancel'}`);
        let thenFinish = null;
        if (!answer) { // Cancel: back to the workout; log a set and finish normally.
          o.setAnswer(true);
          await logRow(p, 'pe2', 0, 60, 10); await sleep(1500);
          await finishBtn(p).click(); await sleep(3000);
          thenFinish = { prompts: dialogs.slice(after.prompts.length), summary: await summary(p), stored: await stored() };
        }
        note(`Undo during Saving…, then ${answer ? 'Discard' : 'Cancel'}`, { after, thenFinish, history: await historyToday(p), errors: errs });
        await ctx.close();
      }
    }
    // 8. Finish and Discard exclude each other; a failed close brings Discard back.
    if (want('discard')) {
      await hook('__reset', { seed: 'ux' });
      { const { ctx, p, errs, dialogs } = await open(b);
        await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
        await hook('__delay', { table: 'workout_sessions', method: 'PATCH', ms: 4000, times: 1 });
        await finishBtn(p).click(); await sleep(700);
        const during = { finishLabel: await finishBtn(p).innerText().catch(() => null), discardEnabled: await discardBtn(p).isEnabled().catch(() => null) };
        const tapped = await discardBtn(p).click({ timeout: 800 }).then(() => true, () => false);
        await shot(p, 'discard-during-finishing');
        await sleep(5000);
        note('Discard tapped during Finishing…', { during, discardTapped: tapped, prompts: dialogs, summary: await summary(p), stored: await stored(), history: await historyToday(p), errors: errs });
        await ctx.close(); }

      await hook('__reset', { seed: 'ux' });
      { const { ctx, p, errs, dialogs } = await open(b);
        await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
        await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 4000, times: 1 });
        await logRow(p, 'pe2', 0, 60, 10); await sleep(150);
        await finishBtn(p).click(); await sleep(500);
        const savingDiscardEnabled = await discardBtn(p).isEnabled().catch(() => null);
        await sleep(6000);
        note('Discard while Saving…', { finishLabelSeen: 'Saving…', discardEnabled: savingDiscardEnabled, summary: await summary(p), stored: await stored(), errors: errs });
        await ctx.close(); }

      await hook('__reset', { seed: 'ux' });
      { const { ctx, p, errs, dialogs } = await open(b);
        await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
        await hook('__delay', { table: 'workout_sessions', method: 'DELETE', ms: 3000, times: 1 });
        await discardBtn(p).click(); await sleep(600);
        const during = { discardLabel: await discardBtn(p).innerText().catch(() => null), finishEnabled: await finishBtn(p).isEnabled().catch(() => null) };
        await finishBtn(p).click({ timeout: 800 }).catch(() => {});
        await sleep(4000);
        note('Finish tapped while discarding', { during, prompts: dialogs, summary: await summary(p), stored: await stored(), startScreen: await p.getByRole('button', { name: /^Start workout$/ }).count() > 0, history: await historyToday(p), errors: errs });
        await ctx.close(); }

      await hook('__reset', { seed: 'ux' });
      { const { ctx, p, errs, dialogs } = await open(b);
        await logRow(p, 'pe1', 0, 90, 5); await sleep(1500);
        await hook('__failnext', { table: 'workout_sessions', method: 'PATCH', times: 1, status: 500 });
        await finishBtn(p).click(); await sleep(2500);
        const failed = { error: (await p.locator('main').innerText()).includes('Could not finish the workout'), discardEnabled: await discardBtn(p).isEnabled().catch(() => null), editable: await p.locator('#set-pe2-0 input').first().isEditable().catch(() => false), stored: await stored() };
        await discardBtn(p).click(); await sleep(3000);
        note('Closing fails, then Discard', { failed, prompts: dialogs, summary: await summary(p), stored: await stored(), startScreen: await p.getByRole('button', { name: /^Start workout$/ }).count() > 0, history: await historyToday(p), errors: errs });
        await ctx.close(); }
    }
    // 9. Legacy-only workout: sets under "Also saved in this workout" count in Total lifted, once.
    if (want('legacy')) {
      for (const variant of ['plain', 'undo']) {
        await hook('__reset', { seed: 'uxlegacy' });
        const o = await open(b, { resume: true }); const { ctx, p, errs, dialogs } = o;
        const shown = { alsoSaved: (await p.locator('main').innerText()).includes('Also saved in this workout'), legacyRows: ((await p.locator('main').innerText()).match(/(80|60) lb × (5|10|9)/g) ?? []).length };
        if (variant === 'undo') {
          // One newer set, its save held ~5 s; Finish; undo it while "Saving…".
          await hook('__delay', { table: 'exercise_sets', method: 'POST', ms: 5000, times: 1 });
          await logRow(p, 'pe1', 0, 90, 5); await sleep(150);
          await finishBtn(p).click(); await sleep(800);
          await p.locator('#set-pe1-0 button[aria-pressed]').click();
          await sleep(8000);
        } else {
          await finishBtn(p).click(); await sleep(3500);
        }
        const sum = await summary(p); await shot(p, `legacy-${variant}-summary`);
        const st = await stored();
        if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
        await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
        const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
        const hist = { '80 lb × 5': (t.match(/80 lb × 5(?!\d)/g) ?? []).length, '60 lb × 10': (t.match(/60 lb × 10(?!\d)/g) ?? []).length, '60 lb × 9': (t.match(/60 lb × 9(?!\d)/g) ?? []).length, '90 lb × 5': (t.match(/90 lb × 5(?!\d)/g) ?? []).length, volume1540: /1,540/.test(t) };
        await shot(p, `legacy-${variant}-history`);
        note(`Legacy-only workout, ${variant === 'plain' ? 'ordinary Finish' : 'undo the only newer set during Saving…'}`, { shown, prompts: dialogs, summary: sum, stored: st, history: hist, errors: errs });
        await ctx.close();
      }
    }
    // 10. Sets for exercises no longer in the plan: each counts by its own tracking (assistance is not weight lifted).
    if (want('removed')) {
      for (const seedName of ['uxremoved', 'uxremovedmix']) {
        await hook('__reset', { seed: seedName });
        const { ctx, p, errs, dialogs } = await open(b, { resume: true });
        const shownText = await p.locator('main').innerText();
        await finishBtn(p).click(); await sleep(3500);
        const sum = await summary(p); await shot(p, `${seedName}-summary`);
        const st = await stored();
        if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
        await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
        const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
        await shot(p, `${seedName}-history`);
        note(`Removed from plan: ${seedName === 'uxremoved' ? 'assisted pull-up' : 'assisted pull-up and weighted cable row'}`, { alsoSaved: shownText.includes('Also saved in this workout'), prompts: dialogs, summary: sum, stored: st,
          history: { assist: /40 lb assist(?:ance)? × 8/.test(t), row: (t.match(/60 lb × 10(?!\d)/g) ?? []).length, pullUpListed: /Assisted Pull-up/.test(t) }, errors: errs });
        await ctx.close();
      }
    }
    // 11. (#6) Older (legacy) and newer sets for the same lift: one exercise, every set counted once.
    if (want('mixed')) {
      await hook('__reset', { seed: 'uxlegacy' });
      const { ctx, p, errs, dialogs } = await open(b, { resume: true });
      await logRow(p, 'pe1', 0, 90, 5); await sleep(1800);
      await finishBtn(p).click(); await sleep(3500);
      const sum = await summary(p); await shot(p, 'mixed-summary');
      const st = await stored();
      if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
      await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
      const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
      note('Older and newer sets for the same lift', { prompts: dialogs, summary: sum, stored: st, history: { '90 lb × 5': (t.match(/90 lb × 5(?!\d)/g) ?? []).length, '80 lb × 5': (t.match(/80 lb × 5(?!\d)/g) ?? []).length }, errors: errs });
      await shot(p, 'mixed-history');
      await ctx.close();
    }
    // 12. (#7) Undo the only set in a block: History after reload has no empty entry and no trend arrow for it.
    if (want('emptyblock')) {
      await hook('__reset', { seed: 'uxlegacy' });
      const { ctx, p, errs, dialogs } = await open(b, { resume: true });
      await logRow(p, 'pe1', 0, 90, 5); await sleep(1800);
      await p.locator('#set-pe1-0 button[aria-pressed]').click(); await sleep(1800); // undo, after it was saved
      await finishBtn(p).click(); await sleep(3500);
      const sum = await summary(p);
      const d = await dump();
      const sess = d.workout_sessions.find(x => x.id === 'sess-open');
      const emptyLogsStored = d.exercise_logs.filter(l => l.workout_session_id === sess?.id && !d.exercise_sets.some(x => x.exercise_log_id === l.id)).length;
      if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
      await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
      const card = await p.evaluate(() => { const c = document.querySelector('main section'); return c ? { text: c.textContent.replace(/\s+/g, ' '), entries: c.querySelectorAll("h3").length, arrows: [...c.querySelectorAll('[aria-hidden="true"]')].map(e => e.textContent).filter(x => /[↑↓→]/.test(x)) } : null; });
      await shot(p, 'emptyblock-history');
      note('Undo the only set in a block', { prompts: dialogs, summary: sum, emptyLogsStored, historyCard: card && { entries: card.entries, noSetsLogged: card.text.includes('No sets logged'), arrows: card.arrows, sets: card.text.match(/· (\d+) sets?/)?.[1] ?? null }, errors: errs });
      await ctx.close();
    }
    // 13. (#8) The exercise-type lookup fails: the workout still finishes, every set is kept, and the summary says
    // "Total lifted unavailable" instead of guessing (40 lb assistance x 8 must never read as 320 lb lifted).
    if (want('typefail')) {
      for (const [seedName, recover] of [['uxremoved', false], ['uxremovedmix', false], ['uxremoved', true], ['uxremovedmix', true]]) {
        await hook('__reset', { seed: seedName });
        await hook('__failnext', { table: 'exercises', method: 'GET', times: 50, status: 500 });
        const { ctx, p, errs, dialogs } = await open(b, { resume: true });
        if (recover) await hook('__unfail'); // the read works again by the time Finish retries it
        await finishBtn(p).click(); await sleep(5000);
        const sum = await summary(p); await shot(p, `typefail-${seedName}-${recover ? 'recovered' : 'failed'}`);
        const st = await stored();
        await hook('__unfail');
        if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
        await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
        const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
        note(`Type lookup ${recover ? 'fails at load, works at Finish' : 'fails'}: ${seedName === 'uxremoved' ? 'assisted pull-up' : 'assisted pull-up and weighted cable row'}`, { prompts: dialogs, summary: sum, stored: st,
          history: { assist: /40 lb assist(?:ance)? × 8/.test(t), row: (t.match(/60 lb × 10(?!\d)/g) ?? []).length }, errors: errs });
        await ctx.close();
      }
    }
    // 14. (#8) A record after the type lookup recovers at Finish is judged against the best measured the exercise's own
    // way. Earlier: 20 and 60 lb assistance x 8 (best = 20). Today 40 x 8: no record. Today 10 x 8: a real record.
    if (want('typepr')) {
      for (const [today, failAtLoad] of [[40, true], [10, true], [40, false], [10, false]]) {
        await hook('__reset', { seed: 'uxpullup' });
        if (failAtLoad) await hook('__failnext', { table: 'exercises', method: 'GET', times: 50, status: 500 });
        const { ctx, p, errs, dialogs } = await open(b);
        if (failAtLoad) await hook('__unfail'); // the lookup works again by the time Finish retries it
        await logRow(p, 'pe3', 0, today, 8); await sleep(1800);
        await finishBtn(p).click(); await sleep(5000);
        const sum = await summary(p); await shot(p, `typepr-${today}-${failAtLoad ? 'recovered' : 'normal'}`);
        const st = await stored();
        if (await p.getByRole('button', { name: 'Done' }).count()) await p.getByRole('button', { name: 'Done' }).click();
        await p.goto(APP + '/history'); await sleep(2500); await p.reload(); await sleep(3000);
        const t = (await p.locator('main').evaluate(m => m.textContent)).replace(/\s+/g, ' ');
        note(`Pull-up record, today ${today} lb assist × 8, ${failAtLoad ? 'type lookup fails at load, recovers at Finish' : 'type lookup works'}`, { prompts: dialogs, summary: sum, stored: st, history: { today: new RegExp(`${today} lb assist(?:ance)? × 8`).test(t) }, errors: errs });
        await ctx.close();
      }
    }
    // 5. Ordinary Finish: all sets logged and saved, one tap, no prompt.
    if (want('plain')) {
      await hook('__reset', { seed: 'ux' });
      const { ctx, p, errs, dialogs } = await open(b);
      await logRow(p, 'pe1', 0, 90, 5); await sleep(800);
      await logRow(p, 'pe2', 0, 60, 10); await sleep(800);
      await logRow(p, 'pe2', 1, 60, 9); await sleep(1500);
      await finishBtn(p).click(); await sleep(3000);
      note('Plain Finish', { prompts: dialogs, summary: await summary(p), db: await saved(), errors: errs });
      await ctx.close();
    }
  } catch (e) { R.error = e.message.split('\n')[0]; }
  console.log(JSON.stringify(R, null, 1));
  await b.close();
})();
