// Hosted regression for the starter plans (SCI-01, SCI-02, SCI-12): the only smoke check that writes. hosted.cjs runs it
// signed in to the disposable test account, on a preview whose commit AND database were both confirmed first.
// It answers the questions as P25, saves the plan, checks the real library links, logs one exercise, reads the next
// target, saves a second plan with a priority lift, then removes exactly the records it made and puts the account's own plan and settings back.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const flat = async l => (await l.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

module.exports = async function starterPlan(p, { BASE, rest, key, check }) {
  const { audited, buildFrom } = await import('../support/sciMatrix.ts');
  const { MOVEMENTS } = await import('../../app/lib/movements.ts');
  const { resolveStarter } = await import('../../app/lib/resolveStarter.ts');
  const { answer, rendered, create, section, logSets, finish, startWorkout } = require('../support/person.cjs')(BASE);
  // The signed-in person's own token: row security limits every request below to the test account's rows.
  const token = await p.evaluate(() => { const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x)); return k ? JSON.parse(localStorage.getItem(k)).access_token : null; });
  const db = async (path, init = {}) => {
    const r = await fetch(`${rest}/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers } });
    if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 160)}`);
    return r.status === 204 || init.method ? null : r.json();
  };

  // The real library: every starter movement resolves to a row measured the way the plan is written.
  const lib = []; for (let from = 0; ; from += 1000) { const page = await db(`exercises?select=id,name,tracking_type,user_id&order=id&limit=1000&offset=${from}`); lib.push(...page.map(x => ({ ...x, is_custom: !!x.user_id }))); if (page.length < 1000) break; }
  const timed = t => /duration/.test(t ?? ''), names = Object.keys(MOVEMENTS);
  const wrong = names.filter(n => { const r = resolveStarter(n, lib); return !r || timed(r.tracking_type) !== (MOVEMENTS[n].measure === 'seconds'); });
  check(`Library: all ${names.length} starter exercises exist with the right unit`, lib.length > 100 && wrong.length === 0, wrong.length ? wrong : `${lib.length} rows`);

  const before = { plans: await db('workout_plans?select=id,is_active'), sessions: await db('workout_sessions?select=id'), prefs: await db('user_training_prefs?select=*') };
  const had = new Set(before.plans.map(x => x.id)), hadS = new Set(before.sessions.map(x => x.id));
  const madePlans = async () => (await db('workout_plans?select=id,name,is_active')).filter(x => !had.has(x.id));
  const madeSessions = async () => (await db('workout_sessions?select=id')).filter(x => !hadS.has(x.id));
  const yes = d => d.accept(); p.on('dialog', yes); // "Finish with sets left?"
  try {
    const a = audited.profiles[24][1], plan = buildFrom(a);
    await answer(p, a, { change: before.plans.length > 0 });
    const screen = (await rendered(p)).map(([d, ex]) => [d, ex.map(e => e.slice(0, 4))]);
    check('Starter plan P25: the screen shows what the tested builder makes', JSON.stringify(screen) === JSON.stringify(plan.tpl.days.map(d => [d.name, d.exercises])), screen);
    await create(p); await sleep(1500);
    const made = await madePlans(), mine = made.find(x => x.is_active);
    const days = mine ? await db(`workout_days?select=id,day_name,sort_order&plan_id=eq.${mine.id}&order=sort_order`) : [];
    const rows = days.length ? await db(`plan_exercises?select=workout_day_id,exercise_name,exercise_id,target_sets,rep_min,rep_max,sort_order&workout_day_id=in.(${days.map(d => d.id).join(',')})&order=sort_order`) : [];
    const saved = days.map(d => [d.day_name, rows.filter(r => r.workout_day_id === d.id).map(r => [r.target_sets, r.rep_min, r.rep_max])]);
    check('Starter plan P25: saved with the same sets and ranges', made.length === 1 && JSON.stringify(saved) === JSON.stringify(plan.tpl.days.map(d => [d.name, d.exercises.map(e => e.slice(1))])), saved);
    const byId = new Map(lib.map(x => [x.id, x])), bad = rows.filter(r => !r.exercise_id || timed(byId.get(r.exercise_id)?.tracking_type) !== (MOVEMENTS[r.exercise_name]?.measure === 'seconds'));
    const crunch = rows.filter(r => r.exercise_name === 'Cable Crunch').map(r => [r.rep_min, r.rep_max, byId.get(r.exercise_id)?.tracking_type]);
    check('Starter plan P25: every row is linked; the crunch is 10-15 reps, not seconds', rows.length > 0 && bad.length === 0 && crunch.length > 0 && crunch.every(c => c[0] === 10 && c[1] === 15 && c[2] === 'weight_reps'), { bad: bad.map(r => r.exercise_name), crunch });

    await startWorkout(p); await sleep(1500);
    const card = await flat(section(p, 'Cable Crunch'));
    await p.getByRole('button', { name: 'Start workout' }).click(); await sleep(3000);
    await logSets(p, 'Cable Crunch', 60, [15, 15]); await sleep(1500); await finish(p); await sleep(2000);
    await startWorkout(p); await sleep(2500);
    const next = await flat(section(p, 'Cable Crunch'));
    check('Train: 10-15 reps, and 60 lb x 15, 15 leads to 70 lb x 10, 10 next time', /10-15 reps/.test(card) && /70 lb × 10, 10/.test(next), { card: card.slice(0, 200), next: next.slice(0, 200) });

    // SCI-09, independent review: a Pull Up priority survives choosing the machine, and is saved linked to the real assisted
    // exercise, first and heavy; an arms trade leaves the priority lift alone.
    const lift = p.getByLabel(/Is there one lift you care about most/), saw = await madePlans();
    await answer(p, [1, 'new', 'strength', 40, 'machines', ['arms'], '', null], { change: true });
    await lift.selectOption('Seated Cable Row'); await p.getByRole('button', { name: /^Keep Seated Cable Row as my priority/ }).click(); await sleep(300);
    const c = (await rendered(p))[2][1].map(e => e.slice(0, 4).join(' '));
    check('Priority lift: an arms trade leaves Seated Cable Row first and heavy', (await lift.inputValue()) === 'Seated Cable Row' && /^Seated Cable Row \d 4 6$/.test(c[0]) && c.some(x => x.startsWith('Cable Curl')), c);
    await p.getByRole('button', { name: /Change my answers/ }).click(); await sleep(400); // unfinished answers are resumed otherwise
    await answer(p, [4, 'some', 'strength', 40, 'all', [], '', null], { change: true });
    await lift.selectOption('Pull Up'); await p.getByRole('checkbox', { name: /Start with assisted pull-ups/ }).check(); await sleep(300);
    const chosen = await lift.inputValue(); await create(p); await sleep(1500);
    const second = (await madePlans()).find(x => !saw.some(y => y.id === x.id)), upper = second ? (await db(`workout_days?select=id&plan_id=eq.${second.id}&day_name=eq.Upper%20B`))[0] : null;
    const top = upper ? (await db(`plan_exercises?select=exercise_name,exercise_id,rep_min,rep_max&workout_day_id=eq.${upper.id}&order=sort_order&limit=1`))[0] : null;
    check('Priority lift: Pull Up becomes Assisted Pull-Up, saved first at 4-6 and linked as assisted', chosen === 'Assisted Pull-Up' && top?.rep_min === 4 && top.rep_max === 6 && byId.get(top.exercise_id)?.tracking_type === 'assisted_reps', { chosen, top });
  } catch (e) { check('Starter plan checks: ran to the end', false, e.message.split('\n').slice(0, 2).join(' | ')); }

  // Only records made since `before`, by id. Sets, logs, workouts and exercises go with their parent.
  try {
    await p.goto(`${BASE}/library`); await sleep(1000); // nothing left on screen that could still save
    const s = await madeSessions(), pl = await madePlans();
    if (s.length) await db(`workout_sessions?id=in.(${s.map(x => x.id).join(',')})`, { method: 'DELETE' });
    if (pl.length) await db(`workout_plans?id=in.(${pl.map(x => x.id).join(',')})`, { method: 'DELETE' });
    const active = before.plans.find(x => x.is_active);
    if (active) await db('rpc/set_current_plan', { method: 'POST', body: JSON.stringify({ p_plan_id: active.id }) });
    const own = await db('user_training_prefs?select=user_id');
    if (own.length) await db(`user_training_prefs?user_id=eq.${own[0].user_id}`, before.prefs.length ? { method: 'PATCH', body: JSON.stringify(before.prefs[0]) } : { method: 'DELETE' });
    const after = await db('workout_plans?select=id,is_active'), sort = x => JSON.stringify([...x].sort((m, n) => (m.id < n.id ? -1 : 1)));
    check('Test records removed; the account is as it was', sort(after) === sort(before.plans) && (await madeSessions()).length === 0 && (await db('user_training_prefs?select=user_id')).length === before.prefs.length, { plans: after.length, had: before.plans.length });
  } catch (e) { check('Test records removed; the account is as it was', false, e.message); }
  p.off('dialog', yes);
};
