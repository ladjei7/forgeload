// Stateful stand-in for Supabase (PostgREST + auth) for local end-to-end tests.
// Stores rows in memory, supports the select/embed/filter/upsert/patch/delete shapes Forgeload uses.
// GET /__dump returns the tables; POST /__reset?seed=NAME reseeds.
const http = require('http');
const { randomUUID } = require('crypto');
let UID = 'u1'; // current request's user (from the bearer token)
const ACCOUNTS = { 'a@test.dev': 'uA', 'b@test.dev': 'uB', 't@example.com': 'u1' };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwtFor = uid => 'x.' + b64({ sub: uid, exp: Math.floor(Date.now() / 1000) + 36000, role: 'authenticated' }) + '.y';
const uidFrom = h => { try { const t = (h || '').replace(/^Bearer /, ''); return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).sub || null; } catch { return null; } };
const pushCalls = [];
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 't@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
let db;
let failWrites = false;
// One-shot hooks for Phase 3: delay or fail the next N matching requests.
let delays = []; // { table, method, ms, times }
let fails = []; // { table, method, times }
const hook = (list, table, method) => {
  const x = list.find(d => d.times > 0 && d.table === table && (!d.method || d.method === method)); if (!x) return null;
  if (x.skip > 0) { x.skip--; return null; } // let the first N matches through untouched
  x.times--; return x;
};
const rpcCalls = [];
const now = () => new Date().toISOString();

