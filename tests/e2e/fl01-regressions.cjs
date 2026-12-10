// FL-01 regression scenarios against the stateful stand-in DB. Each scenario reseeds.
const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const EX = 'ForgeLoad QA Cable Row';
const dump = async () => (await fetch('http://localhost:54321/__dump')).json();
const view = db => db.exercise_logs.map(l => ({ name: l.exercise_name, rx: `${l.target_sets}x${l.target_rep_min}-${l.target_rep_max}`, pe: l.plan_exercise_id ?? null, order: l.sort_order ?? null, effort: l.effort,
  sets: db.exercise_sets.filter(s => s.exercise_log_id === l.id).sort((a, b) => a.set_number - b.set_number).map(s => `#${s.set_number} ${s.weight}x${s.reps}${s.rir != null ? ' rir' + s.rir : ''}`) }));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      ' + JSON.stringify(detail)}`); };

async function open(seed, opts = {}) {
  await fetch('http://localhost:54321/__reset?seed=' + seed, { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 800 } });
  const exp = Math.floor(Date.now() / 1000) + 36000; const jwt = 'x.' + Buffer.from(JSON.stringify({ sub: 'u1', exp })).toString('base64url') + '.y';
  const tok = JSON.stringify({ access_token: jwt, refresh_token: 'r', expires_at: exp, expires_in: 36000, token_type: 'bearer', user: { id: 'u1', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } });
  await ctx.addInitScript(([s, focus]) => { if (!localStorage.getItem('sb-localhost-auth-token') && !sessionStorage.getItem('signed-out')) localStorage.setItem('sb-localhost-auth-token', s); if (focus) localStorage.setItem('fl-log-mode', 'focus'); }, [tok, !!opts.focus]);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto('http://localhost:3100/log'); await sleep(2500);
  await p.getByRole('button', { name: /^Start/ }).first().click(); await sleep(2000);
  return { b, ctx, p, errs, tok };
}
const sec = (p, label) => p.getByRole('region', { name: label, exact: true });
async function logSet(p, label, k, w, r, rir) {
  const s = sec(p, label); const show = s.getByRole('button', { name: 'Show' }); if (await show.count()) { await show.click(); await sleep(300); }
  await s.locator(`input[aria-label="${label} set ${k} weight in pounds"]`).fill(String(w));
  await s.locator(`input[aria-label="${label} set ${k} reps"]`).fill(String(r));
  if (rir != null) { const ri = s.locator(`input[aria-label="${label} set ${k} reps in reserve"]`); if (await ri.count()) await ri.fill(String(rir)); }
  await s.getByRole('button', { name: new RegExp(`^Log set ${k}$`) }).click(); await sleep(800);
}
const B1 = `${EX}, block 1 of 2`, B2 = `${EX}, block 2 of 2`;
// The sets a block shows, whether its card is folded or open: "80×5" strings for done rows.
const shown = (p, label) => sec(p, label).evaluate((s, label) => {
  const out = [];
  for (let k = 1; k < 20; k++) {
    const w = s.querySelector(`input[aria-label="${label} set ${k} weight in pounds"]`), r = s.querySelector(`input[aria-label="${label} set ${k} reps"]`);
    if (!w) break;
    const done = s.querySelector(`[aria-label^="Set ${k} saved"]`);
    if (done) out.push(`${w.value}×${r.value}`);
  }
  if (!out.length) { const m = s.innerText.match(/\n(\d[^\n]*×[^\n]*)\n/); if (m) return m[1].split(' · ')[0].split(', '); }
  return out;
}, label);

