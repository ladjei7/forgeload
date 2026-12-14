// UI integration gate: runs every browser scenario against the stand-in database and checks the results that
// matter. Exit code 0 only if every check passes. Needs pgmock.cjs on :54321 and `next start -p 3100` (a build made
// with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321). Used by CI (.github/workflows/ci.yml); runs locally too:
//   node tests/e2e/gate.cjs [scenario ...]
const { execFileSync } = require('child_process');
const path = require('path');

const run = (file, args = []) => {
  const out = execFileSync(process.execPath, [path.join(__dirname, file), ...args], { encoding: 'utf8', timeout: 600000, maxBuffer: 64 << 20 });
  return out;
};
const json = out => JSON.parse(out.slice(out.indexOf('{')));
const step = (r, name) => r.steps.find(s => s.step.startsWith(name)) ?? {};

const SCENARIOS = {
  fl01: () => {
    const out = run('fl01-regressions.cjs');
    const m = out.match(/(\d+)\/(\d+) checks passed/);
    return [['FL-01 round trip: all checks pass', !!m && m[1] === m[2], m?.[0]]];
  },
  owner: () => {
    const r = json(run('phase2-two-accounts.cjs', ['gate']));
    const b = step(r, 'B signed in'), a = step(r, 'A signs back in'), onboard = step(r, 'B opens onboarding');
    return [
      ["B signed in: A's queue kept, nothing sent for A or B", b.rowsForA === 0 && b.rowsForB === 0 && (b.aQueueNow ?? []).length >= 2 && !(b.aQueueNow ?? []).some(x => x.includes(':')), b],
      ["B never sees A's injury draft", onboard.sawA === false, onboard.sawA],
      ['A signs back in: queue empties, sets saved as A, nothing for B', (a.aQueueNow ?? [1]).length === 0 && (a.aRows ?? []).some(l => l.sets.length) && a.bRows === 0, a.aRows],
      ['Sign-out detached notifications as A', (a.pushCalls ?? []).some(c => c.uid === 'uA' && c.action === 'unsubscribe'), a.pushCalls],
      ['No page errors', r.errors.length === 0, r.errors],
    ];
  },
  tabs: () => {
    const r = json(run('phase2-two-tabs.cjs'));
    return [['Other tab follows sign-out and sign-in; A queue kept; nothing written', /\/login$/.test(r.tab2AfterSignOut) && r.rows.A === 0 && r.rows.B === 0 && r.aQueue.length >= 1, r]];
  },
  storage: () => {
    const r = json(run('phase2-storage-refused.cjs'));
    return [['Storage refused: warning shown, set still saved', r.warningShown && r.setSaved >= 1, r]];
  },
  plans: () => {
    const r = json(run('phase3-plans.cjs', ['gate']));
    const s = n => step(r, n);
    const settled = s('FL-02a: after both settle').db ?? [], added = s('FL-02a: add once the screen settles').db ?? [], ex = s('FL-02b: after adding').db ?? [];
    const plan = (db, name) => db.find(p => p.name === name)?.days ?? [];
    return [
      ['FL-02: workout controls locked while a new plan saves', s('FL-02a: right after Create').addWorkoutEnabled === false, s('FL-02a: right after Create')],
      ['FL-02: nothing lands in the first plan', JSON.stringify(plan(settled, 'Plan uA')) === '["Day uA(2)"]' && JSON.stringify(plan(ex, 'Plan uA')) === '["Day uA(2)"]', { settled, ex }],
      ['FL-02: the new workout and exercise land in the plan on screen', plan(added, 'Second plan').includes('New day(0)') && plan(ex, 'Second plan').includes('New day(1)'), s('FL-02b: exercises never became editable').step ? s('FL-02b: exercises never became editable') : ex],
      ['FL-02: late answer for a plan left behind is ignored', s('FL-02b: late answer').plan === 'Second plan' && JSON.stringify(s('FL-02b: late answer').workouts) === '["New day"]', s('FL-02b: late answer')],
      ['FL-06: failed save leaves nothing; retry makes one whole plan', (s('FL-06: first attempt').db ?? [1]).length === 0 && (s('FL-06: retry').db ?? []).length === 1, [s('FL-06: first attempt').db, s('FL-06: retry').db]],
      ['FL-06: lost answer + retry makes one plan; a deliberate add makes another', (s('FL-06b: retry').db ?? []).length === 1 && s('Second deliberate add').db === 2, s('Second deliberate add')],
      ['No page errors', r.errors.length === 0, r.errors],
    ];
  },
  plans2: () => {
    const r = json(run('phase3-more.cjs', ['gate']));
    const s = n => step(r, n);
    return [
      ['Invalid prescriptions refused, nothing written', s('Invalid prescriptions').rowsWritten === 0 && s('Edit to min 15').saved === '2x8-12', s('Invalid prescriptions')],
      ['A failed Undo says so and keeps Undo; the retry restores', s('Undo while saving fails').undoStillOffered === 1 && s('Undo while saving fails').planRow === 'Hack Squat' && s('Undo again').planRow === 'Leg Press', [s('Undo while saving fails'), s('Undo again')]],
      ['Two tabs switching at once: exactly one current plan', s('Two tabs switch').current === 1, s('Two tabs switch')],
      ['Onboarding: lost answer, reload, leaving mid-save: one plan each time', s('Onboarding: saved but answer lost').plansAdded === 1 && s('Onboarding: reload').plansAdded === 1 && s('Onboarding: left mid-request').plansAdded === 1, [s('Onboarding: saved'), s('Onboarding: reload'), s('Onboarding: left')]],
      ['Train picker ignores a late answer for a plan left behind', /Day uA \| Plan uA/.test(s('Train: picked').screen ?? ''), s('Train: picked')],
      ['No page errors', r.errors.length === 0, r.errors],
    ];
  },
  history: () => {
    const r = json(run('phase4-history.cjs', ['gate']));
    const s = n => step(r, n);
    const home = s('Home'), train = s('Train: targets'), prog = s('Progress'), hist = s('History'), exp = s('Export'), down = s('Train with history unreadable');
    return [
      ['FL-03: Home and Train both build on the newest of 1,001 logs (205 -> 210)', /Last 205×10/.test(home.bench ?? '') && /Target 210×8,8,8/.test(home.bench ?? '') && /^210 lb × 8, 8, 8/.test(train.bench ?? ''), { home: home.bench, train: train.bench }],
      ['FL-03: reads are bounded per exercise, newest first', (home.exerciseLogReads ?? []).length > 0 && home.exerciseLogReads.every(x => /limit=40 order=workout_sessions\(completed_at\)\.desc/.test(x)), home.exerciseLogReads],
      ['FL-04: more assistance is never a record', /Best 40 lb assist × 8/.test(prog.pullup ?? '') && /assist/.test(train.pullup ?? ''), prog.pullup],
      ['FL-12: a plank reads in seconds', /40 s/.test(prog.plank ?? '') && /^Hold /.test(train.plank ?? ''), prog.plank],
      ['FL-07: Progress reads past the first 500 workouts', (prog.sessionPages ?? []).length >= 2, prog.sessionPages],
      ['FL-13: older workouts can be opened; a failed page says so', hist.afterShowOlder === 40 && !!hist.failedMessage, hist],
      ['FL-09: an export missing a part is marked incomplete', exp.file?.complete === false && (exp.file?.missing ?? []).includes('training_preferences') && /INCOMPLETE/.test(exp.shown ?? ''), exp],
      ['Unreadable history is never "first time"', !!down.banner && down.saysFirstTime === false, down],
      ['No page errors', r.errors.length === 0, r.errors],
    ];
  },
  guidance: () => {
    const r = json(run('phase5-guidance.cjs', ['gate']));
    const s = n => step(r, n);
    const grid = r.steps.filter(x => x.step.startsWith('Grid:'));
    const notPicked = grid.find(x => x.step.includes('not picked')) ?? {}, answered = grid.find(x => x.step.includes('answered')) ?? {}, skipped = grid.find(x => x.step.includes('skipped')) ?? {};
    return [
      ['FL-17: loading and failed reads are not "no plan"', /Loading your plans/.test(s('Plan page while').shows ?? '') && /Couldn't load your plans/.test(s('Plan page when').shows ?? '') && /Couldn't load your plans/.test(s('Train when').shows ?? ''), [s('Plan page while').shows, s('Plan page when').shows, s('Train when').shows]],
      ['FL-17: "1 set"', /1 set ×/.test(s('Plan: one-set').line ?? ''), s('Plan: one-set').line],
      ['FL-14: setup instructions for the first machine', !!s('How to do it').setup && !!s('How to do it').rep, s('How to do it')],
      ['FL-15: starting a workout counts nothing as asked', Object.keys(s('Started, nothing finished').effortAsked ?? { x: 1 }).length === 0, s('Started, nothing finished')],
      ['FL-15: not-picked never asks; manual answer and change saved', notPicked.proactiveQuestion === false && /: easy$/.test((notPicked.changed ?? []).join()), notPicked],
      ['FL-15: picked question counts as asked once shown; skip kept apart from the answer', answered.questionShown === true && (answered.askedAfterShown ?? []).length === 1 && skipped.questionShown === true && !!skipped.skips && (skipped.effortsAfterSkip ?? []).some(x => x.endsWith(': -')), { answered, skipped }],
      ['FL-16: a paused timer survives its old end time', /^PAUSED/.test(s('Paused timer').shownAfter ?? ''), s('Paused timer')],
      ['"+ Add set" is at least 44 px tall', (s('"+ Add set"').height ?? 0) >= 44, s('"+ Add set"')],
      ['No sideways scrolling at 320 px and in landscape', r.steps.filter(x => x.step.startsWith('Train at')).every(x => x.horizontalOverflow === false), r.steps.filter(x => x.step.startsWith('Train at'))],
      ['Focus mode check-in works', s('Focus mode').questionShown === true, s('Focus mode')],
      ['No page errors', r.errors.length === 0, r.errors],
    ];
  },
};