function seed(name) {
  db = { workout_plans: [], workout_days: [], plan_exercises: [], workout_sessions: [], exercise_logs: [], exercise_sets: [], exercises: [],
    user_training_prefs: [], exercise_settings: [], user_events: [], user_exercise_prefs: [], plan_schedules: [], schedule_decisions: [], entitlements: [] };
  db.user_training_prefs.push({ user_id: 'u1', track_rir: true, ask_effort: true, unit: 'lb' });
  db.workout_plans.push({ id: 'p1', name: 'QA plan', is_active: true, created_at: '2026-01-01T00:00:00Z', user_id: 'u1' });
  const custom = { id: 'ex-cable', name: 'ForgeLoad QA Cable Row', user_id: 'u1', tracking_type: 'weight_reps', equipment: 'Cable', mechanic: 'compound', load_convention: null, instructions: null, muscle_group: 'Back', is_custom: true };
  db.exercises.push(custom);
  // A small built-in catalog (user_id null) for search, Library and guidance tests. No written instructions: the app's
  // own cues apply where it has them (Leg Press), and an honest fallback where it doesn't.
  for (const [id, n, m, e, t] of [['ex-legpress', 'Leg Press', 'Quads', 'Machine', 'weight_reps'], ['ex-lpcalf', 'Leg Press Calf Raise', 'Calves', 'Machine', 'weight_reps'],
    ['ex-sllp', 'Single-Leg Press', 'Quads', 'Machine', 'weight_reps'], ['ex-seated', 'Seated Cable Row', 'Back', 'Cable', 'weight_reps'], ['ex-plank', 'Plank', 'Core', 'Bodyweight', 'duration']])
    db.exercises.push({ id, name: n, user_id: null, tracking_type: t, equipment: e, mechanic: 'compound', load_convention: 'total', instructions: null, muscle_group: m, is_custom: false, aliases: [] });
  if (name === 'control') {
    db.workout_days.push({ id: 'd1', plan_id: 'p1', day_name: 'Control A', sort_order: 0, user_id: 'u1' });
    ['Leg Press', 'Machine Chest Press', 'Chest-Supported Machine Row'].forEach((n, i) => db.plan_exercises.push({ id: `pe${i + 1}`, workout_day_id: 'd1', exercise_name: n, exercise_id: null, target_sets: 3, rep_min: 8, rep_max: 12, sort_order: i, user_id: 'u1' }));
  } else {
    db.workout_days.push({ id: 'd1', plan_id: 'p1', day_name: 'QA – two prescriptions', sort_order: 0, user_id: 'u1' });
    db.plan_exercises.push({ id: 'pe1', workout_day_id: 'd1', exercise_name: custom.name, exercise_id: name === 'named' ? null : custom.id, target_sets: 1, rep_min: 4, rep_max: 6, sort_order: 0, user_id: 'u1' });
    db.plan_exercises.push({ id: 'pe2', workout_day_id: 'd1', exercise_name: custom.name, exercise_id: name === 'named' ? null : custom.id, target_sets: 2, rep_min: 8, rep_max: 12, sort_order: 1, user_id: 'u1' });
  }
  if (name === 'legacy' || name === 'legacy-single') {
    // A workout left open by the old version: one shared log for the lift, random id, no plan_exercise_id.
    if (name === 'legacy-single') db.plan_exercises = db.plan_exercises.filter(p => p.id === 'pe1');
    db.workout_sessions.push({ id: 'sess-legacy', workout_day_id: 'd1', session_date: '2026-12-10', started_at: '2026-12-10T08:52:16Z', completed_at: null, is_deload: false, day_name: 'QA – two prescriptions', user_id: 'u1', created_at: '2026-12-10T08:52:16Z', notes: null });
    db.exercise_logs.push({ id: 'aaaaaaaa-0000-4000-8000-000000000001', workout_session_id: 'sess-legacy', exercise_name: custom.name, exercise_id: custom.id, target_sets: 1, target_rep_min: 4, target_rep_max: 6, effort: null, user_id: 'u1' });
    const L = 'aaaaaaaa-0000-4000-8000-000000000001';
    db.exercise_sets.push({ id: 's-80', exercise_log_id: L, set_number: 1, reps: 5, weight: 80, rir: 1, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
    db.exercise_sets.push({ id: 's-60a', exercise_log_id: L, set_number: 1, reps: 10, weight: 60, rir: 2, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
    if (name === 'legacy') db.exercise_sets.push({ id: 's-60b', exercise_log_id: L, set_number: 2, reps: 9, weight: 60, rir: 2, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  }
}
// UX logging (UX-01/02/03/17): the FL-01 layout (one lift in two blocks) after one finished workout, so both blocks
// have targets: block 1 (1 x 4-6) last did 90 x 4 -> target 90 x 5; block 2 (2 x 8-12) last did 60 x 10, 9 -> 60 x 10, 10.
function seedUx() {
  seed('fl01');
  db.workout_sessions.push({ id: 'sess-past', workout_day_id: 'd1', session_date: '2026-12-08', started_at: '2026-12-08T17:00:00Z', completed_at: '2026-12-08T17:50:00Z', is_deload: false, day_name: 'QA – two prescriptions', user_id: 'u1', created_at: '2026-12-08T17:00:00Z' });
  const L1 = 'bbbbbbbb-0000-4000-8000-000000000001', L2 = 'bbbbbbbb-0000-4000-8000-000000000002';
  db.exercise_logs.push({ id: L1, workout_session_id: 'sess-past', exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable', plan_exercise_id: 'pe1', sort_order: 0, target_sets: 1, target_rep_min: 4, target_rep_max: 6, effort: null, user_id: 'u1' });
  db.exercise_logs.push({ id: L2, workout_session_id: 'sess-past', exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable', plan_exercise_id: 'pe2', sort_order: 1, target_sets: 2, target_rep_min: 8, target_rep_max: 12, effort: null, user_id: 'u1' });
  db.exercise_sets.push({ id: 'p-1', exercise_log_id: L1, set_number: 1, reps: 4, weight: 90, rir: 1, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  db.exercise_sets.push({ id: 'p-2', exercise_log_id: L2, set_number: 1, reps: 10, weight: 60, rir: 2, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  db.exercise_sets.push({ id: 'p-3', exercise_log_id: L2, set_number: 2, reps: 9, weight: 60, rir: 2, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
}
// Volume follow-up: seed "ux" plus an OPEN workout today whose only sets are legacy ones (no block recorded) for the lift
// that appears in two blocks, so they can't be placed and show under "Also saved in this workout": 80 x 5, 60 x 10, 60 x 9.
function seedUxLegacy() {
  seedUx();
  const now = new Date(Date.now() - 20 * 60000).toISOString();
  db.workout_sessions.push({ id: 'sess-open', workout_day_id: 'd1', session_date: now.slice(0, 10), started_at: now, completed_at: null, is_deload: false, day_name: 'QA – two prescriptions', user_id: 'u1', created_at: now });
  const L = 'bbbbbbbb-0000-4000-8000-000000000003';
  db.exercise_logs.push({ id: L, workout_session_id: 'sess-open', exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable', plan_exercise_id: null, sort_order: 0, target_sets: 3, target_rep_min: 8, target_rep_max: 12, effort: null, user_id: 'u1' });
  [[80, 5], [60, 10], [60, 9]].forEach(([w, r], i) => db.exercise_sets.push({ id: `lg-${i + 1}`, exercise_log_id: L, set_number: i + 1, reps: r, weight: w, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' }));
}
// Volume follow-up 2: seed "ux" plus an OPEN workout today with sets for exercises no longer in the plan (their block was
// removed): an assisted pull-up (40 lb assistance x 8) and, with "mix", a weighted cable row (60 x 10).
function seedUxRemoved(mix) {
  seedUx();
  db.exercises.push({ id: 'ex-apu-r', name: 'Assisted Pull-up', user_id: null, tracking_type: 'assisted_reps', equipment: 'Machine', mechanic: 'compound', load_convention: 'assistance', instructions: null, muscle_group: 'Back', is_custom: false });
  db.exercises.push({ id: 'ex-row-r', name: 'Seated Cable Row', user_id: null, tracking_type: 'weight_reps', equipment: 'Cable', mechanic: 'compound', load_convention: null, instructions: null, muscle_group: 'Back', is_custom: false });
  const now = new Date(Date.now() - 20 * 60000).toISOString();
  db.workout_sessions.push({ id: 'sess-open', workout_day_id: 'd1', session_date: now.slice(0, 10), started_at: now, completed_at: null, is_deload: false, day_name: 'QA – two prescriptions', user_id: 'u1', created_at: now });
  const P = 'bbbbbbbb-0000-4000-8000-000000000004', C = 'bbbbbbbb-0000-4000-8000-000000000005';
  db.exercise_logs.push({ id: P, workout_session_id: 'sess-open', exercise_name: 'Assisted Pull-up', exercise_id: 'ex-apu-r', plan_exercise_id: 'pe-removed-1', sort_order: 5, target_sets: 3, target_rep_min: 6, target_rep_max: 10, effort: null, user_id: 'u1' });
  db.exercise_sets.push({ id: 'rm-1', exercise_log_id: P, set_number: 1, reps: 8, weight: 40, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  if (mix) {
    db.exercise_logs.push({ id: C, workout_session_id: 'sess-open', exercise_name: 'Seated Cable Row', exercise_id: 'ex-row-r', plan_exercise_id: 'pe-removed-2', sort_order: 6, target_sets: 3, target_rep_min: 8, target_rep_max: 12, effort: null, user_id: 'u1' });
    db.exercise_sets.push({ id: 'rm-2', exercise_log_id: C, set_number: 1, reps: 10, weight: 60, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  }
}
// Records after a type lookup recovers: seed "ux" plus an assisted pull-up block (pe3, 1 x 6-10) whose earlier workouts
// were 20 lb assistance x 8 (Dec 1) and 60 lb assistance x 8 (Dec 5). The real best is 20 (less assistance is better).
function seedUxPullup() {
  seedUx();
  db.exercises.push({ id: 'ex-apu', name: 'Assisted Pull-up', user_id: null, tracking_type: 'assisted_reps', equipment: 'Machine', mechanic: 'compound', load_convention: 'assistance', instructions: null, muscle_group: 'Back', is_custom: false });
  db.plan_exercises.push({ id: 'pe3', workout_day_id: 'd1', exercise_name: 'Assisted Pull-up', exercise_id: 'ex-apu', target_sets: 1, rep_min: 6, rep_max: 10, sort_order: 2, user_id: 'u1' });
  [['sess-apu1', '2026-12-01', 20], ['sess-apu2', '2026-12-05', 60]].forEach(([id, d, w], i) => {
    db.workout_sessions.push({ id, workout_day_id: 'd1', session_date: d, started_at: `${d}T17:00:00Z`, completed_at: `${d}T17:40:00Z`, is_deload: false, day_name: 'QA – two prescriptions', user_id: 'u1', created_at: `${d}T17:00:00Z` });
    const L = `bbbbbbbb-0000-4000-8000-00000000010${i}`;
    db.exercise_logs.push({ id: L, workout_session_id: id, exercise_name: 'Assisted Pull-up', exercise_id: 'ex-apu', plan_exercise_id: 'pe3', sort_order: 2, target_sets: 1, target_rep_min: 6, target_rep_max: 10, effort: null, user_id: 'u1' });
    db.exercise_sets.push({ id: `apu-${i}`, exercise_log_id: L, set_number: 1, reps: 8, weight: w, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  });
}
// UX-14 guard: seed "ux" plus a built-in rowing erg tracked by distance and time (a type Train can't log),
// placed between the two Cable Row blocks.
function seedUxDistance() {
  seedUx();
  db.exercises.push({ id: 'ex-erg', name: 'Rowing Erg Distance', user_id: null, tracking_type: 'distance_duration', equipment: 'Machine', mechanic: 'compound', load_convention: 'total', instructions: null, muscle_group: 'Full Body', is_custom: false });
  db.plan_exercises.find(x => x.id === 'pe2').sort_order = 2;
  db.plan_exercises.push({ id: 'pe-erg', workout_day_id: 'd1', exercise_name: 'Rowing Erg Distance', exercise_id: 'ex-erg', target_sets: 2, rep_min: 8, rep_max: 12, sort_order: 1, user_id: 'u1' });
}
// UX audit fixtures. "week": control plan with two workouts and four finished workouts: Sun Dec 6 23:30 Chicago time
// (Dec 7 in UTC, so last week locally), Tue Dec 8, and two on Thu Dec 10. Tests fix the browser clock at Thu Dec 10
// 18:00 Chicago. Variants add a weekly schedule: rest today, planned today, a missed day, or a workout in progress.
// Training-science fixtures. The library here is the starter names as forgeload-dev has them (checked 27 Dec 2026): 40
// exact, plus "Pull-Up", and only longer names for "Lateral Raise" and "Leg Curl". Kinds come from the app's own table.
let STARTERS = [];
function seedCatalog() {
  db.exercises = db.exercises.filter(e => e.user_id !== null);
  for (const e of STARTERS) db.exercises.push({ id: 'lib-' + e.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: e.name, user_id: null, tracking_type: e.tracking, equipment: e.equipment, mechanic: e.mechanic, load_convention: 'total', instructions: null, muscle_group: e.muscle, is_custom: false, aliases: [] });
}
async function loadStarters() {
  const { MOVEMENTS } = await import('../../app/lib/movements.ts');
  const real = { 'Lateral Raise': ['Dumbbell Lateral Raise'], 'Leg Curl': ['Lying Leg Curl', 'Seated Leg Curl'], 'Pull Up': ['Pull-Up'] };
  const eq = (n, l) => (/Cable|Pulldown|Pushdown|Face Pull/.test(n) ? 'Cable' : /Pull|Plank/.test(n) && !/Assisted/.test(n) ? 'Bodyweight' : l === 1 ? 'Machine' : l === 2 ? 'Dumbbell' : 'Barbell');
  STARTERS = Object.entries(MOVEMENTS).flatMap(([n, m]) => (real[n] ?? [n]).map(name => ({ name, muscle: m.muscle[0].toUpperCase() + m.muscle.slice(1), mechanic: m.heavy || m.role === 'lunge' ? 'compound' : 'isolation', equipment: eq(name, m.level),
    tracking: name === 'Plank' ? 'duration' : name === 'Pull-Up' ? 'bodyweight_reps' : name === 'Assisted Pull-Up' ? 'assisted_reps' : 'weight_reps' })));
  STARTERS.push({ name: 'Machine Lateral Raise', muscle: 'Shoulders', mechanic: 'isolation', equipment: 'Machine', tracking: 'weight_reps' });
}
/** sci: no plan yet. sci-custom: the person has their own "Plank" logged as weight x reps, and the library has none. */
function seedSci(variant) {
  seed('control'); db.workout_plans = []; db.workout_days = []; db.plan_exercises = []; db.exercises = []; seedCatalog();
  const plan = days => { db.workout_plans.push({ id: 'p1', name: 'Science plan', is_active: true, created_at: '2026-01-01T00:00:00Z', user_id: 'u1' });
    days.forEach(([name, ex], i) => { db.workout_days.push({ id: `d${i + 1}`, plan_id: 'p1', day_name: name, sort_order: i, user_id: 'u1' });
      ex.forEach(([id, n, sets, lo, hi], j) => db.plan_exercises.push({ id, workout_day_id: `d${i + 1}`, exercise_name: n, exercise_id: db.exercises.find(e => e.name === n)?.id ?? null, target_sets: sets, rep_min: lo, rep_max: hi, sort_order: j, user_id: 'u1' })); }); };
  const done = (i, at, day, pe, n, lo, hi, w, reps) => { const S = `s-${i}`, L = `dddddddd-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`; const start = new Date(+new Date(at) - 45 * 60000).toISOString();
    db.workout_sessions.push({ id: S, workout_day_id: day, session_date: at.slice(0, 10), started_at: start, completed_at: at, is_deload: false, day_name: day === 'd1' ? 'Lower A' : 'Lower B', user_id: 'u1', created_at: start });
    db.exercise_logs.push({ id: L, workout_session_id: S, exercise_name: n, exercise_id: db.exercises.find(e => e.name === n)?.id ?? null, plan_exercise_id: pe, sort_order: 0, target_sets: reps.length, target_rep_min: lo, target_rep_max: hi, effort: null, user_id: 'u1' });
    reps.forEach((r, k) => db.exercise_sets.push({ id: `ss-${i}-${k}`, exercise_log_id: L, set_number: k + 1, reps: r, weight: w, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' })); };
  if (variant === 'custom') { db.exercises = db.exercises.filter(e => e.name !== 'Plank'); db.exercises.push({ id: 'mine-plank', name: 'Plank', user_id: 'u1', tracking_type: 'weight_reps', equipment: 'Other', mechanic: null, load_convention: 'total', instructions: null, muscle_group: 'Other', is_custom: true, aliases: [] }); }
  if (variant === 'jobs' || variant === 'jobs19') { // the same lift at two rep ranges on two days (SCI-02)
    const [n, A, B] = variant === 'jobs' ? ['Leg Press', [8, 12, 140, [12, 12, 12]], [4, 6, 180, [6, 6, 6]]] : ['Machine Shoulder Press', [6, 10, 90, [10, 10, 10]], [8, 12, 70, [10, 9, 8]]];
    plan([['Lower A', [['pA', n, 3, A[0], A[1]], ['pA2', 'Machine Chest Press', 3, 8, 12]]], ['Lower B', [['pB', n, 3, B[0], B[1]], ['pB2', 'Machine Chest Press', 3, 8, 12]]]]);
    done(1, '2026-12-01T18:00:00Z', 'd1', 'pA', n, ...A); done(2, '2026-12-04T18:00:00Z', 'd2', 'pB', n, ...B);
  }
  if (variant === 'swaps') { // three preferred swaps of the only two hinges; plus a plank to replace
    plan([['Lower A', [['r1', 'Romanian Deadlift', 3, 6, 10], ['r2', 'Leg Press', 3, 8, 12], ['r3', 'Plank', 2, 30, 60]]], ['Lower B', [['r4', 'Romanian Deadlift', 4, 6, 10], ['r5', 'Hack Squat', 3, 8, 12], ['r6', 'Standing Calf Raise', 3, 10, 15]]]]);
    const end = n => ({ id: db.exercises.find(e => e.name === n).id, name: n });
    for (const d of [2, 9, 16]) db.user_events.push({ id: `ev${d}`, user_id: 'u1', kind: 'swap', payload: { from: end('Romanian Deadlift'), to: end('Leg Extension'), reason: 'prefer', scope: 'today' }, created_at: new Date(Date.now() - d * 864e5).toISOString() });
  }
}
function seedWeek(variant) {
  seed('control');
  db.workout_days.push({ id: 'd2', plan_id: 'p1', day_name: 'Control B', sort_order: 1, user_id: 'u1' });
  db.plan_exercises.push({ id: 'pe4', workout_day_id: 'd2', exercise_name: 'Leg Press', exercise_id: 'ex-legpress', target_sets: 2, rep_min: 8, rep_max: 12, sort_order: 0, user_id: 'u1' });
  // Weekly variants keep only Sunday and Tuesday, so Thursday's workouts can't count as Friday's done early.
  const S = variant !== 'rotation' ? [['w-prev', '2026-12-07T05:30:00Z', 'd1'], ['w-tue', '2026-12-08T23:00:00Z', 'd1']]
    : [['w-prev', '2026-12-07T05:30:00Z', 'd1'], ['w-tue', '2026-12-08T23:00:00Z', 'd1'], ['w-thu1', '2026-12-10T13:00:00Z', 'd2'], ['w-thu2', '2026-12-10T18:00:00Z', 'd1']];
  S.forEach(([id, at, day], i) => {
    const start = new Date(+new Date(at) - 50 * 60000).toISOString();
    db.workout_sessions.push({ id, workout_day_id: day, session_date: at.slice(0, 10), started_at: start, completed_at: at, is_deload: false, day_name: day === 'd1' ? 'Control A' : 'Control B', user_id: 'u1', created_at: start });
    const L = `cccccccc-0000-4000-8000-00000000000${i}`;
    db.exercise_logs.push({ id: L, workout_session_id: id, exercise_name: day === 'd1' ? 'Leg Press' : 'Leg Press', exercise_id: 'ex-legpress', plan_exercise_id: day === 'd1' ? 'pe1' : 'pe4', sort_order: 0, target_sets: 3, target_rep_min: 8, target_rep_max: 12, effort: null, user_id: 'u1' });
    db.exercise_sets.push({ id: `ws-${i}`, exercise_log_id: L, set_number: 1, reps: 10, weight: 200 + i * 10, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
  });
  const weekly = slots => db.plan_schedules.push({ plan_id: 'p1', mode: 'weekly', week_start: 0, slots, since: '2026-12-07', user_id: 'u1' });
  if (variant === 'rest' || variant === 'active') weekly([{ weekday: 1, dayId: 'd1' }, { weekday: 4, dayId: 'd2' }]);  // Tue, Fri: Thursday is a rest day
  if (variant === 'planned') weekly([{ weekday: 1, dayId: 'd1' }, { weekday: 3, dayId: 'd2' }]);                      // Tue, Thu: Control B today
  if (variant === 'missed') weekly([{ weekday: 1, dayId: 'd1' }, { weekday: 2, dayId: 'd2' }, { weekday: 4, dayId: 'd1' }]); // Wed was missed
  if (variant === 'active') db.workout_sessions.push({ id: 'w-open', workout_day_id: 'd2', session_date: '2026-12-10', started_at: '2026-12-10T23:30:00Z', completed_at: null, is_deload: false, day_name: 'Control B', user_id: 'u1', created_at: '2026-12-10T23:30:00Z' });
}
// UX-10: seed "ux" plus an OPEN workout started 20 h 26 min ago (left overnight) that already has two legacy sets for
// the cable row (saved without a block): 80 x 5 and 60 x 9. The test logs three more, in the blocks, then finishes.
function seedOvernight() {
  seedUx();
  const start = new Date(Date.now() - (20 * 60 + 26) * 60000).toISOString();
  db.workout_sessions.push({ id: 'sess-open', workout_day_id: 'd1', session_date: start.slice(0, 10), started_at: start, completed_at: null, is_deload: false, day_name: 'QA – two prescriptions', user_id: 'u1', created_at: start });
  const L = 'bbbbbbbb-0000-4000-8000-000000000009';
  db.exercise_logs.push({ id: L, workout_session_id: 'sess-open', exercise_name: 'ForgeLoad QA Cable Row', exercise_id: 'ex-cable', plan_exercise_id: null, sort_order: 0, target_sets: 2, target_rep_min: 8, target_rep_max: 12, effort: null, user_id: 'u1' });
  [[80, 5], [60, 9]].forEach(([w, r], i) => db.exercise_sets.push({ id: `on-${i + 1}`, exercise_log_id: L, set_number: i + 1, reps: r, weight: w, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' }));
}
// UX-11/12: four lifts, two with repeat workouts. Leg Press: 90 x 10, 100 x 12 (best), then a heavy day of 130 x 1 x 3
// (working weight up 40, best set unchanged). Cable row: 80 x 6 then 90 x 3 the same day (Dec 12, 10:00 and 18:00).
// Plank and Seated Cable Row: once each (a baseline only).
function seedProgress() {
  seed('control');
  const W = [
    ['g1', '2026-12-01T17:00:00Z', [['ex-legpress', 'Leg Press', [[90, 10]]]]],
    ['g2', '2026-12-03T17:00:00Z', [['ex-legpress', 'Leg Press', [[100, 12]]], ['ex-plank', 'Plank', [[0, 45]]]]],
    ['g3', '2026-12-05T17:00:00Z', [['ex-legpress', 'Leg Press', [[130, 1], [130, 1], [130, 1]]], ['ex-seated', 'Seated Cable Row', [[70, 10]]]]],
    ['g4', '2026-12-12T16:00:00Z', [['ex-cable', 'ForgeLoad QA Cable Row', [[80, 6]]]]],
    ['g5', '2026-12-13T00:00:00Z', [['ex-cable', 'ForgeLoad QA Cable Row', [[90, 3]]]]],
  ];
  let n = 0;
  W.forEach(([id, at, logs]) => {
    db.workout_sessions.push({ id, workout_day_id: 'd1', session_date: at.slice(0, 10), started_at: at, completed_at: at, is_deload: false, day_name: 'Control A', user_id: 'u1', created_at: at });
    logs.forEach(([ex, name, sets], j) => {
      const L = `dddddddd-0000-4000-8000-0000000000${String(++n).padStart(2, '0')}`;
      db.exercise_logs.push({ id: L, workout_session_id: id, exercise_name: name, exercise_id: ex, plan_exercise_id: null, sort_order: j, target_sets: sets.length, target_rep_min: 1, target_rep_max: 12, effort: null, user_id: 'u1' });
      sets.forEach(([w, r], k) => db.exercise_sets.push({ id: `${L}-${k}`, exercise_log_id: L, set_number: k + 1, reps: r, weight: w, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' }));
    });
  });
}
seed(process.env.SEED || 'fl01');
// Phase 4: a long history. u1 has 501 finished workouts with 1,001 Bench Press logs (stored oldest first, so any
// "first N rows" read sees only old ones); the newest is 205 x 10,10,10. Plus an assisted pull-up that needed MORE
// help (40 -> 60 lb at 8 reps) and a plank going 30 -> 40 seconds.
function seedLong() {
  seed('control');
  for (const t of Object.keys(db)) db[t] = db[t].filter(r => r.user_id !== 'u1' || t === 'exercises' || t === 'user_training_prefs' || t === 'workout_plans');
  db.exercises.push({ id: 'ex-bench', name: 'Bench Press', user_id: null, tracking_type: 'weight_reps', equipment: 'Barbell', mechanic: 'compound', load_convention: 'total' },
    { id: 'ex-apu', name: 'Assisted Pull-up', user_id: null, tracking_type: 'assisted_reps', equipment: 'Machine', mechanic: 'compound', load_convention: 'assistance' },
    { id: 'ex-plank', name: 'Plank', user_id: null, tracking_type: 'duration', equipment: 'Bodyweight', mechanic: 'isolation', load_convention: null });
  db.workout_days.push({ id: 'd1', plan_id: 'p1', day_name: 'Long A', sort_order: 0, user_id: 'u1' });
  [['Bench Press', 'ex-bench', 3, 8, 10], ['Assisted Pull-up', 'ex-apu', 2, 8, 10], ['Plank', 'ex-plank', 2, 20, 45]].forEach(([n, id, sets, a, b], i) =>
    db.plan_exercises.push({ id: `pe${i + 1}`, workout_day_id: 'd1', exercise_name: n, exercise_id: id, target_sets: sets, rep_min: a, rep_max: b, sort_order: i, user_id: 'u1' }));
  const t0 = Date.now() - 864e5 - 500 * 864e5 * 0.8; // the newest workout was yesterday
  let logN = 0;
  for (let k = 0; k < 501; k++) {
    const sid = `sess-${String(k).padStart(4, '0')}`, at = new Date(t0 + k * 864e5 * 0.8).toISOString();
    db.workout_sessions.push({ id: sid, workout_day_id: 'd1', session_date: at.slice(0, 10), started_at: at, completed_at: at, created_at: at, is_deload: false, day_name: 'Long A', notes: null, user_id: 'u1' });
    const w = k === 500 ? 205 : 100 + Math.floor(k / 10);
    for (let j = 0; j < (k === 500 ? 1 : 2); j++) { // two Bench logs per workout (1,001 in all)
      const lid = `log-${String(logN++).padStart(5, '0')}`;
      db.exercise_logs.push({ id: lid, workout_session_id: sid, exercise_name: 'Bench Press', exercise_id: 'ex-bench', target_sets: 3, target_rep_min: 8, target_rep_max: 10, effort: null, user_id: 'u1' });
      [10, 10, 10].forEach((r, n) => db.exercise_sets.push({ id: `${lid}-s${n}`, exercise_log_id: lid, set_number: n + 1, reps: r, weight: w, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' }));
    }
    if (k >= 498) { // last three workouts: pull-up 40 -> 60 -> 60 lb assistance; plank 30 -> 35 -> 40 s
      const ap = `log-apu-${k}`, pl = `log-pl-${k}`;
      db.exercise_logs.push({ id: ap, workout_session_id: sid, exercise_name: 'Assisted Pull-up', exercise_id: 'ex-apu', target_sets: 2, target_rep_min: 8, target_rep_max: 10, effort: null, user_id: 'u1' });
      db.exercise_sets.push({ id: ap + '-s', exercise_log_id: ap, set_number: 1, reps: 8, weight: k === 498 ? 40 : 60, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
      db.exercise_logs.push({ id: pl, workout_session_id: sid, exercise_name: 'Plank', exercise_id: 'ex-plank', target_sets: 2, target_rep_min: 20, target_rep_max: 45, effort: null, user_id: 'u1' });
      db.exercise_sets.push({ id: pl + '-s', exercise_log_id: pl, set_number: 1, reps: 30 + (k - 498) * 5, weight: 0, rir: null, set_type: 'working', skipped: false, completed: true, user_id: 'u1' });
    }
  }
}
const reqLog = []; // GET paths and their query, for checking how much each screen reads
function seedTwo() {
  seed('control');
  for (const t of Object.keys(db)) db[t] = db[t].filter(r => r.user_id !== 'u1' || t === 'exercises');
  for (const [uid, unit] of [['uA', 'kg'], ['uB', 'lb']]) {
    db.user_training_prefs.push({ user_id: uid, track_rir: false, ask_effort: true, unit });
    db.workout_plans.push({ id: 'p-' + uid, name: 'Plan ' + uid, is_active: true, created_at: '2026-01-01T00:00:00Z', user_id: uid });
    db.workout_days.push({ id: 'd-' + uid, plan_id: 'p-' + uid, day_name: 'Day ' + uid, sort_order: 0, user_id: uid });
    ['Leg Press', 'Machine Chest Press'].forEach((n, i) => db.plan_exercises.push({ id: `pe-${uid}-${i}`, workout_day_id: 'd-' + uid, exercise_name: n, exercise_id: null, target_sets: 2, rep_min: 8, rep_max: 12, sort_order: i, user_id: uid }));
  }
  // uA keeps swapping Leg Press for Hack Squat: Home suggests making it the default (Phase 3 undo check).
  for (let i = 0; i < 3; i++) db.user_events.push({ id: 'ev' + i, user_id: 'uA', kind: 'swap', created_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
    payload: { from: { id: null, name: 'Leg Press' }, to: { id: 'ex-hack', name: 'Hack Squat' }, scope: 'today' } });
}

const CHILD = { // parent table -> embed name -> [child table, fk]
  exercise_logs: { exercise_sets: ['exercise_sets', 'exercise_log_id'] },
  workout_sessions: { exercise_logs: ['exercise_logs', 'workout_session_id'] },
  workout_days: { plan_exercises: ['plan_exercises', 'workout_day_id'] },
  workout_plans: { workout_days: ['workout_days', 'plan_id'] },
};
const PARENT = { // child table -> embed name -> [parent table, fk on child]
  exercise_logs: { workout_sessions: ['workout_sessions', 'workout_session_id'] },
  workout_sessions: { workout_days: ['workout_days', 'workout_day_id'] },
  plan_exercises: { workout_days: ['workout_days', 'workout_day_id'] },
};

function parseSelect(s) { // "a, b, rel!inner(x, y(z))" -> [{col}|{rel, inner, fields}]
  const out = []; let i = 0; s = (s || '*').replace(/\s+/g, '');
  while (i < s.length) {
    let j = i, depth = 0;
    while (j < s.length && !(s[j] === ',' && depth === 0)) { if (s[j] === '(') depth++; if (s[j] === ')') depth--; j++; }
    const part = s.slice(i, j); i = j + 1;
    const m = part.match(/^([a-z_*]+)(!inner)?(?:\((.*)\))?$/);
    if (!m) continue;
    if (m[3] !== undefined) out.push({ rel: m[1], inner: !!m[2], fields: parseSelect(m[3]) });
    else out.push({ col: m[1] });
  }
  return out;
}
function shape(table, row, fields) {
  const o = {};
  for (const f of fields) {
    if (f.col === '*') Object.assign(o, row);
    else if (f.col) o[f.col] = row[f.col] ?? null;
    else if (CHILD[table]?.[f.rel]) { const [ct, fk] = CHILD[table][f.rel]; o[f.rel] = db[ct].filter(c => c[fk] === row.id).map(c => shape(ct, c, f.fields)); }
    else if (PARENT[table]?.[f.rel]) { const [pt, fk] = PARENT[table][f.rel]; const p = db[pt].find(x => x.id === row[fk]); o[f.rel] = p ? shape(pt, p, f.fields) : null; }
  }
  return o;
}
function lit(v) { v = decodeURIComponent(v); if (v === 'null') return null; if (v === 'true') return true; if (v === 'false') return false; return v.replace(/^"(.*)"$/, '$1'); }
function splitList(s) { const out = []; let cur = '', q = false; for (const ch of s) { if (ch === '"') { q = !q; cur += ch; continue; } if (ch === ',' && !q) { out.push(cur); cur = ''; continue; } cur += ch; } if (cur) out.push(cur); return out; }
function test(val, op) { // op like "eq.x", "in.(a,b)", "is.null", "not.is.null"
  let neg = false; if (op.startsWith('not.')) { neg = true; op = op.slice(4); }
  const k = op.indexOf('.'); const fn = op.slice(0, k); const raw = op.slice(k + 1);
  let r;
  const eqv = (a, b) => (a === null || a === undefined) ? b === null : String(a) === String(b);
  if (fn === 'eq') r = eqv(val, lit(raw));
  else if (fn === 'neq') r = !eqv(val, lit(raw));
  else if (fn === 'is') r = lit(raw) === null ? val === null || val === undefined : val === lit(raw);
  else if (fn === 'in') r = splitList(decodeURIComponent(raw).replace(/^\(|\)$/g, '')).map(lit).some(x => eqv(val, x));
  else if (fn === 'gte') r = val >= lit(raw); else if (fn === 'lte') r = val <= lit(raw); else if (fn === 'gt') r = val > lit(raw); else if (fn === 'lt') r = val < lit(raw);
  else if (fn === 'ilike') { // PostgREST: * or % any text, _ one character; a backslash makes the next character literal
    const pat = String(lit(raw)); let re = '';
    for (let i = 0; i < pat.length; i++) { const c = pat[i]; if (c === '\\' && i + 1 < pat.length) { re += pat[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; } re += c === '*' || c === '%' ? '.*' : c === '_' ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
    r = new RegExp('^' + re + '$', 'i').test(String(val ?? ''));
  }
  else r = true;
  return neg ? !r : r;
}
// or=(a.eq.1,and(b.is.null,c.ilike."x")) : nested and/or groups, quoted values may contain commas.
function splitTop(s) { const out = []; let cur = '', q = false, depth = 0; for (let i = 0; i < s.length; i++) { const ch = s[i];
  if (ch === '\\' && q) { cur += ch + (s[++i] ?? ''); continue; }
  if (ch === '"') { q = !q; cur += ch; continue; } if (!q && ch === '(') depth++; if (!q && ch === ')') depth--;
  if (ch === ',' && !q && depth === 0) { out.push(cur); cur = ''; continue; } cur += ch; } if (cur) out.push(cur); return out; }
function boolExpr(row, kind, inner) {
  const parts = splitTop(inner).map(p => {
    const m = p.match(/^(and|or)\((.*)\)$/s); if (m) return boolExpr(row, m[1], m[2]);
    const d = p.indexOf('.'); const rest = p.slice(d + 1); const k = rest.indexOf('.');
    let v = rest.slice(k + 1); if (/^".*"$/s.test(v)) v = v.slice(1, -1).replace(/\\(.)/gs, '$1'); // PostgREST unquoting
    return test(row[p.slice(0, d)], rest.slice(0, k) + '.' + (v === 'null' ? 'null' : JSON.stringify(v).slice(1, -1) === v ? v : v));
  });
  return kind === 'and' ? parts.every(Boolean) : parts.some(Boolean);
}
function rowMatches(table, row, filters) {
  for (const [k, op] of filters) {
    if (k === 'or' || k === 'and') { if (!boolExpr(row, k, decodeURIComponent(op).replace(/^\(|\)$/g, ''))) return false; continue; }
    if (k.includes('.')) { const [rel, col] = k.split('.'); const pr = PARENT[table]?.[rel]; if (pr) { const p = db[pr[0]].find(x => x.id === row[pr[1]]); if (!p || !test(p[col] ?? null, op)) return false; } continue; }
    if (!test(row[k] ?? null, op)) return false;
  }
  return true;
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
const DEFAULTS = {
  workout_sessions: () => ({ started_at: now(), created_at: now(), completed_at: null, is_deload: false, notes: null, day_name: null }),
  exercise_logs: () => ({ effort: null, exercise_id: null }),
  exercise_sets: () => ({ set_type: 'working', skipped: false, completed: true, rir: null, rpe: null }),
  workout_plans: () => ({ created_at: now(), is_active: false }),
};

const server = http.createServer((req, res) => {
  const h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*', 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') { res.writeHead(204, h); return res.end(); }
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const send = (code, obj, extra = {}) => { res.writeHead(code, { ...h, ...extra }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    if (u.pathname === '/__dump') return send(200, db);
    if (u.pathname === '/__delay') { delays.push({ table: u.searchParams.get('table'), method: u.searchParams.get('method'), ms: +(u.searchParams.get('ms') || 1500), times: +(u.searchParams.get('times') || 1), skip: +(u.searchParams.get('skip') || 0) }); return send(200, delays); }
    if (u.pathname === '/__failnext') { fails.push({ table: u.searchParams.get('table'), method: u.searchParams.get('method'), times: +(u.searchParams.get('times') || 1), skip: +(u.searchParams.get('skip') || 0), after: u.searchParams.get('after') === '1', status: +(u.searchParams.get('status') || 0) }); return send(200, fails); }
    if (u.pathname === '/__unfail') { fails = []; return send(200, fails); } // clear pending __failnext rules
    if (u.pathname === '/__rpc') return send(200, rpcCalls);
    if (u.pathname === '/__reqs') { if (req.method === 'DELETE') { reqLog.length = 0; return send(200, []); } return send(200, reqLog); }
    if (u.pathname === '/__fail') { failWrites = u.searchParams.get('on') === '1'; return send(200, { failWrites }); }
    if (failWrites && u.pathname.startsWith('/rest/v1/') && ['POST', 'PATCH', 'DELETE'].includes(req.method) && !u.pathname.includes('/rpc/')) return send(503, { message: 'Service Unavailable' });
    if (u.pathname === '/__reset') { const sd = u.searchParams.get('seed') || 'fl01'; if (sd === 'two') seedTwo(); else if (sd === 'ux') seedUx(); else if (sd === 'uxlegacy') seedUxLegacy(); else if (sd === 'uxremoved') seedUxRemoved(false); else if (sd === 'uxremovedmix') seedUxRemoved(true); else if (sd === 'uxpullup') seedUxPullup(); else if (sd === 'uxdistance') seedUxDistance(); else if (sd.startsWith('week')) seedWeek(sd.split('-')[1] || 'rotation'); else if (sd.startsWith('sci')) seedSci(sd.split('-')[1]); else if (sd === 'overnight') seedOvernight(); else if (sd === 'progress') seedProgress(); else if (sd === 'long') seedLong(); else seed(sd); reqLog.length = 0; pushCalls.length = 0; delays = []; fails = []; rpcCalls.length = 0; return send(200, { ok: true }); }
    UID = uidFrom(req.headers.authorization) || 'anon';
    if (u.pathname === '/__push') return send(200, pushCalls);
    if (u.pathname.startsWith('/auth/v1/token')) {
      const b = JSON.parse(body || '{}'); const uid = ACCOUNTS[b.email];
      if (!uid) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials' });
      const usr = { ...user, id: uid, email: b.email };
      return send(200, { access_token: jwtFor(uid), refresh_token: 'r-' + uid, expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, token_type: 'bearer', user: usr });
    }
    if (u.pathname.startsWith('/auth/v1/logout')) { res.writeHead(204, h); return res.end(); }
    if (u.pathname.startsWith('/auth/v1/user')) return send(200, { ...user, id: UID, email: Object.keys(ACCOUNTS).find(k => ACCOUNTS[k] === UID) || 't@example.com' });
    if (u.pathname.startsWith('/auth/v1')) return send(200, {});
    if (u.pathname.startsWith('/functions/v1/push')) { const b = JSON.parse(body || '{}'); pushCalls.push({ uid: UID, action: b.action, deviceId: b.deviceId }); return send(200, b.action === 'config' ? { publicKey: 'x' } : { ok: true }); }
    if (u.pathname.startsWith('/functions/v1')) return send(200, {});
    { const tm = u.pathname.match(/^\/rest\/v1\/(?:rpc\/)?([a-z_]+)/); if (tm) {
      const d = hook(delays, tm[1], req.method);
      const f = hook(fails, tm[1], req.method);
      const go = () => handle(req, res, u, body, send, f);
      if (d) return void setTimeout(go, d.ms);
      return go();
    } }
    return handle(req, res, u, body, send, null);
  });
});
loadStarters().then(() => server.listen(54321, () => console.log('pgmock up')));

// Plan RPCs (migration 024). NO_PLAN_RPC=1: behave like a database without them.
function rpc(name, a, send) {
  if (!['create_plan', 'set_current_plan'].includes(name)) return false;
  rpcCalls.push({ uid: UID, name, a, outcome: send.lost ? 'saved, answer lost' : 'answered' });
  if (process.env.NO_PLAN_RPC) { send(404, { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache`, details: null, hint: null }); return true; }
  const bad = msg => { send(400, { code: '22023', message: msg, details: null, hint: null }); return true; };
  if (name === 'set_current_plan') {
    if (!db.workout_plans.some(p => p.id === a.p_plan_id && p.user_id === UID)) return bad('plan not found');
    db.workout_plans.filter(p => p.user_id === UID).forEach(p => { p.is_active = p.id === a.p_plan_id; });
    send(200, a.p_plan_id); return true;
  }
  const name_ = String(a.p_name ?? '').trim();
  if (!a.p_request_id) return bad('request id required');
  if (!name_ || name_.length > 80) return bad('plan name must be 1-80 characters');
  const days = Array.isArray(a.p_days) ? a.p_days : [];
  if (days.length > 14) return bad('at most 14 workouts');
  for (const d of days) {
    if (!String(d.name ?? '').trim()) return bad('workout name required');
    for (const e of d.exercises ?? []) {
      if (!String(e.name ?? '').trim()) return bad('exercise name required');
      if (!(e.sets >= 1 && e.sets <= 20 && e.rep_min >= 1 && e.rep_max >= e.rep_min && e.rep_max <= 600)) return bad('invalid prescription');
    }
  }
  const prior = db.workout_plans.find(p => p.user_id === UID && p.client_request_id === a.p_request_id);
  if (prior) { send(200, { plan_id: prior.id, created: false }); return true; }
  const plan = { id: randomUUID(), name: name_, is_active: !!a.p_current, created_at: now(), user_id: UID, client_request_id: a.p_request_id };
  if (a.p_current) db.workout_plans.filter(p => p.user_id === UID).forEach(p => { p.is_active = false; });
  db.workout_plans.push(plan);
  days.forEach((d, i) => {
    const day = { id: randomUUID(), plan_id: plan.id, day_name: String(d.name).trim(), sort_order: i, user_id: UID }; db.workout_days.push(day);
    (d.exercises ?? []).forEach((e, j) => db.plan_exercises.push({ id: randomUUID(), workout_day_id: day.id, exercise_name: String(e.name).trim(), exercise_id: e.exercise_id ?? null, target_sets: e.sets, rep_min: e.rep_min, rep_max: e.rep_max, sort_order: j, user_id: UID }));
  });
  send(200, { plan_id: plan.id, created: true }); return true;
}

function handle(req, res, u, body, send, fail) {
    const h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*', 'Content-Type': 'application/json' };
    // fail.after: the write happens, then the response is lost (a dropped connection after commit).
    if (fail && !fail.after) {
      if (/\/rpc\/(create_plan|set_current_plan)$/.test(u.pathname)) rpcCalls.push({ uid: UID, name: u.pathname.split('/').pop(), a: JSON.parse(body || '{}'), outcome: 'failed before saving' });
      return send(fail.status || 503, { message: `Injected failure (${fail.status || 503})` }); // 503 GETs are retried by the client; use status=500 to fail a read outright
    }
    if (fail && fail.after) { send = () => { res.destroy(); }; send.lost = true; }
    if (u.pathname.startsWith('/rest/v1/rpc/') && rpc(u.pathname.split('/').pop(), JSON.parse(body || '{}'), send)) return;
    if (u.pathname.endsWith('/rpc/exercise_facets')) {
      // Muscle and equipment counts over the exercises the user can see (their own and built-in, not archived).
      const seen = db.exercises.filter(e => (e.user_id == null || e.user_id === 'u1') && !e.archived_at), out = [];
      for (const [kind, key] of [['muscle', 'muscle_group'], ['equipment', 'equipment']]) {
        const n = {}; for (const e of seen) if (e[key]) n[e[key]] = (n[e[key]] ?? 0) + 1;
        for (const [value, c] of Object.entries(n)) out.push({ kind, value, n: c });
      }
      return send(200, out);
    }
    if (u.pathname.endsWith('/rpc/search_exercises')) {
      // Like the database function, roughly: words in the name or aliases, the user's own and built-in exercises, ranked
      // exact, then starts-with, then contains.
      const a = JSON.parse(body || '{}'); const n = x => String(x ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); const q = n(a.q);
      const rank = e => (n(e.name) === q ? 0 : n(e.name).startsWith(q) ? 1 : 2);
      const out = db.exercises.filter(e => (e.user_id === null || e.user_id === UID) && !e.archived_at && (!a.muscle || e.muscle_group === a.muscle) && (!a.equip || e.equipment === a.equip)
        && (!q || q.split(' ').every(w => n(e.name).includes(w) || (e.aliases ?? []).some(al => n(al).includes(w)))))
        .sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name)).slice(+(a.off || 0), +(a.off || 0) + +(a.lim || 20))
        .map(e => ({ id: e.id, name: e.name, muscle_group: e.muscle_group, equipment: e.equipment, tracking_type: e.tracking_type, load_convention: e.load_convention ?? 'total', is_custom: e.user_id !== null, instructions: e.instructions ?? null, aliases: e.aliases ?? [], favorite: false }));
      return send(200, out);
    }
    if (u.pathname.startsWith('/rest/v1/rpc/')) return send(200, u.pathname.endsWith('my_tier') ? 'free' : []);
    const m = u.pathname.match(/^\/rest\/v1\/([a-z_]+)/); if (!m) return send(404, {});
    const table = m[1]; db[table] ??= [];
    const filters = [...u.searchParams.entries()].filter(([k]) => !RESERVED.has(k));
    const fields = parseSelect(u.searchParams.get('select'));
    const single = (req.headers.accept || '').includes('vnd.pgrst.object');
    const prefer = req.headers.prefer || '';
    const out = rows => {
      if (single) { if (rows.length !== 1) return send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: '', hint: null }); return send(200, rows[0]); }
      return send(200, rows, { 'Content-Range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` });
    };
    // NO_OCC_COLS=1: behave like a database without migration 023.
    if (process.env.NO_OCC_COLS && table === 'exercise_logs') {
      const sel = u.searchParams.get('select') || '';
      if (/plan_exercise_id|sort_order/.test(sel)) return send(400, { code: '42703', message: 'column exercise_logs.plan_exercise_id does not exist', details: null, hint: null });
      if ((req.method === 'POST' || req.method === 'PATCH') && /plan_exercise_id|sort_order/.test(body)) return send(400, { code: 'PGRST204', message: "Could not find the 'plan_exercise_id' column of 'exercise_logs' in the schema cache", details: null, hint: null });
    }
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        reqLog.push({ table, limit: u.searchParams.get('limit'), offset: u.searchParams.get('offset'), order: u.searchParams.get('order'), or: u.searchParams.get('or') });
        if (process.env.NO_OCC_COLS && /exercise_logs\s*\([^)]*(plan_exercise_id|sort_order)/.test(u.searchParams.get('select') || '')) return send(400, { code: '42703', message: 'column exercise_logs_1.plan_exercise_id does not exist' });
        let rows = db[table].filter(r => r.user_id === UID || (r.user_id === null && table === 'exercises')).filter(r => rowMatches(table, r, filters));
        const rawOf = new Map(); // shaped row -> stored row: a column needn't be selected to order by it
        let shaped = rows.map(r => { const x = shape(table, r, fields); rawOf.set(x, r); return x; });
        for (const f of fields) if (f.rel && f.inner) shaped = shaped.filter(r => Array.isArray(r[f.rel]) ? r[f.rel].length && (f.fields.every(ff => !ff.rel || !ff.inner || r[f.rel].some(c => Array.isArray(c[ff.rel]) ? c[ff.rel].length : c[ff.rel]))) : r[f.rel]);
        const ord = u.searchParams.get('order');
        if (ord) { // "a.desc,rel(col).asc": several columns, and a column of a to-one parent
          const keys = ord.split(',').map(t => { const m = t.match(/^(\w+)\((\w+)\)\.?(\w*)/); if (m) return { rel: m[1], col: m[2], dir: m[3] }; const [col, dir] = t.split('.'); return { col, dir }; });
          const val = (r, k) => { const raw = rawOf.get(r) ?? r; if (!k.rel) return raw[k.col] ?? ''; const pr = PARENT[table]?.[k.rel]; const p = pr ? db[pr[0]].find(x => x.id === raw[pr[1]]) : null; return p?.[k.col] ?? ''; };
          shaped.sort((a, b) => { for (const k of keys) { const x = val(a, k), y = val(b, k); if (x < y) return k.dir === 'desc' ? 1 : -1; if (x > y) return k.dir === 'desc' ? -1 : 1; } return 0; });
        }
        const total = shaped.length;
        const off = +(u.searchParams.get('offset') || 0); const lim = u.searchParams.get('limit'); if (off || lim) shaped = shaped.slice(off, lim ? off + +lim : undefined);
        if (req.method === 'HEAD' || /count=exact/.test(prefer) && req.method === 'HEAD') { res.writeHead(200, { ...h, 'Content-Range': `0-${Math.max(0, total - 1)}/${total}` }); return res.end(); }
        if (/count=exact/.test(prefer)) return send(200, shaped, { 'Content-Range': `0-${Math.max(0, shaped.length - 1)}/${total}` });
        return out(shaped);
      }
      if (req.method === 'POST') {
        const items = [].concat(body ? JSON.parse(body) : []);
        const merge = /merge-duplicates/.test(prefer);
        const written = [];
        for (const it of items) {
          const ex = it.id && db[table].find(r => r.id === it.id);
          const rls = () => send(403, { code: '42501', message: `new row violates row-level security policy for table "${table}"` });
          if (ex && ex.user_id !== UID) return rls();
          if (table === 'exercise_logs' && !db.workout_sessions.some(s => s.id === it.workout_session_id && s.user_id === UID)) return rls();
          if (table === 'exercise_sets' && !db.exercise_logs.some(l => l.id === it.exercise_log_id && l.user_id === UID)) return rls();
          if (ex) { if (!merge) return send(409, { code: '23505', message: 'duplicate key value violates unique constraint' }); Object.assign(ex, it); written.push(ex); }
          else { const row = { id: randomUUID(), user_id: UID, ...(DEFAULTS[table]?.() ?? {}), ...it }; db[table].push(row); written.push(row); }
        }
        if (/return=representation/.test(prefer)) return out(written.map(r => shape(table, r, fields)));
        return send(201, undefined);
      }
      if (req.method === 'PATCH') {
        const patch = JSON.parse(body || '{}'); const rows = db[table].filter(r => r.user_id === UID && rowMatches(table, r, filters));
        rows.forEach(r => Object.assign(r, patch));
        if (/return=representation/.test(prefer)) return out(rows.map(r => shape(table, r, fields)));
        return send(204, undefined);
      }
      if (req.method === 'DELETE') {
        const del = db[table].filter(r => r.user_id === UID && rowMatches(table, r, filters)); db[table] = db[table].filter(r => !del.includes(r));
        return send(204, undefined);
      }
      return send(405, {});
    } catch (e) { return send(500, { message: String(e) }); }
}