(async () => {
  // 1. Named-only custom exercise (no library id), repeated: identity by name, still one log per block.
  { const { b, p, errs } = await open('named');
    await logSet(p, B1, 1, 80, 5, 1); await logSet(p, B2, 1, 60, 10, 2); await logSet(p, B2, 2, 60, 9, 2); await sleep(1500);
    await p.reload(); await sleep(3000);
    const d = view(await dump());
    check('named-only custom: two logs, own prescriptions', d.length === 2 && d.find(l => l.rx === '1x4-6')?.sets.join() === '#1 80x5 rir1' && d.find(l => l.rx === '2x8-12')?.sets.join() === '#1 60x10 rir2,#2 60x9 rir2', d);
    const t1 = await shown(p, B1), t2 = await shown(p, B2);
    check('named-only custom: reload shows each block its own sets', t1.join() === '80×5' && t2.join() === '60×10,60×9', { t1, t2 });
    check('named-only custom: no page errors', !errs.length, errs); await b.close(); }

  // 2. Different effort per block, manual rating, change, reload.
  { const { b, p, errs } = await open('fl01');
    await logSet(p, B1, 1, 80, 5, 1);
    const notNow = p.getByRole('button', { name: 'Not now' }); if (await notNow.count()) { await notNow.first().click(); await sleep(400); }
    await logSet(p, B2, 1, 60, 10, 2); await logSet(p, B2, 2, 60, 9, 2);
    if (await notNow.count()) { await notNow.first().click(); await sleep(400); }
    for (const [label, ans] of [[B1, 'Very hard'], [B2, 'Easy']]) {
      const s = sec(p, label); const show = s.getByRole('button', { name: 'Show' }); if (await show.count()) { await show.click(); await sleep(300); }
      const rate = s.getByRole('button', { name: 'Rate effort' }); if (await rate.count()) { await rate.click(); await sleep(300); }
      await p.getByRole('group', { name: `How challenging was ${label}?` }).getByRole('button', { name: new RegExp(`^${ans}`) }).click(); await sleep(700);
    }
    // change block 2's answer
    { const s = sec(p, B2); const show = s.getByRole('button', { name: 'Show' }); if (await show.count()) { await show.click(); await sleep(300); }
      await s.getByRole('button', { name: 'Change', exact: true }).click(); await sleep(300);
      await p.getByRole('group', { name: `How challenging was ${B2}?` }).getByRole('button', { name: /^Manageable/ }).click(); await sleep(1500); }
    await p.reload(); await sleep(3000);
    const d = view(await dump());
    check('effort: each block keeps its own answer in the database', d.find(l => l.rx === '1x4-6')?.effort === 'very_hard' && d.find(l => l.rx === '2x8-12')?.effort === 'manageable', d.map(l => [l.rx, l.effort]));
    const f1 = await sec(p, B1).innerText(), f2 = await sec(p, B2).innerText();
    check('effort: after reload each block shows its own answer', /Very hard/.test(f1) && !/Manageable/.test(f1) && /Manageable/.test(f2) && !/Very hard/.test(f2), { f1: f1.slice(0, 160), f2: f2.slice(0, 160) });
    check('effort: no page errors', !errs.length, errs); await b.close(); }

  // 3. Today-only swap of block 2 (through the real Swap picker) after block 1 is logged: the replacement gets its
  //    own log with block 2's prescription; block 1 is untouched; it survives reload.
  { const { b, p, errs } = await open('fl01');
    await logSet(p, B1, 1, 80, 5, 1); await sleep(800);
    const nn = p.getByRole('button', { name: 'Not now' }); if (await nn.count()) { await nn.first().click(); await sleep(300); }
    await sec(p, B2).getByRole('button', { name: 'Swap exercise' }).click(); await sleep(400);
    await p.getByPlaceholder('Search exercises').fill('Seated'); await sleep(900);
    await p.locator('[data-result]').first().click(); await sleep(300);
    await p.getByRole('button', { name: 'Swap', exact: true }).click(); await sleep(2500);
    await logSet(p, 'Seated Cable Row', 1, 70, 8, 2); await logSet(p, 'Seated Cable Row', 2, 70, 8, 2); await sleep(1500);
    await p.reload(); await sleep(3000);
    const d = view(await dump()); const txt = (await p.locator('main').innerText()).replace(/\n+/g, ' | ');
    check('swap: replacement has its own log with block 2\'s prescription; block 1 untouched', d.length === 2 && d.find(l => l.name === 'Seated Cable Row')?.rx === '2x8-12' && d.find(l => l.name === 'Seated Cable Row')?.sets.join() === '#1 70x8 rir2,#2 70x8 rir2' && d.find(l => l.name === EX)?.sets.join() === '#1 80x5 rir1', d);
    check('swap: after reload both still shown, no block labels (lift no longer repeated)', (await shown(p, EX)).join() === '80×5' && (await shown(p, 'Seated Cable Row')).join() === '70×8,70×8' && !/Block \d of/.test(txt), { a: await shown(p, EX), b: await shown(p, 'Seated Cable Row') });
    check('swap: no page errors', !errs.length, errs); await b.close(); }

  // 4. Saves stuck on the device (server failing), reload, then reconnect: both blocks restore from the device queue and sync correctly.
  { const { b, p, errs } = await open('fl01');
    await fetch('http://localhost:54321/__fail?on=1', { method: 'POST' });
    await logSet(p, B1, 1, 80, 5, 1); await logSet(p, B2, 1, 60, 10, 2); await logSet(p, B2, 2, 60, 9, 2); await sleep(800);
    await p.reload(); await sleep(3000);
    const t1 = await shown(p, B1), t2 = await shown(p, B2);
    check('offline: after reload with nothing synced, each block shows its own pending sets', t1.join() === '80×5' && t2.join() === '60×10,60×9', { t1, t2 });
    const before = view(await dump());
    await fetch('http://localhost:54321/__fail?on=0', { method: 'POST' });
    await p.getByRole('button', { name: /^Finish/ }).first().click(); await sleep(3000);
    const after = view(await dump());
    check('offline: nothing reached the server while failing', before.every(l => !l.sets.length), before);
    check('offline: after reconnect + Finish, exactly 3 sets in their own blocks', after.length === 2 && after.find(l => l.rx === '1x4-6')?.sets.join() === '#1 80x5 rir1' && after.find(l => l.rx === '2x8-12')?.sets.join() === '#1 60x10 rir2,#2 60x9 rir2', after);
    const summary = (await p.locator('body').innerText()).replace(/\n+/g, ' | ');
    check('finish summary: 3 sets, the lift counted once', /EXERCISES \| 1 \| SETS \| 3 \|/.test(summary) && /1,540 lb/.test(summary), summary.slice(0, 300));
    check('offline: no page errors', !errs.length, errs); await b.close(); }

  // 5. Sign out and back in (same account, same device): restore comes from the server.
  { const { b, ctx, p, errs, tok } = await open('fl01');
    await logSet(p, B1, 1, 80, 5, 1); await logSet(p, B2, 1, 60, 10, 2); await logSet(p, B2, 2, 60, 9, 2); await sleep(1500);
    await p.evaluate(() => { localStorage.removeItem('sb-localhost-auth-token'); sessionStorage.setItem('signed-out', '1'); });
    await p.goto('http://localhost:3100/log'); await sleep(2500);
    const atLogin = p.url();
    await p.evaluate(t => { sessionStorage.removeItem('signed-out'); localStorage.setItem('sb-localhost-auth-token', t); }, tok);
    await p.goto('http://localhost:3100/log'); await sleep(3500);
    const t1 = await shown(p, B1), t2 = await shown(p, B2);
    check('sign out/in: redirected to login while signed out', /login/.test(atLogin), atLogin);
    check('sign out/in: each block shows its own sets again', t1.join() === '80×5' && t2.join() === '60×10,60×9', { t1, t2 });
    check('sign out/in: no page errors', !errs.length, errs); void ctx; await b.close(); }

  // 6. Focus mode logs into the right block too.
  { const { b, p, errs } = await open('fl01', { focus: true });
    for (const [label, k, w, r] of [[B1, 1, 80, 5], [B2, 1, 60, 10], [B2, 2, 60, 9]]) {
      await p.locator(`input[aria-label="${label} set ${k} weight in pounds"]`).fill(String(w));
      await p.locator(`input[aria-label="${label} set ${k} reps"]`).fill(String(r));
      await p.getByRole('button', { name: /^(Complete set|Hit target)/ }).first().click(); await sleep(900);
      const nn = p.getByRole('button', { name: 'Not now' }); if (await nn.count()) { await nn.first().click(); await sleep(500); }
    }
    await sleep(1200); const d = view(await dump());
    check('focus mode: one log per block with its own sets', d.length === 2 && d.find(l => l.rx === '1x4-6')?.sets.join() === '#1 80x5' && d.find(l => l.rx === '2x8-12')?.sets.join() === '#1 60x10,#2 60x9', d);
    check('focus mode: no page errors', !errs.length, errs); await b.close(); }

  // 7. Control: an ordinary 3 exercises x 3 sets workout, reload, finish.
  { const { b, p, errs } = await open('control');
    for (const n of ['Leg Press', 'Machine Chest Press', 'Chest-Supported Machine Row']) for (let k = 1; k <= 3; k++) {
      await logSet(p, n, k, 100, 10, null); const nn = p.getByRole('button', { name: 'Not now' }); if (await nn.count()) { await nn.first().click(); await sleep(300); } }
    await sleep(1500); await p.reload(); await sleep(3000);
    const txt = (await p.locator('main').innerText()).replace(/\n+/g, ' | ');
    await p.getByRole('button', { name: /^Finish/ }).first().click(); await sleep(3000);
    const d = view(await dump());
    check('control: 3 logs x 3 sets, nothing else', d.length === 3 && d.every(l => l.sets.length === 3), d);
    check('control: 9 of 9 after reload, no "Also saved" section, no block labels', /9 of 9 sets/.test(txt) && !/Also saved/.test(txt) && !/Block \d of/.test(txt), txt.slice(0, 300));
    check('control: no page errors', !errs.length, errs); await b.close(); }

  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  require('fs').writeFileSync('scen-results.json', JSON.stringify(results, null, 1));
  process.exit(failed ? 1 : 0);
})();
