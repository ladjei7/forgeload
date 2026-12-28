// SCI-09: "It goes first and heavy in every workout that has it." Checked for EVERY priority lift the app offers over the
// audited matrix, and again after everything a person can still change on that screen: arms, shoulder, leg and chest
// trades, assisted pull-ups, both orders, and undoing them. Independent review found 153 offers that broke this.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audited, asAnswers } from './support/sciMatrix.ts';
import { buildStarterPlan, tradeForFocus, type StarterAnswers, type StarterPlan } from '../app/lib/starterPlan.ts';
import { recommendPlan, templateMinutes, type Experience, type Minutes } from '../app/lib/recommend.ts';
import type { Comfort } from '../app/lib/comfort.ts';
import { inFocus, type Area, type Focus } from '../app/lib/personalize.ts';
import { isPosterior, movement } from '../app/lib/movements.ts';
import { RULES } from '../app/lib/rules.ts';

const withIt = (p: StarterPlan, lift: string) => p.tpl.days.filter(d => d.exercises.some(e => e[0] === lift));
/** Read from the finished prescription, not from the builder's own flags. */
const keeps = (p: StarterPlan, lift: string) => { const ds = withIt(p, lift); return ds.length > 0 && ds.every(d => d.exercises[0][0] === lift && d.exercises[0][2] === 4 && d.exercises[0][3] === 6); };
const line = (p: StarterPlan, day: string) => p.tpl.days.find(d => d.name === day)!.exercises.map(e => `${e[0]} ${e[1]}x${e[2]}-${e[3]}`);
const assistedName = (lift: string) => (lift === 'Pull Up' ? 'Assisted Pull-Up' : lift);
const plan = (p: StarterPlan) => JSON.stringify(p.tpl.days);

/** The safeguards a priority must never cost: time, newer lifters' caps, suitable lifts only, hamstring work. */
function safe(p: StarterPlan, s: StarterAnswers, before: StarterPlan, at: string) {
  const newer = s.experience === 'new' || s.experience === 'brand_new';
  for (const d of p.days) for (const x of d.slots) if (x.heavy) assert.ok(movement(x.name)!.heavy && !x.steady && !x.flagged, `${x.name} is heavy but shouldn't be: ${at}`);
  for (const d of p.tpl.days) {
    assert.ok(templateMinutes(d.exercises) <= RULES.sessionTargets[s.minutes][1], `${d.name} is too long: ${at}`);
    if (newer) { assert.ok(d.exercises.every(e => e[1] <= RULES.newer.maxSetsPerExercise), at); assert.ok(d.exercises.reduce((n, e) => n + e[1], 0) <= RULES.newer.maxSessionSets, at); }
  }
  const back = (q: StarterPlan) => q.tpl.days.some(d => d.exercises.some(e => isPosterior(e[0])));
  if (back(before)) assert.ok(back(p), `lost its only hamstring work: ${at}`);
}

const base = (o: Partial<StarterAnswers>): StarterAnswers => ({ days: 3, experience: 'new', goal: 'strength', minutes: 25, comfort: 'mixed', focus: [], areas: [], ...o });