SCENARIOS.ux = () => {
  const r = json(run('ux-logging.cjs', ['gate']));
  const st = name => r.steps.find(x => x.step.startsWith(name)) ?? {};
  const confirms = r.steps.filter(x => x.step.startsWith('Confirm at '));
  const a11y = st('axe:').results ?? [];
  const synced = st('Reconnected').serverSets ?? [];
  const errs = r.steps.flatMap(x => x.errors ?? []);
  return [
    ['UX-17: Yes at 0, 100, 300, 599, 600, 900 ms after Done logs exactly once, and survives a reload', confirms.length === 6 && confirms.every(c => c.rowLogged && c.savedSets === 1 && c.afterReload), confirms.map(c => [c.yesTappedAt, c.rowLogged, c.savedSets])],
    ['UX-17: three fast taps on Yes log one set and never undo it', st('Yes tapped three times').rowLogged === true && st('Yes tapped three times').savedSets === 1, st('Yes tapped three times')],
    ['UX-17: a fast double tap on ✓ is not consent; Change logs nothing', st('✓ tapped twice').promptOpen === true && st('✓ tapped twice').rowLogged === false && st('Change closes').promptOpen === false && st('Change closes').savedSets === 1, [st('✓ tapped twice'), st('Change closes')]],
    ['UX-01: Finish while the set is being acknowledged waits and finishes', st('Finish tapped while').finished === true && st('Finish tapped while').after?.summary === true && st('Finish tapped while').savedSets === 1, st('Finish tapped while')],
    ['UX-01: slower than Finish waits: warning, then it clears without another tap', (st('Acknowledgement slower').blocked ?? []).some(t => t.startsWith('Not finished yet')) && !(st('Acknowledgement slower').clearedWithoutTap ?? ['Not finished yet']).some(t => t.startsWith('Not finished yet')) && st('Acknowledgement slower').savedSets === 1, st('Acknowledgement slower')],
    ['UX-01: a rejected set keeps Retry; nothing is finished until it is saved', st('Server rejects').retryButtons > 0 && st('Server rejects').savedSets === 1 && st('Server rejects').finished === false, st('Server rejects')],
    ['UX-01: Focus offline never says "saved" for a set only on the device, before or after a refresh', /on this device/.test(st('Focus, offline').exerciseMessage ?? '') && st('Focus, offline').saysAllSavedForExercise === false && /on this device/.test(st('After refresh').exerciseMessage ?? '') && st('After refresh').serverSets === 0, [st('Focus, offline'), st('After refresh')]],
    ['UX-02: a saved set can be edited from Focus; Cancel keeps the original', st('Focus: saved set has an edit control').editButtons >= 1 && /90×4/.test(st('Edit, then Cancel').chip ?? '') && JSON.stringify(st('Edit, then Cancel').queuedReps) === '[4]', st('Edit, then Cancel')],
    ['UX-02: the correction saves offline (double tap = one save) with the rest timer still running', /90×3/.test(st('Edit to 90 × 3').chip ?? '') && st('Edit to 90 × 3').timerKeptRunning === true && /90×3/.test(st('After refresh').chip ?? ''), [st('Edit to 90 × 3'), st('After refresh').chip]],
    ['UX-02: after reconnecting, one set: 90 × 3, RIR and type kept; History shows it once', synced.length === 1 && synced[0].reps === 3 && synced[0].weight === 90 && synced[0].rir === 2 && synced[0].type === 'drop' && st('History after').mentions90x3 === 1 && st('History after').mentions90x4 === 1, { synced, history: st('History after') }],
    ['UX-03: no nested controls in the progress bar (axe) in Standard/Focus × Deload off/on', a11y.length === 4 && a11y.every(x => x.violations.length === 0 && x.state.progressbar?.interactiveInside === 0 && x.state.progressbar?.text), a11y.map(x => x.violations)],
    ['UX-03: Focus mode and Deload are switches with a name and state, outside the bar', a11y.every(x => x.state.focus?.role === 'switch' && x.state.focus?.name === 'Focus mode' && x.state.focus?.checked === String(x.focusOn) && x.state.deload?.role === 'switch' && x.state.deload?.name === 'Deload' && x.state.deload?.checked === String(x.deloadOn) && !x.state.focus.insideProgressbar && !x.state.deload.insideProgressbar), a11y.map(x => [x.state.focus, x.state.deload])],
    ['UX-03: both switches work from the keyboard (Space, Enter)', st('Keyboard toggles').Focus?.toggled === true && st('Keyboard toggles').Deload?.toggled === true, st('Keyboard toggles')],
    ['No page errors', !r.error && errs.length === 0, r.error ?? errs],
  ];
};

