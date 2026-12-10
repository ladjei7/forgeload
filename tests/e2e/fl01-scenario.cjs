// FL-01 end-to-end: the audit's repeated-exercise scenario, step by step, with database state after each step.
// Usage: node fl01.js [label]   (pgmock must be running with SEED=fl01; next on :3100)
const { chromium, devices } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const label = process.argv[2] || 'run';
const EX = 'ForgeLoad QA Cable Row';

async function dump() { return (await fetch('http://localhost:54321/__dump')).json(); }
function dbView(db) {
  return db.exercise_logs.map(l => ({ log: l.id.slice(0, 8), rx: `${l.target_sets}x${l.target_rep_min}-${l.target_rep_max}`, plan_exercise_id: l.plan_exercise_id ?? null, position: l.sort_order ?? null, effort: l.effort,
    sets: db.exercise_sets.filter(s => s.exercise_log_id === l.id).sort((a, b) => a.set_number - b.set_number).map(s => `#${s.set_number} ${s.weight}x${s.reps} rir${s.rir}`) }));
}

(async () => {
  await fetch('http://localhost:54321/__reset?seed=' + (process.env.SEED || 'fl01'), { method: 'POST' });
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 393, height: 740 }, acceptDownloads: true });
  const exp = Math.floor(Date.now() / 1000) + 36000; const jwt = 'x.' + Buffer.from(JSON.stringify({ sub: 'u1', exp })).toString('base64url') + '.y';
  const sess = JSON.stringify({ access_token: jwt, refresh_token: 'r', expires_at: exp, expires_in: 36000, token_type: 'bearer', user: { id: 'u1', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } });
  await ctx.addInitScript(s => { if (!localStorage.getItem('sb-localhost-auth-token')) localStorage.setItem('sb-localhost-auth-token', s); }, sess);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const R = { label, steps: [] };
  const block = n => p.locator('section').filter({ has: p.locator('h2', { hasText: EX }) }).nth(n);
  const uiView = async () => p.evaluate(ex => {
    const secs = [...document.querySelectorAll('section')].filter(s => s.querySelector('h2')?.innerText.includes(ex));
    const counter = document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext') || [...document.querySelectorAll('*')].map(e => e.childNodes.length === 1 && e.innerText).find(t => /^\d+\/\d+ sets?/.test(t || '')) || null;
    return { counter, blocks: secs.map(s => ({ meta: s.innerText.split('\n').slice(1, 2).join(' '), rows: [...s.querySelectorAll('input[aria-label$="weight in pounds"]')].map(i => { const row = i.closest('[id^="set-"]'); const reps = row?.querySelector('input[aria-label$=" reps"]'); const rir = row?.querySelector('input[aria-label$="reps in reserve"]'); return `${i.value || i.placeholder}x${reps?.value || reps?.placeholder}${rir ? ` rir${rir.value}` : ''}${i.disabled ? ' (done)' : ''}`; }), folded: s.innerText.includes('Show') && !s.querySelector('input') ? s.innerText.replace(/\n/g, ' | ').slice(0, 140) : null })) };
  }, EX);
  const step = async (name) => { await sleep(1500); R.steps.push({ step: name, ui: await uiView(), db: dbView(await dump()) }); };

  await p.goto('http://localhost:3100/log'); await sleep(2500);
  await p.getByRole('button', { name: /^Start/ }).first().click(); await sleep(2000);
  const logSet = async (blk, k, w, r, rir) => {
    const s = block(blk);
    await s.locator(`input[aria-label$="set ${k} weight in pounds"]`).fill(String(w));
    await s.locator(`input[aria-label$="set ${k} reps"]`).fill(String(r));
    const rirIn = s.locator(`input[aria-label$="set ${k} reps in reserve"]`); if (await rirIn.count()) await rirIn.fill(String(rir));
    await s.getByRole('button', { name: new RegExp(`^Log set ${k}$`) }).click(); await sleep(900);
    const skip = p.getByRole('button', { name: /^(Skip|Not now)$/ }); if (await skip.count()) { await skip.first().click(); await sleep(300); }
  };
  await logSet(0, 1, 80, 5, 1);
  await logSet(1, 1, 60, 10, 2);
  await logSet(1, 2, 60, 9, 2);
  await step('after logging 3 sets');
  await p.reload(); await sleep(3500);
  await step('after reload');
  if (process.env.EDIT) {
    // The lifter sees block 1 showing 60x10 (wrong) and corrects it: uncheck set 1, re-enter 80x5, log again.
    const s0 = block(0); const show = s0.getByRole('button', { name: 'Show' }); if (await show.count()) { await show.click(); await sleep(400); }
    await s0.getByRole('button', { name: /^Set 1 /i }).first().click();
    await sleep(1200);
    await step('block 1, set 1 unchecked to correct it');
    await logSet(0, 1, 80, 5, 1);
    await step('block 1, set 1 re-logged as 80x5');
  }
  // reopen in a fresh page (new tab, same device)
  const p2 = await ctx.newPage(); await p2.goto('http://localhost:3100/log'); await sleep(3500); await p.close();
  Object.assign(p, p2); // keep helpers pointing at the live page
  R.steps.push({ step: 'reopened in a new tab', ui: await p2.evaluate(ex => [...document.querySelectorAll('section')].filter(s => s.querySelector('h2')?.innerText.includes(ex)).map(s => s.innerText.replace(/\n/g, ' | ').slice(0, 200)), EX), db: dbView(await dump()) });
  // finish
  p2.on('dialog', d => d.accept());
  await p2.getByRole('button', { name: /^Finish/ }).first().click(); await sleep(2500);
  R.steps.push({ step: 'after finish', summary: (await p2.locator('body').innerText()).replace(/\n+/g, ' | ').match(/[^|]*Workout[^]*?(Done|Close)/i)?.[0]?.slice(0, 300) ?? (await p2.locator('body').innerText()).slice(0, 300), db: dbView(await dump()) });
  // exports
  await p2.goto('http://localhost:3100/settings'); await sleep(2500);
  const dl = async (name) => { const [d] = await Promise.all([p2.waitForEvent('download'), p2.getByRole('button', { name }).click()]); return fs.readFileSync(await d.path(), 'utf8'); };
  const json = JSON.parse(await dl(/Download all data \(JSON\)/)); await sleep(800);
  const csv = await dl(/Download sets \(CSV\)/);
  R.export = { jsonLogs: json.sessions.flatMap(s => (s.exercise_logs || []).map(l => ({ name: l.exercise_name, rx: `${l.target_sets}x${l.target_rep_min}-${l.target_rep_max}`, plan_exercise_id: l.plan_exercise_id, position: l.position, sets: (l.exercise_sets || []).map(x => `#${x.set_number} ${x.weight}x${x.reps} rir${x.rir}`) }))), csv: csv.trim().split('\n') };
  fs.writeFileSync(`fl01-${label}.json`, JSON.stringify(R, null, 1));
  R.errors = errs;
  console.log(JSON.stringify(R, null, 1)); await b.close(); process.exit(0);
})();
