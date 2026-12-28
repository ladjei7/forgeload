// UI integration gate: runs every browser scenario against the stand-in database and checks the results that
// matter. Exit code 0 only if every check passes. Needs pgmock.cjs on :54321 and `next start -p 3100` (a build made
// with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321). Used by CI (.github/workflows/ci.yml); runs locally too:
//   node tests/e2e/gate.cjs [scenario ...]
const { execFileSync } = require('child_process');
const path = require('path');

const run = (file, args = [], timeout = 600000) => {
  const out = execFileSync(process.execPath, [path.join(__dirname, file), ...args], { encoding: 'utf8', timeout, maxBuffer: 64 << 20 });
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
      ['FL-03: reads are bounded per exercise, newest first', (home.exerciseLogReads ?? []).length > 0 && home.exerciseLogReads.every(x => /^limit=(40|6) order=workout_sessions\(completed_at\)\.desc,/.test(x)) && home.exerciseLogReads.some(x => /^limit=40 /.test(x)), home.exerciseLogReads], // 6: this workout's own newest logs, asked for only when 40 from elsewhere crowd them out (SCI-02)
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

// The UI/UX audit close-out (UX-04 to UX-16). UX-01/02/03/17 are checked by the `ux` scenario.
SCENARIOS.uxaudit = () => {
  const r = json(run('ux-audit.cjs', ['gate'], 1500000));
  const st = name => r.steps.find(x => x.step.startsWith(name)) ?? {};
  const all = name => r.steps.filter(x => x.step.startsWith(name));
  const errs = [...r.steps.flatMap(x => x.errors ?? []), ...r.steps.filter(x => x.error).map(x => `${x.step}: ${x.error}`)];
  const w = all('UX-04'), g5 = st('UX-05'), wk = v => st(`UX-06 week${v ? '-' + v : ''}`), s7 = st('UX-07'), s8 = st('UX-08'), s9 = st('UX-09'), s10 = st('UX-10'), s11 = st('UX-11');
  const rt = st('UX-09 failed search'), gd = st('UX-14 distance_duration');
  const dark = st('UX-12 dark'), light = st('UX-12 light'), s13 = st('UX-13').steps ?? [], s14 = st('UX-14'), s15 = st('UX-15'), s16 = st('UX-16');
  const fits = x => x.home?.count === 0 && !x.home?.sideways && x.plan?.count === 0 && !x.plan?.sideways && Object.values(x.weekdays ?? {}).every(v => v === 'fits') && Object.values(x.actions ?? {}).every(v => v === 'fits');
  const cue = g5.sameFirstCue ?? {};
  const weekly = v => /weekly schedule/.test(wk(v).weekCard ?? '') && !/follows a rotation/.test(wk(v).weekCard ?? '');
  return [
    ['UX-04: Home, Plan and the tab bar fit at 320, 375 and 390 px, default and 200% text; every weekday and day action is on screen', w.length === 6 && w.every(fits), w.map(x => [x.step, x.home?.offenders, x.plan?.offenders, x.weekdays, x.actions])],
    ['UX-05: Leg Press shows the same written cues (Set up, Each rep, Watch for) in Library, Plan and Train', ['library', 'plan', 'train'].every(k => g5[k]?.setup && g5[k]?.eachRep && g5[k]?.watch) && cue.library && cue.library === cue.plan && cue.plan === cue.train, g5],
    ['UX-05: a custom lift with no instructions gets an honest fallback; the video link says it is a YouTube search', !!g5.customLibrary?.fallback && !g5.customLibrary?.setup && ['library', 'plan', 'train', 'customLibrary'].every(k => /Search YouTube/.test(g5[k]?.videoLabel ?? '')), g5],
    ['UX-06: rotation, rest, planned, missed and in-progress Home cards agree with the schedule mode; Resume stays one tap', /rotation/.test(wk('').hero ?? '') && /follows a rotation/.test(wk('').weekCard ?? '') && /Rest day today/.test(wk('rest').hero ?? '') && /Review & train anyway/.test(wk('rest').hero ?? '') && /Planned for today/.test(wk('planned').hero ?? '') && /Review & start/.test(wk('planned').hero ?? '') && /You planned Control B for Wednesday/.test(wk('missed').prompt ?? '') && /Resume workout/.test(wk('active').hero ?? '') && ['rest', 'planned', 'missed', 'active'].every(weekly), ['', 'rest', 'planned', 'missed', 'active'].map(v => [v, wk(v).hero?.slice(0, 80), wk(v).prompt, wk(v).weekCard?.slice(0, 120)])],
    ['UX-07: three workouts on two days this week read "3 workouts on 2 days"; two days marked trained', /3 workouts on 2 days/.test(s7.card ?? '') && s7.dotsDone === 2, s7],
    ['UX-08: + New plan is in the page header; one picker while replacing, named for its action and day; focus returns to the row; sections fold', s8.create?.text === '+ New plan' && s8.create?.y < 200 && s8.pickersWhileReplacing?.length === 1 && /replace .* in /i.test(s8.pickersWhileReplacing[0]) && /ForgeLoad QA Cable Row/.test(s8.focusAfterSave ?? '') && (s8.expandable ?? []).some(t => /^Schedule/.test(t)) && (s8.expandable ?? []).some(t => /Change your plan/.test(t)), s8],
    ['UX-09: a pending search shows Searching… (no create offer); late answers for an old query never show; create only for a settled empty search', s9.plan?.pending === 'Searching…' && /Leg Press/.test(s9.plan?.settled ?? '') && /Leg Press Calf Raise/.test(s9.plan?.outOfOrderMid ?? '') && !/Plank/.test((s9.plan?.outOfOrderMid ?? '') + (s9.plan?.outOfOrderLate ?? '')) && !/Add "/.test(s9.plan?.outOfOrderMid ?? '') && s9.plan?.emptyPending === false && s9.plan?.emptySettled === true && s9.library?.pending?.plankShown === 0 && /Searching/.test(s9.library?.pending?.text ?? '') && s9.library?.settledLegPressItems >= 1, s9],
    ['UX-10: a workout resumed after 20 h 26 min shows "20 h 26 min" and a note in Train; the summary repeats it with the scope of its total (5 sets, 2,530 lb, 2 earlier sets)', s10.resume?.shown === 1 && s10.resume?.landedOn === '/log' && s10.resume?.elapsedShown === '20 h 26 min' && /open for 20 h 26 min/.test(s10.resume?.trainNote ?? '') && s10.time === '20 h 26 min' && /open for 20 h 26 min/.test(s10.longNote ?? '') && s10.sets === 5 && s10.total === '2,530' && /2 earlier sets/.test(s10.scopeNote ?? '') && s10.stored?.finished && s10.stored?.sets === 5 && s10.stored?.volume === 2530 && (s10.prompts ?? []).length === 0, s10],
    ['UX-11: the headline counts comparable lifts out of all lifts; each badge names what improved and adds up', /^2 of your 4 lifts have more than one workout to compare, and both are better/.test(s11.headline ?? '') && /Best 100 lb × 12/.test(s11.legPressRow ?? '') && /Working weight 90 → 130 lb/.test(s11.legPressRow ?? '') && /Best set \+10 lb/.test(s11.legPressRow ?? '') && (s11.lifts ?? []).some(l => /First 80 lb × 6 · Best 90 lb × 3 Best set \+10 lb/.test(l)), s11],
    ['UX-11: same-day workouts are told apart by time (table, chart, records), and records name their type', (s11.cableRows ?? []).length === 2 && /Dec 12, 6:00 PM/.test(s11.cableRows[0]) && /Dec 12, 10:00 AM/.test(s11.cableRows[1]) && /Strength record/.test(s11.cableRows[0]) && /10:00 AM/.test(s11.chartLeft ?? '') && /6:00 PM/.test(s11.chartRight ?? '') && /New strength record/.test(s11.chartRight ?? '') && /Strength record · was 80 lb × 6/.test(s11.records ?? ''), s11],
    ['UX-12: every small positive badge is at least 4.5:1 against its real background, dark and light; axe finds no contrast issue', dark.badges?.length > 0 && light.badges?.length > 0 && dark.min >= 4.5 && light.min >= 4.5 && !(dark.axeContrast ?? [1]).length && !(light.axeContrast ?? [1]).length, [dark, light]],
    ['UX-13: "Step n of 7" is visible and announced (progressbar 1-7) on every question; no ARIA errors', s13.filter(x => x.i <= 7).length === 7 && s13.filter(x => x.i <= 7).every(x => x.position?.visible === `Step ${x.i} of 7` && x.position?.progressbar?.now === String(x.i) && x.position?.progressbar?.max === '7') && s13.filter(x => x.axe).every(x => x.axe.length === 0), s13.map(x => [x.i, x.position, x.axe])],
    ['UX-13: single choices move on when tapped; the multi-select says to tap Continue; the injury step has a clear skip that moves on', [2, 3, 5, 6].every(i => /moves you on/.test(s13[i - 1]?.instruction ?? '')) && /tap Continue/.test(s13[3]?.instruction ?? '') && s13[6]?.skipText === 'No injuries, skip' && !!s13[7]?.afterSkip && s13[7].afterSkip !== s13[6]?.h1, s13.map(x => [x.i, x.instruction ?? x.afterSkip, x.skipText])],
    ['UX-14: custom timed and assisted lifts: stored as such, logged in seconds / as assistance, never added as weight', (s14.trackingOptions ?? []).some(o => /Timed hold/.test(o)) && (s14.trackingOptions ?? []).some(o => /Assisted reps/.test(o)) && s14.stored?.['Wall Sit Custom']?.tracking === 'duration' && s14.stored?.['Band Pull-up Custom']?.tracking === 'assisted_reps' && (s14.weightMeansShown?.timed ?? [1]).length === 0 && s14.train?.['Wall Sit Custom']?.sec === true && s14.train?.['Band Pull-up Custom']?.assist === true && /No total lifted/.test(s14.summaryTotal ?? ''), s14],
    ['UX-14: next targets move the right way (harder hold; 5 lb less assistance); History, Progress and the CSV keep the units', /45s/.test(s14.nextTime?.['Wall Sit Custom'] ?? '') && /35 lb assist × 8/.test(s14.nextTime?.['Band Pull-up Custom'] ?? '') && /less assistance/.test(s14.nextTime?.['Band Pull-up Custom'] ?? '') && /Last time: 40 assist × 10/.test(s14.nextTime?.['Band Pull-up Custom'] ?? '') && /45 s/.test(s14.history?.wallSit ?? '') && /40 lb assist × 10/.test(s14.history?.pullup ?? '') && /45 s/.test(s14.progress?.wallSit ?? '') && /40 lb assist × 10/.test(s14.progress?.pullup ?? '') && s14.csv?.wallSit?.[0]?.reps_measure === 'seconds' && s14.csv?.pullup?.[0]?.weight_meaning === 'assistance', s14],
    ['UX-15: Home says "Review & start" and creates nothing; Train\'s Start creates one workout; Resume stays', s15.homeAction === 'Review & start' && s15.sessionsCreatedByHomeTap === 0 && s15.trainStartButtons === 1 && s15.sessionsCreatedByTrainStart === 1 && s15.resumeOnHome === 1, s15],
    ['UX-16: Library keeps its search and filter after a tab round trip and has Clear; back links follow the caller', s16.libraryAfterTabTrip?.query === 'leg' && !!s16.libraryAfterTabTrip?.muscle && s16.libraryAfterTabTrip?.muscle === s16.libraryAfterTabTrip?.musclePicked && s16.libraryAfterTabTrip?.clear === 1 && s16.libraryBackLink?.fromNav === null && s16.libraryBackLink?.fromPlan === 'Back to Plan' && s16.historyBackLink?.fromHome === '← Home' && s16.historyBackLink?.fromHomeHref === '/' && s16.historyBackLink?.fromProgress === '← Progress', s16],
    ['UX-09: a failed "Leg Press" search offers Retry and never "Add as custom"; Retry finds the existing lift and adds it with no duplicate', rt.retryShown === 1 && rt.createWhileFailed === 0 && rt.createDuringRetry === 0 && rt.createAfterRetry === 0 && /^Leg Press Quads/.test(rt.afterRetry ?? '') && rt.added?.length === 1 && rt.added[0].exercise_id === 'ex-legpress' && rt.exercisesAfter === rt.exercisesBefore && rt.legPressRows === 1 && /^Search exercises to add/.test(rt.focusAfterRetry ?? ''), rt],
    ['UX-09: a successful empty search still offers "Add as custom"', rt.createForEmpty === 1, rt.createForEmpty],
    ['UX-14: a distance_duration exercise is explained and has no inputs or log buttons, before start, in Standard and in Focus', [gd.preview, gd.standard, gd.focus].every(x => /can't log distance and time yet/.test(x?.note ?? '') && x.inputs === 0 && x.logButtons === 0) && gd.standard?.swap === 1 && /Exercise 2 of 3/.test(gd.focusPosition ?? ''), gd],
    ['UX-14: the rest of that workout logs in both modes and finishes with no "not logged" warning; nothing is saved for the erg', gd.progressStandard === '3' && /Cable Row, block 2/.test(gd.focusOpensOn ?? '') && (gd.finishPrompts ?? [1]).length === 0 && gd.summary?.sets === '3' && gd.summary?.total === '2,050' && !!gd.stored?.finished && JSON.stringify(gd.stored.logs) === JSON.stringify([{ name: 'ForgeLoad QA Cable Row', sets: ['90x5'] }, { name: 'ForgeLoad QA Cable Row', sets: ['80x10', '80x10'] }]), gd],
    ['No page errors', !r.error && errs.length === 0, r.error ?? errs],
  ];
};

// Training-science corrections (SCI-01 to SCI-12): the finished plans, the saved rows, Home, Train, swaps and schedule.
SCENARIOS.sci = () => {
  const r = json(run('sci-training.cjs', ['gate'], 1200000)); const st = n => step(r, n), errs = r.steps.flatMap(x => [...(x.errors ?? []), ...(x.error ? [`${x.step}: ${x.error}`] : [])]);
  const prof = r.steps.filter(x => /^P\d\d /.test(x.step)), P = n => prof.find(x => x.step.startsWith(`P${String(n).padStart(2, '0')} `)) ?? {}, saved = n => (P(n).saved ?? []).join('\n');
  const crunch = st('SCI-01 crunch'), plank = st('SCI-01 a real plank'), own = st('SCI-01 own'), lost = st('SCI-01 library lookup'), j8 = r.steps.find(x => x.step === 'SCI-02 sci-jobs') ?? {}, j19 = st('SCI-02 sci-jobs19'), ar = st('SCI-03'), v10 = st('SCI-08 P10'), v1 = st('SCI-08 P01'), chg = st('SCI-08 3 to 4'), sug = st('SCI-11 suggestion'), rep = st('SCI-11 Plan'), tr = st('SCI-11 Train'), arm = st('SCI-06'), pri = st('SCI-09 priority'), q1 = st('SCI-09 review 1'), q2 = st('SCI-09 review 2'), q3 = st('SCI-09 review 3');
  return [
    ['SCI-12: 13 profiles answered by hand: the screen shows exactly what the tested builder made', prof.length === 13 && prof.every(x => x.matches === true), prof.filter(x => !x.matches).map(x => [x.step, x.error])],
    ['SCI-12: every saved plan keeps its sets and ranges, and every exercise is linked in the right unit', prof.length === 13 && prof.every(x => x.savedMatches && x.allLinkedRightUnit), prof.filter(x => !x.savedMatches || !x.allLinkedRightUnit).map(x => [x.step, x.saved])],
    ['SCI-01: P25 crunch is 10-15 reps in the plan, on Train, in the log and in the next target', (saved(25).match(/Cable Crunch 2x10-15/g) ?? []).length === 3 && /10-15 reps/.test(crunch.train ?? '') && /about 17 times/.test(crunch.why ?? '') && JSON.stringify(crunch.logged) === '[10,15]' && /Target 70×10,10/.test(crunch.home ?? '') && /70 lb × 10, 10/.test(crunch.next ?? ''), crunch],
    ['SCI-01: a plank stays seconds: linked, with a colliding custom "Plank", and when the library lookup fails', plank.onScreen?.[4] === true && /Hold 45s, 45s/.test(plank.next ?? '') && /85 s total/.test(plank.history ?? '') && own.linkedTo === null && /hold 30-60s/i.test(own.train ?? '') && (lost.linked ?? [1]).every(x => x === null) && /hold 30-60s/i.test(lost.train ?? ''), [plank, own, lost]],
    ['SCI-02: P08 Leg Press: 150×8,8,8 on the 8-12 day and 190×4,4,4 on the 4-6 day, on Home and Train, with the reason', /Target 150×8,8,8/.test(j8.homeA ?? '') && /150 lb × 8, 8, 8/.test(j8.trainA ?? '') && /Last time \(Dec 1\).*Dec 4 workout did this for 4-6 reps/.test(j8.why ?? '') && /Target 190×4,4,4/.test(j8.homeB ?? '') && /190 lb × 4, 4, 4/.test(j8.trainB ?? ''), j8],
    ['SCI-02: P19 overlapping ranges: neither day borrows the other day\'s weight', /100 lb × 6, 6, 6/.test(j19.trainA ?? '') && /70 lb × 10, 9, 9/.test(j19.trainB ?? '') && /Target 70×10,9,9/.test(j19.homeB ?? ''), j19],
    ['SCI-03: P15 says both calf raises were left out; never "no exercises needed changing"', /left out.*Standing Calf Raise \(Lower A and Lower B\)/.test(P(15).notes ?? '') && !/needed changing|nothing changed/.test(P(15).notes ?? ''), P(15).notes],
    ['SCI-03: P22 areas are shown and confirmed first: knees off, shoulders on, editable, kept after a reload', JSON.stringify(ar.first) === '["Shoulders"]' && /mentioned your knees.*so that's off/.test(ar.said ?? '') && JSON.stringify(ar.both) === JSON.stringify(ar.kept) && ar.kept?.length === 2 && /shoulders, knees/.test(ar.chip ?? '') && ar.unmatched?.[0]?.length === 0 && /couldn't match/.test(ar.unmatched?.[1] ?? '') && ar.offNote === false, ar],
    ['SCI-04: P28 and P01 have a leg curl in Full Body B and still three exercises a workout', [28, 1].every(n => /Full Body B: Lying Leg Curl 3x10-15 \/ Machine Chest Press 3x6-10 \/ Lat Pulldown 3x8-12/.test(saved(n)) && P(n).saved.every(d => d.split(' / ').length === 3)), [P(28).saved, P(1).saved]],
    ['SCI-05: P09 no leg extension for the deadlift and no heavy isolation; P26 stays on machines and cables', /Lower A: Hack Squat 4x4-6 \/ Leg Press 3x4-6 \/ Lying Leg Curl 3x10-15/.test(saved(9)) && /no hip hinge/.test(P(9).notes ?? '') && !/Dumbbell/.test(saved(26)) && /could add Lateral Raise/.test(P(26).notes ?? ''), [P(9).saved, P(26).saved]],
    ['SCI-06: P04 and P27 promise nothing they don\'t give; P04 offers a real trade that can be undone', /Arms: no extra sets/.test(P(4).notes ?? '') && /Legs and glutes: no extra sets/.test(P(27).notes ?? '') && /Make room: trade Seated Cable Row for Dumbbell Curl/.test(arm.offer ?? '') && arm.traded?.[1]?.at(-1)?.[0] === 'Dumbbell Curl' && /Arms: 4 more sets/.test(arm.says ?? '') && arm.back === 'Seated Cable Row', [P(4).notes, P(27).notes, arm]],
    ['SCI-08: P10 agrees on four or six days before saving, with the weekly sets of each', v10.four?.every(Boolean) && /About 80/.test(v10.four[1]) && /About 120/.test(v10.four[2]) && !!v10.six && v10.saved?.days === 6 && v10.saved?.visits === 4, v10],
    ['SCI-08: P01 is offered one weekly day, told what would never come up, and nothing is saved unasked', v1.one?.length === 1 && /Full Body B and Full Body C would never come up/.test(v1.warn ?? '') && v1.three?.length === 3 && v1.warn3 === 0 && v1.savedSchedule === 0 && /every 3 weeks/.test(v1.rotation ?? ''), v1],
    ['SCI-08: 3 to 4 to 2 days keeps both old plans and the log; the rotation goes on after a gap', chg.after1 === 'Full Body B' && chg.plans?.length === 3 && chg.plans.filter(x => /current/.test(x)).length === 1 && chg.logsKept === 1 && /1\.5 weeks/.test(chg.two ?? ''), chg],
    ['SCI-09: P24 lateral raise is 12-20, not 4-6; a priority lift goes first; assisted pull-ups are linked as assisted', /Shoulders & Arms: Overhead Press 4x4-6 \/ Dumbbell Lateral Raise 4x12-20/.test(saved(24)) && pri.now?.[0]?.[0] === 'Barbell Row' && pri.now?.[1]?.[0] === 'Assisted Pull-Up' && pri.saved?.[1] === 'assisted_reps', [P(24).saved, pri]],
    ['SCI-09 review 1: every priority lift offered goes first at 4-6; the moderate hamstring slot is explained, not offered', !(q1.offered ?? ['Dumbbell Romanian Deadlift']).includes('Dumbbell Romanian Deadlift') && Object.keys(q1.kept ?? {}).length === 5 && Object.values(q1.kept).every(Boolean) && /stays at moderate reps/.test(q1.why ?? '') && JSON.stringify(q1.hinge) === '["Dumbbell Romanian Deadlift",2,8,12]', q1],
    ['SCI-09 review 2: a Pull Up priority becomes Assisted Pull-Up when that is ticked, goes back when unticked, and is saved first', q2.on?.value === 'Assisted Pull-Up' && q2.on.first?.[1] === 'Assisted Pull-Up 3 4 6' && /takes over from Pull Up/.test(q2.on.says) && q2.off?.value === 'Pull Up' && q2.off.first?.[1] === 'Pull Up 3 4 6' && /^Assisted Pull-?\s?up 3x4-6$/i.test(q2.saved?.[1] ?? ''), q2],
    ['SCI-09 review 3: an arms trade explains the clash with the priority lift, leaves it alone, and replaces it only if the person says so', /would replace Seated Cable Row, your priority lift/.test(q3.ask?.[0] ?? '') && !/Seated Cable Row for/.test(q3.ask?.[1] ?? 'Seated Cable Row for') && /Seated Cable Row for/.test(q3.ask?.[2] ?? '') && q3.stays?.value === 'Seated Cable Row' && q3.stays.c[0] === 'Seated Cable Row' && q3.stays.c.includes('Cable Curl') && /stays where it is/.test(q3.stays.says) && q3.gone?.value === '' && !q3.gone.c.includes('Seated Cable Row') && /^Seated Cable Row 3x4-6/.test(q3.saved?.[1] ?? ''), q3],
    ['SCI-08: P24 picked PPL/Arnold: "Why this split" says which plan its reason is about', /You picked this one\. Our first pick for your answers was Push Pull Legs \(PPL\)\. Six days/.test(P(24).notes ?? ''), P(24).notes],
    ['SCI-11: the suggestion names both workouts and the lost hinge; Undo restores exercise, sets and range', /Changes Lower A and Lower B\..*your plan has no hip hinge/.test(sug.offer ?? '') && /Leg Extension/.test((sug.accepted ?? []).join()) && !!sug.before && JSON.stringify(sug.before) === JSON.stringify(sug.undone), sug],
    ['SCI-11: replacing a plank asks for a range in reps, saves it, and Undo brings back 30-60', JSON.stringify(rep.fields) === '["10","15"]' && rep.replaced?.[0] === 'r3 Cable Crunch 2x10-12' && rep.undone?.[0] === 'r3 Plank 2x30-60', rep],
    ['SCI-11: a swap for today changes today only, in the right unit, and survives a reload; a lasting one in Train can be undone', /10-15 reps/.test(tr.todayCard ?? '') && tr.planToday?.[0] === 'r3 Plank 2x30-60' && /10-15 reps/.test(tr.afterReload ?? '') && /still have a hip hinge in Lower B/.test(tr.lasting ?? '') && tr.planNow?.[0] === 'r1 Lying Leg Curl 3x6-10' && tr.undone?.[0] === 'r1 Romanian Deadlift 3x6-10' && tr.back === 1, tr],
    ['No page errors', !r.error && errs.length === 0, errs],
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
