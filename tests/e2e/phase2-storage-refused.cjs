const { chromium, devices } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await fetch('http://localhost:54321/__reset?seed=two', { method: 'POST' }); await fetch('http://localhost:54321/__fail?on=0', { method: 'POST' });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  // Like private mode on some browsers: the login token can be kept, anything Forgeload tries to store is refused.
  await ctx.addInitScript(() => { const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('fl-')) throw new DOMException('QuotaExceededError', 'QuotaExceededError'); return orig.call(this, k, v); }; });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:3100/login'); await sleep(1500);
  await p.locator('input[type=email]').fill('a@test.dev'); await p.locator('input[type=password]').fill('pw'); await p.getByRole('button', { name: /^Sign in$/ }).click(); await sleep(3000);
  await p.goto('http://localhost:3100/log'); await sleep(2500);
  await p.getByRole('button', { name: /^Start/ }).first().click(); await sleep(2000);
  await p.locator('input[aria-label="Leg Press set 1 weight in kilograms"]').fill('100'); await p.locator('input[aria-label="Leg Press set 1 reps"]').fill('8');
  await p.getByRole('button', { name: /^Log set 1$/ }).first().click(); await sleep(2500);
  const txt = (await p.locator('main').innerText()).replace(/\n+/g, ' | ');
  const db = await (await fetch('http://localhost:54321/__dump')).json();
  console.log(JSON.stringify({ warningShown: /not keeping an offline copy/.test(txt), warning: txt.match(/[^|]*offline copy[^|]*/)?.[0], setSaved: db.exercise_sets.filter(x => x.user_id === 'uA').length, errors: errs }, null, 1));
  await b.close(); process.exit(0);
})();