SCENARIOS.r01 = () => {
  const r = json(run('r01-finish.cjs', ['gate']));
  const st = name => r.steps.find(x => x.step.startsWith(name)) ?? {};
  const d = st('Set logged while'), c = st('Saved set corrected'), k = st('Cancel at the prompt'), t = st('Rejected save'), q = st('Logging paused'), f = st('Closing fails'), pl = st('Plain Finish');
  const errs = r.steps.flatMap(x => x.errors ?? []);
  return [
    ['R-01: a set logged while Finish waits is in the prompt (1 skipped), the summary (2 sets, 1,050 lb), the record and History', d.acceptedDuringWait === true && JSON.stringify(d.prompts) === JSON.stringify(['1 set not checked off will be skipped. Finish workout?']) && d.summary?.sets === 2 && d.summary?.totalLifted === '1,050' && d.db?.finished && d.db?.sets?.length === 2 && d.db?.volume === 1050 && d.history?.['90 lb × 5'] === 1 && d.history?.['60 lb × 10'] === 2, d],
    ['R-01: a set corrected while Finish waits: summary, record and History agree (3 sets, 1,410 lb)', c.corrected === true && c.summary?.sets === 3 && c.summary?.totalLifted === '1,410' && c.db?.volume === 1410 && c.history?.['90 lb × 3'] === 1 && c.history?.['90 lb × 5'] === 0, c],
    ['R-01: Cancel at the prompt keeps every set and an editable workout; Finish later counts all', k.afterCancel?.summary === null && k.afterCancel?.editable === true && k.afterCancel?.db?.sets?.length === 2 && !k.afterCancel?.db?.finished && k.summary?.sets === 3 && k.db?.volume === 1590, k],
    ['R-01: a rejected save holds Finish; Retry, then Finish works', t.held?.finished === false && /could not be saved/.test(t.held?.warning ?? '') && t.summary?.sets === 1 && t.db?.sets?.length === 1, t],
    ['R-01: after confirming, logging visibly pauses until the workout is closed; nothing lands after the count', q.during?.finishLabel === 'Finishing…' && q.during?.notice === true && q.during?.couldTapLog === false && q.during?.inert === true && q.summary?.sets === 1 && q.db?.sets?.length === 1, q],
    ['R-01: if closing fails, editing comes back and Finish again counts the new set', f.failed?.error === true && f.failed?.rowEditable === true && f.failed?.finished === false && f.summary?.sets === 2 && f.summary?.totalLifted === '1,050' && f.db?.volume === 1050, f],
    ['R-01: undo the only set during Saving…: the discard prompt, not a skip prompt; Cancel returns to an editable workout that finishes normally', (() => { const u = st('Undo during Saving…, then Cancel'); return JSON.stringify(u.after?.prompts) === JSON.stringify(['No sets are logged. Discard this workout?']) && u.after?.summary === null && u.after?.stored?.workout === 'open' && u.after?.stored?.sets === 0 && u.after?.editable === true && u.thenFinish?.summary?.sets === 1 && u.thenFinish?.summary?.totalLifted === '600' && u.thenFinish?.stored?.workout === 'finished' && u.history?.workouts === 2; })(), st('Undo during Saving…, then Cancel')],
    ['R-01: undo the only set during Saving…, then Discard: no summary, no stored workout, nothing new in History', (() => { const u = st('Undo during Saving…, then Discard'); return JSON.stringify(u.after?.prompts) === JSON.stringify(['No sets are logged. Discard this workout?']) && u.after?.summary === null && u.after?.stored?.workout === 'none' && u.after?.startScreen === true && u.history?.workouts === 1; })(), st('Undo during Saving…, then Discard')],
    ['R-01: Discard is disabled during Saving… and Finishing…; the workout finishes with its sets and shows in History', (() => { const x = st('Discard tapped during Finishing…'), y = st('Discard while Saving…'); return x.during?.finishLabel === 'Finishing…' && x.during?.discardEnabled === false && x.discardTapped === false && x.prompts?.length === 1 && x.summary?.sets === 1 && x.stored?.workout === 'finished' && x.stored?.sets === 1 && x.history?.workouts === 2 && x.history?.mentions90x5 === 1 && y.discardEnabled === false && y.summary?.sets === 2 && y.summary?.totalLifted === '1,050' && y.stored?.workout === 'finished'; })(), [st('Discard tapped during Finishing…'), st('Discard while Saving…')]],
    ['R-01: Finish is disabled while discarding; the workout is gone and no summary shows', (() => { const x = st('Finish tapped while discarding'); return x.during?.discardLabel === 'Discarding…' && x.during?.finishEnabled === false && x.prompts?.length === 1 && x.summary === null && x.stored?.workout === 'none' && x.startScreen === true && x.history?.workouts === 1; })(), st('Finish tapped while discarding')],
    ['R-01: if closing fails, editing and Discard come back; Discard then removes the workout', (() => { const x = st('Closing fails, then Discard'); return x.failed?.error === true && x.failed?.discardEnabled === true && x.failed?.editable === true && x.failed?.stored?.workout === 'open' && x.summary === null && x.stored?.workout === 'none' && x.startScreen === true && x.history?.workouts === 1; })(), st('Closing fails, then Discard')],
    ['Volume: legacy-only workout, ordinary Finish: 3 sets and 1,540 lb in the summary; History after reload agrees', (() => { const x = st('Legacy-only workout, ordinary Finish'); return x.shown?.alsoSaved === true && x.summary?.sets === 3 && x.summary?.totalLifted === '1,540' && x.stored?.workout === 'finished' && x.stored?.sets === 3 && x.history?.['80 lb × 5'] === 1 && x.history?.volume1540 === true; })(), st('Legacy-only workout, ordinary Finish')],
    ['Volume: legacy sets plus one newer set undone during Saving…: finishes (not empty), 3 sets and 1,540 lb; History agrees', (() => { const x = st('Legacy-only workout, undo'); return x.summary?.sets === 3 && x.summary?.totalLifted === '1,540' && x.stored?.workout === 'finished' && x.stored?.sets === 3 && x.history?.['90 lb × 5'] === 0 && x.history?.volume1540 === true && !(x.prompts ?? []).some(m => /No sets are logged/.test(m)); })(), st('Legacy-only workout, undo')],
    ['Volume: removed assisted pull-up (40 lb assistance × 8): 1 set, 0 lb lifted; History after reload shows the assistance', (() => { const x = st('Removed from plan: assisted pull-up'); return x.alsoSaved === true && x.summary?.sets === 1 && x.summary?.totalLifted === '0' && x.stored?.workout === 'finished' && x.stored?.sets === 1 && x.history?.assist === true; })(), st('Removed from plan: assisted pull-up')],
    ['Volume: removed assisted pull-up plus removed weighted cable row (60 × 10): 2 sets, 600 lb; History lists both', (() => { const x = st('Removed from plan: assisted pull-up and weighted'); return x.summary?.sets === 2 && x.summary?.totalLifted === '600' && x.stored?.sets === 2 && x.history?.assist === true && x.history?.row === 2; })(), st('Removed from plan: assisted pull-up and weighted')],
    ['#6: older (legacy) and newer sets for the same lift: 1 exercise, 4 sets, 1,990 lb; History lists both after reload', (() => { const x = st('Older and newer sets for the same lift'); return x.summary?.exercises === 1 && x.summary?.sets === 4 && x.summary?.totalLifted === '1,990' && x.stored?.sets === 4 && x.history?.['90 lb × 5'] === 1 && x.history?.['80 lb × 5'] === 1; })(), st('Older and newer sets for the same lift')],
    ['#7: undo the only set in a block: History after reload shows one entry for the workout, no "No sets logged", no ↓', (() => { const x = st('Undo the only set in a block'); return x.summary?.exercises === 1 && x.summary?.sets === 3 && x.summary?.totalLifted === '1,540' && x.historyCard?.entries === 1 && x.historyCard?.noSetsLogged === false && !(x.historyCard?.arrows ?? ['↓']).includes('↓') && x.historyCard?.sets === '3'; })(), st('Undo the only set in a block')],
    ['#8: type lookup fails: the workout finishes, the 40 lb assist × 8 set is kept, "Total lifted unavailable" (never 320 lb); History after reload shows the set', (() => { const x = st('Type lookup fails: assisted pull-up'); return x.stored?.workout === 'finished' && x.stored?.sets === 1 && x.summary?.sets === 1 && x.summary?.totalUnavailable === true && x.summary?.totalLifted === null && x.summary?.mentions320 === false && x.history?.assist === true; })(), st('Type lookup fails: assisted pull-up')],
    ['#8: type lookup fails with a weighted lift too: still "unavailable", both sets kept and in History', (() => { const x = st('Type lookup fails: assisted pull-up and weighted'); return x.stored?.sets === 2 && x.summary?.sets === 2 && x.summary?.totalUnavailable === true && x.history?.assist === true && x.history?.row === 2; })(), st('Type lookup fails: assisted pull-up and weighted')],
    ['#8: lookup fails at load but works when Finish retries: exact totals (0 lb; 600 lb with the cable row)', (() => { const a = st('Type lookup fails at load, works at Finish: assisted pull-up'), b2 = st('Type lookup fails at load, works at Finish: assisted pull-up and weighted'); return a.summary?.sets === 1 && a.summary?.totalLifted === '0' && !a.summary?.totalUnavailable && b2.summary?.sets === 2 && b2.summary?.totalLifted === '600' && !b2.summary?.totalUnavailable; })(), [st('Type lookup fails at load, works at Finish: assisted pull-up'), st('Type lookup fails at load, works at Finish: assisted pull-up and weighted')]],
    ['#8: type recovers at Finish: 40 lb assist × 8 is no record (best is 20, not 60); 0 lb lifted; set kept and in History', (() => { const x = st('Pull-up record, today 40 lb assist × 8, type lookup fails'); return x.summary?.recordLines?.length === 0 && x.summary?.totalLifted === '0' && x.stored?.sets === 1 && x.history?.today === true; })(), st('Pull-up record, today 40 lb assist × 8, type lookup fails')],
    ['#8: type recovers at Finish: 10 lb assist × 8 is a record against the real best, 20 lb assist × 8', (() => { const x = st('Pull-up record, today 10 lb assist × 8, type lookup fails'); return JSON.stringify(x.summary?.recordLines) === JSON.stringify(['Assisted Pull-up: 10 lb assist × 8 | best was 20 lb assist × 8']) && x.summary?.totalLifted === '0' && x.history?.today === true; })(), st('Pull-up record, today 10 lb assist × 8, type lookup fails')],
    ['#8: with the lookup working, the same two cases: no record for 40; a record for 10 against 20', (() => { const a = st('Pull-up record, today 40 lb assist × 8, type lookup works'), b2 = st('Pull-up record, today 10 lb assist × 8, type lookup works'); return a.summary?.recordLines?.length === 0 && JSON.stringify(b2.summary?.recordLines) === JSON.stringify(['Assisted Pull-up: 10 lb assist × 8 | best was 20 lb assist × 8']); })(), [st('Pull-up record, today 40 lb assist × 8, type lookup works'), st('Pull-up record, today 10 lb assist × 8, type lookup works')]],
    ['R-01: ordinary Finish: one tap, no prompt, 3 sets, 1,590 lb', pl.prompts?.length === 0 && pl.summary?.sets === 3 && pl.summary?.totalLifted === '1,590' && pl.db?.volume === 1590, pl],
    ['No page errors', !r.error && errs.length === 0, r.error ?? errs],
  ];
};

const pick = process.argv.slice(2);
let failed = 0; const lines = [];
for (const [name, fn] of Object.entries(SCENARIOS)) {
  if (pick.length && !pick.includes(name)) continue;
  let checks;
  try { checks = fn(); } catch (e) { checks = [[`${name}: scenario ran`, false, String(e.message).slice(0, 400)]]; }
  for (const [label, ok, detail] of checks) {
    if (!ok) failed++;
    lines.push(`${ok ? 'PASS' : 'FAIL'}  [${name}] ${label}${ok ? '' : `\n        ${JSON.stringify(detail)?.slice(0, 1500)}`}`);
    console.log(lines.at(-1));
  }
}
const total = lines.length;
console.log(`\n${total - failed}/${total} UI integration checks passed`);
if (process.env.GITHUB_STEP_SUMMARY) require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### UI integration (stand-in database, Chromium)\n\n${total - failed}/${total} passed\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
process.exit(failed ? 1 : 0);