test('beginner, 3 days, 20-30 minutes, mixed: the hamstring slot stays moderate, so it is explained and not offered', () => {
  const s = base({}), p = buildStarterPlan(s);
  assert.ok(!p.priorityOptions.includes('Dumbbell Romanian Deadlift'));
  assert.equal(p.priorityHeld, "Dumbbell Romanian Deadlift isn't listed: it's in this short plan so your hamstrings get trained, and stays at moderate reps.");
  assert.equal(line(p, 'Full Body B').at(-1), 'Dumbbell Romanian Deadlift 2x8-12', 'not forced heavy');
  const asked = buildStarterPlan({ ...s, priority: 'Dumbbell Romanian Deadlift' });
  assert.equal(asked.priority, null); assert.match(asked.priorityNote!, /can't be your priority lift here: it stays at moderate reps/); assert.equal(plan(asked), plan(p));
});

test('intermediate, 4 days, 30-45 minutes: Pull Up stays the priority as Assisted Pull-Up, and back again', () => {
  const s = base({ days: 4, experience: 'some', minutes: 40, comfort: 'all', priority: 'Pull Up' }), h = buildStarterPlan({ ...s, assistedPullUps: true });
  assert.deepEqual(line(buildStarterPlan(s), 'Upper B')[0], 'Pull Up 3x4-6'); assert.equal(buildStarterPlan(s).priorityNote, null);
  assert.equal(line(h, 'Upper B')[0], 'Assisted Pull-Up 3x4-6'); assert.equal(h.priority, 'Assisted Pull-Up'); assert.ok(h.priorityOptions.includes('Assisted Pull-Up'));
  assert.match(h.priorityNote!, /^Assisted Pull-Up takes over from Pull Up as your priority lift/);
  const picked = buildStarterPlan({ ...s, priority: 'Assisted Pull-Up', assistedPullUps: false }); assert.equal(picked.priority, 'Pull Up'); assert.ok(keeps(picked, 'Pull Up')); assert.match(picked.priorityNote!, /^Pull Up takes over from Assisted/);
});

test('beginner, 1 day, 30-45 minutes, machines, arms: the trade leaves the Seated Cable Row priority alone and says so', () => {
  const s = base({ days: 1, minutes: 40, comfort: 'machines', focus: ['arms'], priority: 'Seated Cable Row' }), offer = tradeForFocus(s, 'arms')!;
  assert.equal(offer.conflict!.priority, 'Seated Cable Row'); assert.ok(offer.swaps.every(x => !x.startsWith('Seated Cable Row for'))); assert.ok(offer.conflict!.instead.some(x => x.startsWith('Seated Cable Row for')));
  const t = buildStarterPlan({ ...s, trade: ['arms'] });
  assert.ok(keeps(t, 'Seated Cable Row')); assert.ok(t.focus[0].gain > 0); assert.deepEqual(t.trades, [{ focus: 'arms', swaps: offer.swaps, kept: 'Seated Cable Row' }]);
  // The other choice, giving the priority up, does exactly what it says.
  const given = buildStarterPlan({ ...s, priority: null, trade: ['arms'] }); assert.deepEqual(given.trades[0].swaps, offer.conflict!.instead); assert.equal(given.trades[0].kept, null);
});

test('assisted pull-ups are never reported as a chest and back trade', () => {
  const s = base({ days: 5, minutes: 75, comfort: 'all', focus: ['shoulders', 'chest_back'], templateId: 'ppl-ul', priority: 'Overhead Press', assistedPullUps: true });
  assert.equal(tradeForFocus(s, 'chest_back'), null); assert.deepEqual(buildStarterPlan({ ...s, trade: ['chest_back'] }).trades, [{ focus: 'chest_back', swaps: [], kept: null }]);
});

test('a lift that is not in the plan (another plan was picked) clears the priority and says so', () => {
  const p = buildStarterPlan(base({ comfort: 'machines', priority: 'Barbell Bench Press' }));
  assert.equal(p.priority, null); assert.match(p.priorityNote!, /it isn't in this plan\. No lift has priority now/);
  assert.equal(buildStarterPlan(base({ goal: 'muscle', priority: 'Leg Press' })).priorityNote, null, 'only strength plans have one');
});

/** Every change a person can make after choosing `lift`, one at a time and together, in both orders. */
function changes(s: StarterAnswers, p: StarterPlan, lift: string, seen: { offers: number; conflicts: number; assisted: number }) {
  const q = { ...s, priority: lift }, at = JSON.stringify(q), chosen = buildStarterPlan(q);
  const check = (a: StarterAnswers, want: string) => { const r = buildStarterPlan(a), where = JSON.stringify(a); assert.equal(r.priority, want, where); assert.ok(keeps(r, want), `${want} isn't first and heavy everywhere: ${where}`); assert.equal(!!r.priorityNote, want !== a.priority, where); safe(r, a, p, where); return r; };
  assert.equal(chosen.priority, lift, at); assert.ok(keeps(chosen, lift), `${lift} was offered but isn't first and heavy everywhere: ${at}`); assert.equal(chosen.priorityNote, null); safe(chosen, q, p, at);
  const trade = (a: StarterAnswers, want: string) => {
    let now = a;
    for (const f of s.focus) {
      const has = buildStarterPlan(now).focus.find(x => x.focus === f)!; if (has.gain > 0 || has.why !== 'none') continue; // the screen offers a trade only then
      const o = tradeForFocus(now, f); if (!o) { if (tradeForFocus({ ...now, priority: null }, f)) assert.fail(`the ${f} trade disappeared because of the priority, with no explanation: ${JSON.stringify(now)}`); continue; }
      now = { ...now, trade: [...(now.trade ?? []), f] }; const r = check(now, want), done = r.trades.find(t => t.focus === f)!;
      assert.deepEqual(done.swaps, o.swaps, 'the trade offered is the trade made'); assert.equal(r.focus.find(x => x.focus === f)!.gain, o.gain); seen.offers++;
      const free = buildStarterPlan({ ...now, priority: null }).trades.find(t => t.focus === f)!, hits = free.swaps.some(x => x.startsWith(`${want} for `));
      if (hits) assert.ok(o.conflict && done.kept === want, `the priority was in the way and nobody said so: ${JSON.stringify(now)}`);
      if (o.conflict) { seen.conflicts++; assert.deepEqual(o.conflict, { priority: want, instead: free.swaps }); }
    }
    return now;
  };
  const traded = trade(q, lift);
  if (p.hasPullUps) {
    const other = assistedName(lift); seen.assisted++;
    check({ ...q, assistedPullUps: true }, other); trade({ ...q, assistedPullUps: true }, other);   // assisted, then trade
    if (traded.trade) check({ ...traded, assistedPullUps: true }, other);                            // trade, then assisted
  }
  if (traded.trade || p.hasPullUps) assert.equal(plan(buildStarterPlan({ ...traded, trade: [], assistedPullUps: false })), plan(chosen), `undoing everything gives the same plan back: ${at}`);
}

test('every priority offered over the audited matrix is kept, alone and with every trade and assisted change', () => {
  let offered = 0, held = 0; const seen = { offers: 0, conflicts: 0, assisted: 0 };
  for (const [a] of audited.rows) {
    if (a[2] !== 'strength') continue;
    const s = asAnswers(a), p = buildStarterPlan(s);
    for (const lift of p.priorityOptions) { offered++; changes(s, p, lift, seen); }
    // Not offered: the reason is on screen, the lift is really in the plan, and it is at moderate reps.
    const big = [...new Set(p.days.flatMap(d => d.slots.filter(x => movement(x.name)?.heavy && !x.flagged).map(x => x.name)))].filter(n => !p.priorityOptions.includes(n));
    for (const n of big) { held++; assert.ok(p.priorityHeld!.includes(n)); assert.ok(p.days.every(d => d.slots.every(x => x.name !== n || !x.heavy))); }
    assert.equal(!!p.priorityHeld, big.length > 0);
  }
  assert.deepEqual([offered, held], [47806, 153], 'the 47,959 offers the review tested, less the 153 that could not be kept');
  assert.ok(seen.offers > 5000 && seen.conflicts > 100 && seen.assisted > 1000, JSON.stringify(seen));
});

test('two focus areas, areas to go easy on, and every offered plan: the same promise', () => {
  const pairs: Focus[][] = [['arms', 'shoulders'], ['arms', 'legs'], ['arms', 'chest_back'], ['shoulders', 'legs'], ['shoulders', 'chest_back'], ['legs', 'chest_back']], seen = { offers: 0, conflicts: 0, assisted: 0 };
  for (const days of [1, 2, 3, 4, 5, 6]) for (const experience of ['new', 'some'] as Experience[]) { const r = recommendPlan(days, experience);
    for (const templateId of [r.primary, ...r.alternatives]) for (const minutes of [25, 40, 55, 75] as Minutes[]) for (const comfort of ['machines', 'mixed', 'all'] as Comfort[]) for (const focus of pairs) for (const areas of [[], ['shoulders'], ['lower_back']] as Area[][]) {
      const s = base({ days, experience, minutes, comfort, focus, areas, templateId }), p = buildStarterPlan(s);
      if (p.hasPullUps || focus.some(f => !p.days.some(d => d.slots.some(x => inFocus(x.name, [f]))))) for (const lift of p.priorityOptions) changes(s, p, lift, seen);
    } }
  assert.ok(seen.offers > 5000 && seen.conflicts > 100 && seen.assisted > 1000, JSON.stringify(seen));
});
