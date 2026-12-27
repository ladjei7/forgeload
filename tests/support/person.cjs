// Driving the app the way a person does: answer the plan questions, read the plan on screen, log sets. Shared by the
// stand-in database scenarios (tests/e2e/sci-training.cjs) and the hosted preview check (tests/smoke/starterPlan.cjs).
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = APP => {
const EXP = { new: 'Beginner', some: 'Intermediate', experienced: 'Advanced' }, GOAL = { muscle: 'Build muscle', strength: 'Get stronger', fat_loss: 'Lose body fat' };
const TIME = { 25: '20 to 30 minutes', 40: '30 to 45 minutes', 55: '45 to 60 minutes', 75: 'More than 60 minutes' }, COMFORT = { machines: 'Mostly machines', mixed: 'Machines and dumbbells', all: 'All gym equipment', unsure: "I'm not sure, choose for me" };
const FOCUS = { legs: 'Legs and glutes', chest_back: 'Chest and back', arms: 'Arms', shoulders: 'Shoulders' };
const pick = async (p, title) => { await p.locator('main button', { has: p.getByText(title, { exact: true }) }).first().click(); await sleep(320); };
/** Answer the seven questions like a person would. Stops on the injury question when `stopAtAreas`. */
async function answer(p, a, { change = false, stopAtAreas = false } = {}) {
  const [days, exp, goal, mins, comfort, focus, text] = a;
  await p.goto(APP + '/start' + (change ? '?change=1' : '')); await p.getByRole('progressbar', { name: 'Plan questions' }).waitFor(); await sleep(400);
  await pick(p, `${days} ${days === 1 ? 'day' : 'days'}`); await pick(p, EXP[exp]); await pick(p, GOAL[goal]);
  for (const [f, t] of Object.entries(FOCUS)) { const b = p.getByRole('button', { name: new RegExp('^' + t) }); if ((await b.getAttribute('aria-pressed') === 'true') !== focus.includes(f)) await b.click(); }
  await p.getByRole('button', { name: 'Continue' }).click(); await sleep(200);
  await pick(p, TIME[mins]); await pick(p, COMFORT[comfort]);
  if (text) await p.locator('textarea').fill(text);
  if (stopAtAreas) return;
  await p.getByRole('button', { name: text ? 'Continue' : 'No injuries, skip' }).click(); await p.getByRole('button', { name: /^(Create|Switch to) this plan$/ }).waitFor(); await sleep(250);
}
/** The plan on screen: every workout opened and read back as [workout, [[exercise, sets, low, high, label]]]. */
const rendered = p => p.evaluate(() => { document.querySelectorAll('main details').forEach(d => { d.open = true; }); return [...document.querySelectorAll('main details')].map(d => [d.querySelector('summary span').textContent, [...d.querySelectorAll('li')].map(li => { const [a, b] = li.children; const lab = a.querySelector('span')?.textContent ?? null; const m = b.textContent.match(/(\d+) × (\d+)-(\d+)( s)?/); return [lab ? a.textContent.slice(0, -lab.length) : a.textContent, +m[1], +m[2], +m[3], !!m[4], lab]; })]); });
async function create(p) { await p.getByRole('button', { name: /^(Create|Switch to) this plan$/ }).click(); await p.waitForURL(u => u.pathname === '/', { timeout: 15000 }); await sleep(900); }
const section = (p, name) => p.locator(`main section[aria-label^="${name}"]`).first();
/** Log every set of an exercise in Train at one weight. */
async function logSets(p, name, weight, reps) {
  const s = section(p, name); await s.scrollIntoViewIfNeeded();
  for (let k = 0; k < reps.length; k++) { const row = s.locator('input'); await row.nth(k * 2).fill(String(weight)); await row.nth(k * 2 + 1).fill(String(reps[k])); await s.getByRole('button', { name: `Log set ${k + 1}`, exact: true }).click(); await sleep(500); }
}
const finish = async p => { await p.getByRole('button', { name: /^Finish$/ }).click(); await p.getByRole('button', { name: 'Done', exact: true }).waitFor({ timeout: 15000 }); await sleep(300); };
const startWorkout = async p => { await p.goto(APP + '/log'); await p.getByRole('button', { name: 'Start workout' }).waitFor(); await sleep(900); };
return { answer, pick, rendered, create, section, logSets, finish, startWorkout };
};
