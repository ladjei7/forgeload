'use client';
import { logEvent } from '../lib/events';
import { SWAP_REASONS, type SwapReason } from '../lib/rules';
import ExercisePicker, { type PickedExercise } from '../components/ExercisePicker';
import HowTo, { type HowToInfo } from '../components/HowTo';
import { Icon } from '../components/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { supabase } from '../lib/supabase';
import { type PrevSet } from '../lib/progression';
import { recommend, buildProfile, headline, stepText, stepProblem, type Recommendation, type ExerciseSettings, type PastSession } from '../lib/engine';
import { restoreRest, type Rest } from '../lib/restTimer';
import { loadLiveHistory, loadBestRows } from '../lib/historyQuery';
import { liveHistory, bestSoFar, sameExercise, historyUnavailable, measureUnknown, type Best } from '../lib/liveHistory';
import { movement, trackingOr, measureUnclear } from '../lib/movements';
import { loadPlanRows } from '../lib/planRows';
import { swapImpact } from '../lib/swapImpact';
import { parsePrescription } from '../lib/planRules';
import SwapPreview, { effectiveRange, type TypedRange } from '../components/SwapPreview';
import { measureOf, bestOf, better, setText, countsForRecords, unloggable, unloggableReason } from '../lib/measure';
import { exerciseKey } from '../lib/engine/fromDb';
import { pickCheckIns, recentlySwappedIn, SWAP_DAYS, type CheckInReason } from '../lib/effortCheckIns';
import { loadEvents } from '../lib/events';
import { resolveEntry, type Entry } from '../lib/setEntry';
import { DELOAD_HINT, deloadByDefault, weekEnd } from '../lib/deload';
import { getOwn, setOwn, ACCOUNT } from '../lib/deviceStore';
import { savePrefs } from '../lib/prefs';
import { scheduleRestAlert, cancelRestAlert, beepOn, beep, unlockAudio, deviceRegistered, restAlertsOn } from '../lib/push';
import { nextDayId } from '../lib/rotation';
import { chooseNext, localDate } from '../lib/schedule';
import { loadScheduleState } from '../lib/scheduleData';
import { pickCurrent, setCurrentPlan } from '../lib/currentPlan';
import { localDateString } from '../lib/dates';
import { newId, overlay, forSession, type Op, type Effort } from '../lib/outbox';
import { identityOf, normalizeName, occurrenceLogId, assignLogs, placeSets, prescriptionText, type Unassigned } from '../lib/occurrence';
import { readWithOccurrenceColumns } from '../lib/schemaCompat';
import { getUnit, show, toLb, stepFor, longName, label as unitLabel, type Unit } from '../lib/units';
import { ensureInit, getState, subscribe, addOp, dropSession, syncNow } from '../lib/outboxSync';
import { tapGuard } from '../lib/tapGuard';

type Plan = { id: string; name: string; is_active?: boolean | null };
type Day = { id: string; day_name: string; sort_order: number };
type PlanEx = { id: string; exercise_name: string; exercise_id: string | null; target_sets: number; rep_min: number; rep_max: number };
// state: 'local' = stored on this device, not yet confirmed by the server; 'failed' = the server rejected it; undefined = saved to the account.
type SetRow = { weight: string; reps: string; done: boolean; setId?: string; state?: 'local' | 'failed'; rir?: string; kind?: 'warmup' | 'drop' };
const KINDS: { id: '' | 'warmup' | 'drop'; label: string }[] = [{ id: '', label: 'Working' }, { id: 'warmup', label: 'Warm-up' }, { id: 'drop', label: 'Drop set' }];
/** RIR box: blank means not recorded; anything else is clamped to 0-10. */
const rirValue = (v?: string) => { if (!v) return null; const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : null; };
const EFFORTS: { id: Effort; title: string; sub: string }[] = [
  { id: 'easy', title: 'Easy', sub: 'I could have done many more reps' },
  { id: 'manageable', title: 'Manageable', sub: 'Challenging but controlled' },
  { id: 'very_hard', title: 'Very hard', sub: 'Close to my limit' },
  { id: 'unsure', title: 'Not sure', sub: 'I can’t tell yet' },
];
type Session = { id: string; workout_day_id: string; started_at: string; is_deload?: boolean | null };
type Prev = { sets: PrevSet[] };
/** Sets saved in this workout that can't be placed in a block (see lib/occurrence.ts assignLogs). Shown, never hidden. */
type Orphan = { logId: string; reason: Unassigned['reason']; name: string; exerciseId: string | null; tracking: string | null; rx: string; sets: { id: string; weight: number; reps: number; rir: number | null }[] };
/** Workouts longer than this get a note that the time includes time away (UX-10). */
const LONG_WORKOUT_MIN = 180;
/** "45 min", "1 h 20 min", "20 h 26 min". */
function duration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

type Summary = {
  /** volume: null when a weighted set's exercise type couldn't be read, so any total could be wrong (#8). */
  dayName: string; minutes: number; exercises: number; sets: number; volume: number | null;
  /** UX-10: sets counted that were saved without a block (shown under "Also saved in this workout"). */
  unplaced: number;
  prs: { name: string; now: string; before: string }[];
  firstTime: boolean;
};


// Account data on this device, filed under the signed-in person (lib/deviceStore.ts). Only Focus mode ('fl-log-mode') is a
// device preference shared by everyone on this browser.
const LS = { plan: ACCOUNT.plan, rest: ACCOUNT.rest, draft: ACCOUNT.draft, swaps: ACCOUNT.swaps,
  checkIns: ACCOUNT.checkIns, effortSkips: ACCOUNT.effortSkips, effortAsked: ACCOUNT.effortAsked, effortShown: ACCOUNT.effortShown }
// Effort check-ins: which exercises this workout asks about (fixed for the workout), which were skipped, and when
// each exercise was last asked on this device (so a skipped question still rotates to other exercises).
function readJson<T>(key: string, fallback: T): T { try { const v = JSON.parse(getOwn(key) ?? 'null'); return v && typeof v === 'object' ? v as T : fallback; } catch { return fallback; } }
// A swap-for-today is remembered per session so a reload mid-workout keeps it. The plan itself is not touched unless the user asks.
type Swap = { name: string; id: string | null; fromName: string; fromId: string | null; /** Today's range, when the plan's can't carry over (seconds to reps, say). */ rx?: { min: number; max: number } };
function readSwaps(sessionId: string | undefined): Record<string, Swap> { if (!sessionId) return {}; try { return JSON.parse(getOwn(LS.swaps(sessionId)) ?? '{}'); } catch { return {}; } }

function lsGet(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function readDrafts(sessionId: string): Record<string, unknown> { try { return JSON.parse(getOwn(LS.draft(sessionId)) ?? '{}'); } catch { return {}; } }
function lsSet(key: string, v: string | null) { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v); } catch { /* storage unavailable: app still works */ } }

const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? x[0] ?? null : x);
/** Wall-clock time for event handlers (kept outside the component so render stays pure). */
const clockNow = () => Date.now();
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
// Phones in many countries show a comma on the decimal keypad: 37,5 means 37.5, never 375.
const clean = (v: string) => v.replace(/,/g, '.').replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');

export default function LogPage() {
  const [loading, setLoading] = useState(true);
  const [plansFailed, setPlansFailed] = useState(false); // the plan list couldn't be read: never "you do not have a plan"
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState('');
  const [days, setDays] = useState<Day[]>([]);
  const [dayId, setDayId] = useState('');
  const [suggestedDayId, setSuggestedDayId] = useState('');
  const [emptyDays, setEmptyDays] = useState<string[]>([]);
  const [exercises, setExercises] = useState<PlanEx[]>([]);
  const [meta, setMeta] = useState<Record<string, { tracking: string; load: string; equipment: string | null; mechanic: string | null; unilateral: boolean; howto: HowToInfo }>>({});
  const [history, setHistory] = useState<Record<string, PastSession[]>>({}); // by plan exercise (block) id, for the progression engine
  const [exSettings, setExSettings] = useState<Record<string, ExerciseSettings>>({}); // by exercise key
  const [settingsOpen, setSettingsOpen] = useState<Record<string, { step: string; rest: string; note?: string } | undefined>>({});
  const [prev, setPrev] = useState<Record<string, Prev>>({}); // by plan exercise (block) id
  const [orphans, setOrphans] = useState<Orphan[]>([]);
  // Best set ever per exercise (strength estimate, so more reps at the same weight counts too).
  const [bestSet, setBestSet] = useState<Record<string, Best>>({}); // by exercise identity, stored pounds
  const [histFailed, setHistFailed] = useState(false); // past workouts couldn't be read: no targets, and say so
  const [session, setSession] = useState<Session | null>(null);
  const [rows, setRows] = useState<Record<string, SetRow[]>>({});
  const [starting, setStarting] = useState(false);
  // Deload: off by default; on when a "rest of this week" choice on this device covers today.
  // (Read once on the device; the block only renders after the workout loads, so server and client match.)
  const [deloadWeek, setDeloadWeek] = useState(() => typeof window !== 'undefined' && deloadByDefault(getOwn(ACCOUNT.deloadUntil), localDateString()));
  const [deload, setDeload] = useState(deloadWeek);
  const [error, setError] = useState('');
  // A problem with one set is shown under that set, where the person is looking.
  const [rowError, setRowError] = useState<{ key: string; text: string } | null>(null);
  // Effort: plain-language question (on by default) and optional reps in reserve (off by default).
  // Weights are stored in pounds; everything on this screen is in the person's unit.
  const [unit] = useState<Unit>(() => getUnit());
  const [askEffort, setAskEffort] = useState(true);
  const [trackRir, setTrackRir] = useState(false);
  const [efforts, setEfforts] = useState<Record<string, Effort | null>>({}); // by plan exercise (block) id, this workout
  const [effortOpen, setEffortOpen] = useState<Record<string, boolean>>({}); // open to answer or change (by exercise name)
  // Proactive check-ins: at most two exercises per workout (app/lib/effortCheckIns.ts), by plan exercise id.
  const [skipsVersion, setSkipsVersion] = useState(0); // bumped when a check-in is skipped (skips live in localStorage)
  const [lastEffortAt, setLastEffortAt] = useState<Record<string, string>>({}); // by plan exercise (block) id, from past workouts
  const [histReady, setHistReady] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false); // the effort setting is known (no picks before it, none when it's off)
  const [recentSwapIds, setRecentSwapIds] = useState<Set<string> | null>(null);
  // First-workout calibration: after set 1 of a new exercise, adjust the rest of today's sets.
  const [calib, setCalib] = useState<Record<string, { feel: 'light' | 'right' | 'heavy'; weight: number }>>({});
  const [summary, setSummary] = useState<Summary | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [rest, setRest] = useState<Rest | null>(null);
  const [swapFor, setSwapFor] = useState(''); // plan exercise being swapped
  const [swapName, setSwapName] = useState('');
  const [swapId, setSwapId] = useState('');
  const [swapPlan, setSwapPlan] = useState(false);
  const [swapTo, setSwapTo] = useState<PickedExercise | null>(null);
  const [swapRange, setSwapRange] = useState<TypedRange>(null);
  const [swapRows, setSwapRows] = useState<Awaited<ReturnType<typeof loadPlanRows>>>(null); // the whole plan, to see what it would lose
  const [planUndo, setPlanUndo] = useState<{ rowId: string; name: string; id: string | null; sets: number; min: number; max: number; to: string } | null>(null);
  const [swapReason, setSwapReason] = useState<SwapReason | ''>('');
  const [focus, setFocus] = useState(() => lsGet('fl-log-mode') === 'focus');
  const [focusId, setFocusId] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const logIds = useRef<Record<string, string>>({});
  const taps = useRef(tapGuard()); // UX-17: opening the confirm prompt and answering it are separate actions
  // UX-01: Finish was refused because sets were still pending. The message itself is drawn from the live queue below,
  // so it disappears on its own once those sets reach the account.
  const [finishBlocked, setFinishBlocked] = useState(false);
  const [finishing, setFinishing] = useState(false);
  // R-01: Finish waits for saves, and sets can still be logged or corrected meanwhile. So the prompt and summary are
  // built from the workout as it is after the wait (this ref), never from the render where Finish was tapped.
  const latest = useRef({ rows: {} as Record<string, SetRow[]>, orphans: [] as Orphan[], exercises: [] as PlanEx[], deload: false });
  useEffect(() => { latest.current = { rows, orphans, exercises, deload }; }, [rows, orphans, exercises, deload]);
  // After the lifter confirms, set entry pauses (visibly) until the workout is closed, so nothing lands after the count.
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  // Finish and Discard exclude each other: while one is running the other is disabled (and refused, by these refs).
  const [discarding, setDiscarding] = useState(false);
  const discardingRef = useRef(false), finishingRef = useRef(false);
  // UX-02: correcting a saved set from Focus, in place. Values are strings as typed.
  const [editing, setEditing] = useState<{ exId: string; idx: number; weight: string; reps: string; rir: string; error?: string } | null>(null);
  const editAt = useRef(0);
  const [confirmKey, setConfirmKey] = useState<string | null>(null); // a set waiting for "yes, I hit the target"
  const [whyOpen, setWhyOpen] = useState<Record<string, boolean>>({}); // "Why?" details per exercise
  const [openDone, setOpenDone] = useState<Record<string, boolean>>({}); // finished exercises the person unfolded
  const rowsRef = useRef(rows);
  useEffect(() => { rowsRef.current = rows; }, [rows]);

  // Durable saving: mirror the shared outbox and keep each row's saved/local/failed state in step with it.
  const [ob, setOb] = useState(() => getState());
  useEffect(() => subscribe(() => {
    const st = getState(); setOb(st);
    const pend = new Map<string, 'local' | 'failed'>();
    for (const o of st.ops) if (o.kind === 'set') pend.set(o.payload.id, o.failed ? 'failed' : 'local');
    setRows(rs => {
      let changed = false; const out: Record<string, SetRow[]> = {};
      for (const [k, list] of Object.entries(rs)) out[k] = list.map(r => {
        if (!r.done || !r.setId) return r;
        const want = pend.get(r.setId);
        if (r.state === want) return r;
        changed = true; return { ...r, state: want };
      });
      return changed ? out : rs;
    });
  }), []);

  // ---------- loading ----------

  // Plan/workout reads can come back out of order when the person switches quickly. Only the latest is applied, so the
  // workout on screen (and the one Start begins) is always the one picked last.
  const planSeq = useRef(0); const daySeq = useRef(0);
  // #8: how each exercise on this workout is measured, as read from the library, and which exercises' types could not be
  // read (lookup failed, or the row isn't readable). Unknown types are never guessed into the summary's total.
  const typeKnown = useRef<Record<string, string>>({});
  const typeUnknown = useRef<Set<string>>(new Set());
  // The earlier sets the best-so-far was built from (null if they couldn't be read). If a type was unknown when the
  // best was judged and is recovered at Finish, the best is judged again from these, the exercise's own way.
  const bestRows = useRef<Parameters<typeof bestSoFar>[1] | null>(null);
  const loadDayContext = useCallback(async (day: string, activeSession: Session | null) => {
    const seq = ++daySeq.current;
    const { data: exData } = await supabase
      .from('plan_exercises').select('id, exercise_name, exercise_id, target_sets, rep_min, rep_max')
      .eq('workout_day_id', day).order('sort_order');
    if (seq !== daySeq.current) return;
    const sw = readSwaps(activeSession?.id);
    const list = ((exData ?? []) as PlanEx[]).map(e => (sw[e.id] ? { ...e, exercise_name: sw[e.id].name, exercise_id: sw[e.id].id, ...(sw[e.id].rx ? { rep_min: sw[e.id].rx!.min, rep_max: sw[e.id].rx!.max } : {}) } : e));
    setExercises(list);

    // How each exercise is logged (bodyweight, per-hand weights). Missing info = normal weight x reps.
    let trackingById: Record<string, string> = {};
    typeKnown.current = {}; typeUnknown.current = new Set();
    const metaIds = list.map(e => e.exercise_id).filter(Boolean) as string[];
    if (metaIds.length) {
      const { data: mdata } = await supabase.from('exercises').select('id, tracking_type, load_convention, instructions, muscle_group, equipment, mechanic, is_unilateral').in('id', metaIds);
      if (seq !== daySeq.current) return;
      const m: Record<string, { tracking: string; load: string; equipment: string | null; mechanic: string | null; unilateral: boolean; howto: HowToInfo }> = {};
      for (const r of (mdata ?? []) as { id: string; tracking_type: string; load_convention: string; instructions: string | null; muscle_group: string | null; equipment: string | null; mechanic: string | null; is_unilateral: boolean | null }[])
        m[r.id] = { tracking: r.tracking_type, load: r.load_convention, equipment: r.equipment, mechanic: r.mechanic, unilateral: !!r.is_unilateral, howto: { instructions: r.instructions, muscle: r.muscle_group, equipment: r.equipment } };
      setMeta(m);
      trackingById = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.tracking]));
      typeKnown.current = { ...trackingById };
      for (const id of metaIds) if (!(id in m)) typeUnknown.current.add(id);
    } else setMeta({});

    // This person's own step and rest per exercise. Optional: if the table isn't there yet, defaults apply.
    try {
      const keys = list.map(exerciseKey);
      const { data: st, error: stErr } = keys.length ? await supabase.from('exercise_settings').select('exercise_key, weight_step_lb, rest_seconds').in('exercise_key', keys) : { data: [], error: null };
      if (seq !== daySeq.current) return;
      const out: Record<string, ExerciseSettings> = {};
      if (!stErr) for (const r of (st ?? []) as { exercise_key: string; weight_step_lb: number | null; rest_seconds: number | null }[]) out[r.exercise_key] = { weightStepLb: r.weight_step_lb == null ? null : Number(r.weight_step_lb), restSeconds: r.rest_seconds };
      setExSettings(out);
    } catch { setExSettings({}); }

    // History for these exercises, from COMPLETED sessions only: the same newest-first path as Home (lib/liveHistory).
    setHistReady(false);
    const prevMap: Record<string, Prev> = {};
    let lastEff: Record<string, string> = {};
    let bests: Record<string, Best> = {};
    let failed = false;
    if (list.length) {
      const [read, bestRead] = await Promise.all([loadLiveHistory(list, { effort: true }), loadBestRows(list)]);
      if (seq !== daySeq.current) return;
      failed = read.failed;
      const live = liveHistory(list, read.rows, getUnit());
      for (const ex of list) if (live.prev[ex.id]) prevMap[ex.id] = { sets: live.prev[ex.id]! };
      lastEff = live.lastEffortAt;
      // The record to beat: measured the exercise's own way (less assistance, longer holds...). Unknown if unread.
      bests = bestRead.failed ? {} : bestSoFar(list, bestRead.rows, b => measureOf(trackingOr(b.exercise_id ? trackingById[b.exercise_id] : null, b.exercise_name),
        bestRead.rows.filter(r => sameExercise(b, r)).flatMap(r => r.exercise_sets ?? [])));
      bestRows.current = bestRead.failed ? null : bestRead.rows;
      setHistory(failed ? {} : live.sessions);
    } else setHistory({});
    setHistFailed(failed);
    setLastEffortAt(lastEff);
    setHistReady(true);
    setPrev(failed ? {} : prevMap);
    setBestSet(bests);

    // Rows: empty rows for the plan, filled in from any sets already saved in this session.
    // Every saved log is matched to the BLOCK it belongs to (lib/occurrence.ts), never by display name: the same lift
    // can be in a workout twice, each block with its own prescription, sets and effort (FL-01).
    type SavedSet = { id: string; set_number: number; reps: number; weight: number; rir: number | null; set_type?: string | null };
    type SavedLogRow = { id: string; exercise_name: string; exercise_id: string | null; plan_exercise_id?: string | null; target_sets: number | null; target_rep_min: number | null; target_rep_max: number | null; effort: Effort | null; exercise_sets: SavedSet[] | null };
    const saved: Record<string, SavedSet[]> = {};
    const eff: Record<string, Effort | null> = {};
    logIds.current = {};
    let serverLogs: SavedLogRow[] = [];
    let unassigned: Unassigned[] = [];
    let ov: ReturnType<typeof overlay> | null = null;
    if (activeSession) {
      const { data: logs } = await readWithOccurrenceColumns<SavedLogRow[]>(cols => supabase
        .from('exercise_logs').select(`id, exercise_name, exercise_id,${cols ? ' plan_exercise_id,' : ''} target_sets, target_rep_min, target_rep_max, effort, exercise_sets(id, set_number, reps, weight, rir, set_type)`)
        .eq('workout_session_id', activeSession.id));
      serverLogs = (logs ?? []) as SavedLogRow[];
      // How the saved logs' exercises are measured, including exercises no longer in this plan (removed or swapped):
      // without it an assisted set's assistance would read as weight lifted. If this read fails, the sets' own values
      // decide, as before.
      const extraIds = [...new Set(serverLogs.map(l => l.exercise_id).filter((id): id is string => !!id && !(id in trackingById)))];
      if (extraIds.length) {
        const { data: tdata } = await supabase.from('exercises').select('id, tracking_type').in('id', extraIds);
        if (seq !== daySeq.current) return;
        for (const r of (tdata ?? []) as { id: string; tracking_type: string }[]) { trackingById[r.id] = r.tracking_type; typeKnown.current[r.id] = r.tracking_type; }
        for (const id of extraIds) if (!(id in trackingById)) typeUnknown.current.add(id);
      }
      await ensureInit();
      if (seq !== daySeq.current) return;
      ov = overlay(getState().ops, activeSession.id);
      // Logs created on this device but not on the server yet take part in matching too.
      const pendingLogs = ov.logs.filter(l => !serverLogs.some(x => x.id === l.id));
      const pendingCount = (id: string) => ov!.sets.filter(x => x.payload.exercise_log_id === id).length;
      const assigned = assignLogs(activeSession.id, list, [
        ...serverLogs.map(l => ({ id: l.id, exercise_name: l.exercise_name, exercise_id: l.exercise_id, plan_exercise_id: l.plan_exercise_id ?? null, setCount: (l.exercise_sets ?? []).length + pendingCount(l.id) })),
        ...pendingLogs.map(l => ({ id: l.id, exercise_name: l.exercise_name, exercise_id: l.exercise_id, plan_exercise_id: l.plan_exercise_id ?? null, setCount: pendingCount(l.id) })),
      ]);
      logIds.current = assigned.byOcc;
      unassigned = assigned.unassigned;
      for (const ex of list) {
        const l = serverLogs.find(x => x.id === assigned.byOcc[ex.id]);
        if (!l) continue;
        if (l.effort) eff[ex.id] = l.effort;
        saved[ex.id] = l.exercise_sets ?? [];
      }
    }
    let drafts: Record<string, { weight: string; reps: string }[]> = {};
    if (activeSession) { try { drafts = JSON.parse(getOwn(LS.draft(activeSession.id)) ?? '{}'); } catch { drafts = {}; } }
    const next: Record<string, SetRow[]> = {};
    for (const ex of list) {
      // A set goes to the row its number names; duplicates or strays get extra rows. None is hidden or overwritten.
      next[ex.id] = placeSets(saved[ex.id] ?? [], ex.target_sets).map((s, i) => {
        if (s) return { weight: String(show(s.weight, getUnit())), reps: String(s.reps), done: true, setId: s.id, rir: s.rir != null ? String(s.rir) : '', ...(s.set_type === 'warmup' || s.set_type === 'drop' ? { kind: s.set_type } : {}) };
        const d = drafts[ex.id]?.[i];
        return { weight: d?.weight ?? '', reps: d?.reps ?? '', done: false };
      });
    }
    // Anything stored on this device but not yet on the server wins over what the server returned.
    if (activeSession && ov) {
      const o = ov;
      for (const list of Object.values(next)) list.forEach((r, i) => { if (r.setId && o.deleted.has(r.setId)) list[i] = { ...r, done: false, setId: undefined, state: undefined }; });
      for (const p of o.sets) {
        const list = next[p.peId]; if (!list) continue;
        // The same set may already be on a row (synced earlier, edited since): update that row, don't add a second.
        const at = list.findIndex(r => r.setId === p.payload.id);
        const idx = at >= 0 ? at : p.idx;
        while (list.length <= idx) list.push({ weight: '', reps: '', done: false });
        list[idx] = { weight: String(show(p.payload.weight, getUnit())), reps: String(p.payload.reps), done: true, setId: p.payload.id, state: p.failed ? 'failed' : 'local', rir: p.payload.rir != null ? String(p.payload.rir) : '', ...(p.payload.set_type === 'warmup' || p.payload.set_type === 'drop' ? { kind: p.payload.set_type } : {}) };
      }
      // Effort answers still waiting to sync, by the block their log belongs to.
      const blockByLog = Object.fromEntries(Object.entries(logIds.current).map(([pe, id]) => [id, pe]));
      for (const [logId, e] of Object.entries(o.efforts)) if (blockByLog[logId]) eff[blockByLog[logId]] = e;
    }
    // Saved sets that can't be placed in a block are still shown (and counted), never dropped.
    setOrphans(unassigned.map(u => {
      const l = serverLogs.find(x => x.id === u.logId);
      return l ? { logId: l.id, reason: u.reason, name: l.exercise_name, exerciseId: l.exercise_id ?? null, tracking: (l.exercise_id && trackingById[l.exercise_id]) || null, rx: prescriptionText(l.target_sets, l.target_rep_min, l.target_rep_max),
        sets: [...(l.exercise_sets ?? [])].filter(x => !ov?.deleted.has(x.id)).sort((a, b) => a.set_number - b.set_number || a.id.localeCompare(b.id)).map(x => ({ id: x.id, weight: show(x.weight, getUnit()), reps: x.reps, rir: x.rir })) } : null;
    }).filter((x): x is Orphan => !!x && x.sets.length > 0));
    setEfforts(eff);
    setRows(next);
  }, []);

  const loadPlanDays = useCallback(async (pid: string, preferDay?: string) => {
    const seq = ++planSeq.current; ++daySeq.current;
    const stale = () => seq !== planSeq.current;
    const { data: dData } = await supabase
      .from('workout_days').select('id, day_name, sort_order').eq('plan_id', pid).order('sort_order');
    if (stale()) return;
    const list = (dData ?? []) as Day[];
    setDays(list);
    let last: string | null = null;
    if (list.length) {
      const { data: done } = await supabase
        .from('workout_sessions').select('workout_day_id, exercise_logs!inner(exercise_sets!inner(id))')
        .in('workout_day_id', list.map(d => d.id)).not('completed_at', 'is', null)
        .order('completed_at', { ascending: false }).limit(1);
      // Only workouts with at least one logged set count (old empty sessions are ignored).
      last = (done?.[0] as { workout_day_id: string } | undefined)?.workout_day_id ?? null;
    }
    if (stale()) return;
    // Days with no exercises can't be started, so rotation skips them.
    let withExercises = new Set<string>();
    if (list.length) {
      const { data: exDays } = await supabase
        .from('plan_exercises').select('workout_day_id').in('workout_day_id', list.map(d => d.id));
      withExercises = new Set((exDays ?? []).map(r => (r as { workout_day_id: string }).workout_day_id));
    }
    if (stale()) return;
    setEmptyDays(list.filter(d => !withExercises.has(d.id)).map(d => d.id));
    let suggested = nextDayId(list, last, id => withExercises.has(id)) ?? '';
    // Weekly schedule (if on): the same pick Home shows, e.g. today's planned workout.
    try {
      const st = await loadScheduleState(pid, list.map(d => d.id));
      const pick = chooseNext({ ...st, today: localDate(new Date()), rotationNext: suggested || null });
      if (pick.dayId && withExercises.has(pick.dayId)) suggested = pick.dayId;
    } catch { /* the rotation still works without the schedule */ }
    if (stale()) return;
    setSuggestedDayId(suggested);
    const chosen = preferDay ?? suggested;
    setDayId(chosen);
    if (chosen) await loadDayContext(chosen, null);
    else { setExercises([]); setRows({}); }
  }, [loadDayContext]);

  useEffect(() => {
    (async () => {
      try {
        const [{ data: pData, error: pErr }, { data: prefs }] = await Promise.all([
          supabase.from('workout_plans').select('id, name, is_active').order('created_at'),
          supabase.from('user_training_prefs').select('*').maybeSingle(),
        ]);
        if (pErr) { setError('Could not load your plans. Check your connection and reload.'); setPlansFailed(true); setLoading(false); return; }
        const p = prefs as { ask_effort: boolean | null; track_rir: boolean | null; deload_until?: string | null } | null;
        if (p) { setAskEffort(p.ask_effort !== false); setTrackRir(p.track_rir === true); }
        setPrefsReady(true);
        // "Rest of this week as deload" lives on the account (any device); this device keeps a copy for offline.
        if (p && p.deload_until !== undefined) {
          setOwn(ACCOUNT.deloadUntil, p.deload_until);
          const on = deloadByDefault(p.deload_until, localDateString());
          setDeloadWeek(on);
          setDeload(on); // a resumed workout below replaces this with its own saved value
        }
        const planList = (pData ?? []) as Plan[];
        setPlans(planList);
        const savedRest = getOwn(LS.rest);
        const restored = restoreRest(savedRest, Date.now()); // a paused timer comes back paused, however long ago its old end time was
        if (restored) setRest(restored); else if (savedRest) setOwn(LS.rest, null);
        if (planList.length === 0) return;

        // Resume an unfinished workout instead of creating a duplicate.
        const { data: active } = await supabase
          .from('workout_sessions').select('id, workout_day_id, started_at, is_deload, workout_days(plan_id)')
          .is('completed_at', null).order('started_at', { ascending: false }).limit(1);
        const a = active?.[0] as unknown as (Session & { workout_days: { plan_id: string } | { plan_id: string }[] | null }) | undefined;
        if (a) {
          const pid = one(a.workout_days)?.plan_id ?? planList[planList.length - 1].id;
          setPlanId(pid);
          const { data: dData } = await supabase
            .from('workout_days').select('id, day_name, sort_order').eq('plan_id', pid).order('sort_order');
          setDays((dData ?? []) as Day[]);
          const s: Session = { id: a.id, workout_day_id: a.workout_day_id, started_at: a.started_at, is_deload: a.is_deload };
          setSession(s); setDayId(s.workout_day_id);
          setDeload(overlay(getState().ops, s.id).deload ?? !!s.is_deload);
          await loadDayContext(s.workout_day_id, s);
          return;
        }
        const stored = getOwn(LS.plan);
        const pid = pickCurrent(planList, stored)!.id;
        setPlanId(pid);
        await loadPlanDays(pid);
      } catch {
        setError('Could not load your workout. Check your connection and refresh.');
      } finally {
        setPrefsReady(true);
        setLoading(false);
      }
    })();
  }, [loadDayContext, loadPlanDays]);

  // Rest timer tick (elapsed-time based, so it stays correct if the tab sleeps).
  useEffect(() => {
    if (!rest || rest.paused !== undefined) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [rest]);
  useEffect(() => {
    if (!session) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [session]);

  // Rest-end alerts. The countdown always runs from a fixed end time (above). On top of that:
  //  - in-app beep at 0 while Forgeload is on screen (this device setting, default on);
  //  - a server push (if this device turned on rest timer alerts) for when Forgeload is in the background
  //    or the phone is locked. Any change to the timer replaces the scheduled push; skipping, finishing or
  //    pausing cancels it. If Forgeload is still on screen 1.5 s before the end, the push is cancelled and
  //    the beep takes over, so there is one alert, not two. None of this ever blocks logging.
  const restPush = useRef({ on: false, end: null as number | null, handedToBeep: false, beepedFor: null as number | null });
  useEffect(() => { void (async () => { restPush.current.on = (await deviceRegistered()) && (await restAlertsOn()); })(); }, []);
  const sessionIdForPush = session?.id ?? null;
  useEffect(() => {
    const rp = restPush.current;
    const t = setTimeout(() => {
      const active = rest && rest.paused === undefined && rest.end > Date.now() + 1500;
      if (active && rp.on) { if (rp.end !== rest!.end) { scheduleRestAlert(rest!.end, sessionIdForPush); rp.end = rest!.end; rp.handedToBeep = false; } }
      else if (rp.end !== null) { cancelRestAlert(); rp.end = null; }
    }, 400); // coalesces quick taps like +15 s, +15 s
    return () => clearTimeout(t);
  }, [rest, sessionIdForPush]);
  useEffect(() => {
    const again = () => { const rp = restPush.current; if (rp.on && rest && rest.paused === undefined && rest.end > Date.now() + 1500) { scheduleRestAlert(rest.end, sessionIdForPush); rp.end = rest.end; } };
    window.addEventListener('online', again); // lost signal while resting: schedule again once back
    return () => window.removeEventListener('online', again);
  }, [rest, sessionIdForPush]);
  useEffect(() => {
    if (!rest || rest.paused !== undefined) return;
    const rp = restPush.current; const left = rest.end - now;
    const onScreen = typeof document !== 'undefined' && document.visibilityState === 'visible';
    if (onScreen && left <= 1500 && rp.end === rest.end && !rp.handedToBeep) { rp.handedToBeep = true; cancelRestAlert(); rp.end = null; }
    if (onScreen && left <= 0 && rp.beepedFor !== rest.end) { rp.beepedFor = rest.end; if (beepOn()) beep(); }
  }, [now, rest]);

  // Keep unsaved typing so a refresh doesn't lose it.
  useEffect(() => {
    if (!session) return;
    const drafts: Record<string, { weight: string; reps: string }[]> = {};
    for (const [id, rs] of Object.entries(rows)) drafts[id] = rs.map(r => (r.done ? { weight: '', reps: '' } : { weight: r.weight, reps: r.reps }));
    setOwn(LS.draft(session.id), JSON.stringify(drafts));
  }, [rows, session]);

  // ---------- derived ----------

  // Progression engine: one target per exercise (never throws; see app/lib/engine).
  const profiles = useMemo(() => Object.fromEntries(exercises.map(ex => {
    const m = ex.exercise_id ? meta[ex.exercise_id] : undefined;
    const tracking = trackingOr(m?.tracking, ex.exercise_name); // no link, or details that didn't load: a known hold is still seconds
    return [ex.id, buildProfile(m || tracking ? { tracking, equipment: m?.equipment, load: m?.load, mechanic: m?.mechanic } : null, unit, exSettings[exerciseKey(ex)])];
  })), [exercises, meta, unit, exSettings]);
  const targets = useMemo(() => {
    const t: Record<string, Recommendation> = {};
    for (const ex of exercises) {
      const rx = { sets: ex.target_sets, repMin: ex.rep_min, repMax: ex.rep_max };
      t[ex.id] = histFailed ? historyUnavailable(rx, profiles[ex.id])
        : measureUnclear({ linked: !!ex.exercise_id, tracking: meta[ex.exercise_id ?? '']?.tracking, name: ex.exercise_name, max: ex.rep_max }) ? measureUnknown(rx, profiles[ex.id])
        : recommend(history[ex.id] ?? [], rx, profiles[ex.id]);
    }
    return t;
  }, [exercises, history, profiles, histFailed, meta]);

  // Effort check-ins. Recent plan swaps come from the behavior log (best effort: none if it can't load).
  useEffect(() => { void loadEvents(SWAP_DAYS).then(ev => setRecentSwapIds(recentlySwappedIn(ev))); }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- skipsVersion re-reads storage after a skip
  const effortSkips = useMemo(() => (session ? readJson<Record<string, boolean>>(LS.effortSkips(session.id), {}) : {}), [session, skipsVersion]);
  // Picked once per workout from data before today, then fixed (a reload or a swap keeps the same picks).
  const checkInPlan = useMemo(() => {
    if (!session || !prefsReady || !askEffort || !histReady || recentSwapIds === null || !exercises.length) return { map: {} as Record<string, CheckInReason>, fresh: false };
    const stored = readJson<Record<string, CheckInReason> | null>(LS.checkIns(session.id), null);
    if (stored) return { map: stored, fresh: false };
    const asked = readJson<Record<string, string>>(LS.effortAsked, {});
    const sw = readSwaps(session.id);
    const latest = (a?: string, b?: string) => (a && b ? (a > b ? a : b) : a || b || null);
    const picks = pickCheckIns(session.id, exercises.map(ex => ({
      id: ex.id, key: exerciseKey(ex), rx: { sets: ex.target_sets, repMin: ex.rep_min, repMax: ex.rep_max },
      history: history[ex.id] ?? [], lastAskedAt: latest(lastEffortAt[ex.id], asked[exerciseKey(ex)]),
      swapped: !!sw[ex.id] || (!!ex.exercise_id && recentSwapIds.has(ex.exercise_id)),
    })));
    return { map: Object.fromEntries(picks.map(p => [p.id, p.reason])) as Record<string, CheckInReason>, fresh: true };
  }, [session, prefsReady, askEffort, histReady, recentSwapIds, exercises, history, lastEffortAt]);
  const checkIns = checkInPlan.map;
  // Remember the picks for this workout, so a reload or a swap keeps the same questions.
  useEffect(() => {
    if (!session || !checkInPlan.fresh) return;
    setOwn(LS.checkIns(session.id), JSON.stringify(checkInPlan.map));
  }, [session, checkInPlan]);
  /**
   * A picked question counts as asked only once it is actually on screen (FL-15): leaving the workout early, or never
   * reaching that exercise, doesn't use up its turn. Recorded once per block per workout, for this account only.
   */
  function markShown(ex: PlanEx) {
    if (!session) return;
    const shown = readJson<Record<string, string>>(LS.effortShown(session.id), {});
    if (shown[ex.id]) return;
    const at = new Date().toISOString();
    setOwn(LS.effortShown(session.id), JSON.stringify({ ...shown, [ex.id]: at }));
    const asked = readJson<Record<string, string>>(LS.effortAsked, {});
    setOwn(LS.effortAsked, JSON.stringify({ ...asked, [exerciseKey(ex)]: at })); // the rotation moves on even if skipped
  }
  /** This exercise is finished and its check-in question is waiting (on, picked, not answered, not skipped). */
  const effortPending = (ex: PlanEx, rs: SetRow[] = rows[ex.id] ?? []) =>
    askEffort && !!session && !!checkIns[ex.id] && rs.length > 0 && rs.every(r => r.done) && !efforts[ex.id] && !effortSkips[ex.id];

  const restLeft = rest ? (rest.paused ?? Math.max(0, Math.ceil((rest.end - now) / 1000))) : 0;
  const elapsed = session ? Math.max(0, Math.floor((now - Date.parse(session.started_at)) / 1000)) : 0;
  const longOpen = elapsed >= LONG_WORKOUT_MIN * 60;
  const clock = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` : mmss(sec));
  // UX-14: exercises whose tracking type Train can't log. They stay visible (with Swap) but never take a set,
  // and they don't count toward progress or the "not logged" warning at Finish.
  const blockedIds = new Set(exercises.filter(e => unloggable(meta[e.exercise_id ?? '']?.tracking)).map(e => e.id));
  const loggableRows = (all: Record<string, SetRow[]>) => Object.entries(all).filter(([id]) => !blockedIds.has(id)).flatMap(([, v]) => v);
  const doneCount = Object.values(rows).flat().filter(r => r.done).length;
  const orphanSetCount = orphans.reduce((n, o) => n + o.sets.length, 0);
  // A lift that appears more than once today is labeled by block ("block 2 of 2"), on screen and for screen readers.
  const blockOf = useMemo(() => {
    const out: Record<string, { n: number; of: number }> = {};
    const groups = new Map<string, string[]>();
    for (const e of exercises) groups.set(identityOf(e), [...(groups.get(identityOf(e)) ?? []), e.id]);
    for (const ids of groups.values()) if (ids.length > 1) ids.forEach((id, i) => { out[id] = { n: i + 1, of: ids.length }; });
    return out;
  }, [exercises]);
  const exLabel = (ex: PlanEx) => blockOf[ex.id] ? `${ex.exercise_name}, block ${blockOf[ex.id].n} of ${blockOf[ex.id].of}` : ex.exercise_name;
  const dayName = days.find(d => d.id === dayId)?.day_name ?? '';

  // ---------- actions ----------

  /** After a set, keep the next one on screen above the rest timer: the next row, or the next exercise's first row. */
  function bringNextIntoView(ex: PlanEx, i: number, afterQuestion = false) {
    const rs = rowsRef.current[ex.id] ?? [];
    // (rowsRef can lag one render behind: the set just logged, i, counts as done.)
    if (!afterQuestion && askEffort && checkIns[ex.id] && rs.length > 0 && rs.every((r, k) => k === i || r.done) && !efforts[ex.id] && !effortSkips[ex.id]) {
      // The check-in sits right under the last set: keep it in view (rest keeps running). In Focus mode, stay on this exercise.
      if (focus) setFocusId(ex.id);
      setTimeout(() => document.getElementById(`effort-${ex.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 200);
      return;
    }
    const nextHere = rs.findIndex((r, k) => k > i && !r.done);
    const idx = exercises.findIndex(e => e.id === ex.id);
    const nextEx = nextHere >= 0 ? null : exercises.slice(idx + 1).find(e => !blockedIds.has(e.id) && (rowsRef.current[e.id] ?? []).some(r => !r.done));
    if (afterQuestion && focus) setFocusId('');
    const id = focus ? 'focus-entry' : nextHere >= 0 ? `set-${ex.id}-${nextHere}` : nextEx ? `set-${nextEx.id}-${(rowsRef.current[nextEx.id] ?? []).findIndex(r => !r.done)}` : '';
    if (!id) return;
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 120);
  }
  /** "Use 185 lb today": fills the sets not done yet with the lighter option. Nothing is saved until a set is logged. */
  function applyAlternative(ex: PlanEx) {
    const alt = targets[ex.id]?.alternative; if (!alt) return;
    (rowsRef.current[ex.id] ?? []).forEach((r, i) => { if (!r.done) setRow(ex.id, i, { weight: String(alt.weight), reps: String(alt.repsBySet.at(i) ?? alt.repsBySet.at(-1) ?? '') }); });
  }
  /** Saves this person's weight step and rest for one exercise (exercise_settings). */
  async function saveExSettings(ex: PlanEx) {
    const so = settingsOpen[ex.id]; if (!so) return;
    const step = so.step === '' ? null : parseFloat(so.step), rest = so.rest === '' ? null : parseInt(so.rest, 10);
    const stepBad = step === null ? null : stepProblem(step, unit); // e.g. 0.05 kg: refused here, with the reason
    if (stepBad) { setSettingsOpen(o => ({ ...o, [ex.id]: { ...so, note: stepBad } })); return; }
    if (rest !== null && (!Number.isFinite(rest) || rest < 15 || rest > 900)) { setSettingsOpen(o => ({ ...o, [ex.id]: { ...so, note: 'Rest must be between 15 and 900 seconds.' } })); return; }
    const key = exerciseKey(ex);
    const row = { exercise_key: key, weight_step_lb: step === null ? null : toLb(step, unit), rest_seconds: rest, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('exercise_settings').upsert(row, { onConflict: 'user_id,exercise_key' });
    if (error) { setSettingsOpen(o => ({ ...o, [ex.id]: { ...so, note: 'Could not save that. Check your connection and try again.' } })); return; }
    setExSettings(m => ({ ...m, [key]: { weightStepLb: row.weight_step_lb, restSeconds: rest } }));
    setSettingsOpen(o => ({ ...o, [ex.id]: undefined }));
  }
  function startRest(seconds: number) {
    const r = { end: clockNow() + seconds * 1000, total: seconds };
    setNow(clockNow()); setRest(r); setOwn(LS.rest, JSON.stringify(r));
  }
  function adjustRest(delta: number) {
    if (!rest) return;
    const r = rest.paused !== undefined ? { ...rest, paused: Math.max(0, rest.paused + delta) } : { ...rest, end: Math.max(Date.now(), rest.end + delta * 1000) };
    setRest(r); setOwn(LS.rest, JSON.stringify(r));
  }
  function togglePause() {
    if (!rest) return;
    const r: Rest = rest.paused !== undefined ? { end: Date.now() + rest.paused * 1000, total: rest.total } : { ...rest, paused: restLeft };
    setNow(Date.now()); setRest(r); setOwn(LS.rest, JSON.stringify(r));
  }
  function toggleFocus() {
    const turningOn = !focus;
    setFocus(f => { lsSet('fl-log-mode', f ? 'standard' : 'focus'); return !f; }); setFocusId('');
    // Land on the set entry, not wherever the list happened to be scrolled.
    if (turningOn && session) setTimeout(() => document.getElementById('focus-entry')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 150);
  }
  function stopRest() { setRest(null); setOwn(LS.rest, null); }

  async function changePlan(pid: string) {
    setPlanId(pid); setShowPicker(false); void setCurrentPlan(pid);
    await loadPlanDays(pid);
  }
  async function changeDay(id: string) {
    setDayId(id); setShowPicker(false);
    await loadDayContext(id, null);
  }

  async function startWorkout() {
    if (starting || !dayId) return;
    setStarting(true); setError('');
    try {
      // Re-check for an unfinished session (double-tap, second device) before creating another.
      const { data: existing } = await supabase
        .from('workout_sessions').select('id, workout_day_id, started_at, is_deload')
        .is('completed_at', null).order('started_at', { ascending: false }).limit(1);
      let s = existing?.[0] as Session | undefined;
      if (!s) {
        const { data, error: err } = await supabase
          .from('workout_sessions').insert([{ workout_day_id: dayId, session_date: localDateString(), is_deload: deload }])
          .select('id, workout_day_id, started_at, is_deload').single();
        if (err || !data) throw err ?? new Error('no session');
        s = data as Session;
      }
      setSession(s); setDayId(s.workout_day_id);
      setDeload(overlay(getState().ops, s.id).deload ?? !!s.is_deload);
      await loadDayContext(s.workout_day_id, s);
    } catch {
      setError('Could not start the workout. Check your connection and try again.');
    } finally {
      setStarting(false);
    }
  }

  /** Mark this workout as a deload (or not). Saved through the outbox, so it works offline. Never blocks logging. */
  function toggleDeload(on: boolean) {
    if (closingRef.current) return; // the workout is being closed with the Deload setting it was confirmed with
    setDeload(on);
    if (!on && deloadWeek) { setDeloadWeek(false); setOwn(ACCOUNT.deloadUntil, null); void savePrefs({ deload_until: null }); }
    if (session) { addOp({ opId: newId(), kind: 'deload', sessionId: session.id, at: clockNow(), isDeload: on }); void syncNow(); }
  }
  function toggleDeloadWeek(on: boolean) {
    setDeloadWeek(on);
    const until = on ? weekEnd(localDateString()) : null;
    setOwn(ACCOUNT.deloadUntil, until);
    void savePrefs({ deload_until: until }); // to the account, so other devices follow; the device copy covers offline
    if (on && !deload) toggleDeload(true);
  }

  /**
   * The log for this BLOCK in this workout: one per exercise occurrence, never shared by two blocks of the same lift
   * (FL-01). Its id is derived from (workout, block, exercise), so every device computes the same one; it snapshots
   * this block's own name, library id, prescription and position. Created on the device and queued.
   */
  function logIdFor(ex: PlanEx): string {
    const have = logIds.current[ex.id];
    if (have) return have;
    const id = occurrenceLogId(session!.id, ex.id, identityOf(ex));
    logIds.current[ex.id] = id;
    addOp({ opId: newId(), kind: 'log', sessionId: session!.id, at: clockNow(), payload: {
      id, workout_session_id: session!.id, exercise_name: ex.exercise_name, exercise_id: ex.exercise_id,
      target_sets: ex.target_sets, target_rep_min: ex.rep_min, target_rep_max: ex.rep_max,
      plan_exercise_id: ex.id, sort_order: Math.max(0, exercises.findIndex(e => e.id === ex.id)),
    } });
    return id;
  }

  async function doSwap(ex: PlanEx) {
    if (!session) return;
    if (!swapId) return setError('Pick an exercise from the list to swap to.');
    if (swapId === ex.exercise_id) return setError('That is the same exercise.');
    setError('');
    const to = { id: swapId, name: swapName.trim() }, impact = swapImpactOf(ex), typed = impact && effectiveRange(impact, swapRange);
    const rx = typed ? parsePrescription(String(ex.target_sets), typed.min, typed.max) : null;
    if (rx?.problem) return setError(rx.problem);
    const sw = readSwaps(session.id); const orig = sw[ex.id] ?? { fromName: ex.exercise_name, fromId: ex.exercise_id };
    if (swapPlan) {
      // The plan's own row, for Undo: after a swap for today it differs from what's on screen.
      const { data: was } = await supabase.from('plan_exercises').select('exercise_name, exercise_id, target_sets, rep_min, rep_max').eq('id', ex.id).maybeSingle();
      const { error: err } = await supabase.from('plan_exercises').update({ exercise_name: to.name, exercise_id: to.id, ...(rx ? { rep_min: rx.repMin, rep_max: rx.repMax } : {}) }).eq('id', ex.id);
      if (err) return setError('Could not change your plan. Check your connection and try again.');
      const w = was as { exercise_name: string; exercise_id: string | null; target_sets: number; rep_min: number; rep_max: number } | null;
      setPlanUndo(w ? { rowId: ex.id, name: w.exercise_name, id: w.exercise_id, sets: w.target_sets, min: w.rep_min, max: w.rep_max, to: to.name } : null);
      delete sw[ex.id];
    } else sw[ex.id] = { name: to.name, id: to.id, fromName: orig.fromName, fromId: orig.fromId, ...(rx ? { rx: { min: rx.repMin, max: rx.repMax } } : sw[ex.id]?.rx ? { rx: sw[ex.id].rx } : {}) };
    setOwn(LS.swaps(session.id), JSON.stringify(sw));
    const d = readDrafts(session.id); delete d[ex.id]; setOwn(LS.draft(session.id), JSON.stringify(d)); // typed numbers belonged to the old exercise
    logEvent('swap', { from: { id: ex.exercise_id, name: ex.exercise_name }, to, scope: swapPlan ? 'plan' : 'today', ...(swapReason ? { reason: swapReason } : {}) });
    setSwapFor(''); setSwapName(''); setSwapId(''); setSwapPlan(false); setSwapReason(''); setSwapTo(null); setSwapRange(null);
    await loadDayContext(session.workout_day_id, session);
  }
  const swapImpactOf = (ex: PlanEx) => (swapTo ? swapImpact({ name: ex.exercise_name, tracking: meta[ex.exercise_id ?? '']?.tracking }, swapTo,
    [{ id: ex.id, day: days.find(d => d.id === dayId)?.day_name ?? 'this workout', sets: ex.target_sets, repMin: ex.rep_min, repMax: ex.rep_max }], swapRows?.rows ?? null) : null);
  /** Undo a plan change made from here: the exercise and its sets and range go back together. */
  async function undoPlanSwap() {
    if (!planUndo || !session) return;
    const u = planUndo, { error: err } = await supabase.from('plan_exercises').update({ exercise_name: u.name, exercise_id: u.id, target_sets: u.sets, rep_min: u.min, rep_max: u.max }).eq('id', u.rowId);
    if (err) return setError('Could not undo. Check your connection and try again.');
    setPlanUndo(null); setError('');
    await loadDayContext(session.workout_day_id, session);
  }
  function setRow(exId: string, i: number, patch: Partial<SetRow>) {
    setRows(r => ({ ...r, [exId]: r[exId].map((row, idx) => (idx === i ? { ...row, ...patch } : row)) }));
  }

  /** What this set would be logged as. Numbers not typed come from today's target (or last time) and count as suggestions. */
  function entryFor(ex: PlanEx, i: number, row: SetRow): Entry {
    const t = targets[ex.id];
    const p = prev[ex.id]?.sets[i] ?? prev[ex.id]?.sets.at(-1);
    const tReps = t?.repsBySet?.at(i) ?? t?.repsBySet?.at(-1);
    return resolveEntry({ typedWeight: row.weight, typedReps: row.reps, targetWeight: t?.weight ?? null, targetReps: tReps ?? null,
      prevWeight: t?.weight == null ? p?.weight ?? null : null, prevReps: t?.action === 'review' ? p?.reps ?? null : null, emptyWeightIsZero: profiles[ex.id]?.load !== 'external' });
  }
  const entryText = (ex: PlanEx, e: Entry) => !e.ok ? '' : `${e.weight === 0 && profiles[ex.id]?.load !== 'external' ? 'Bodyweight' : `${e.weight} ${unitLabel(unit)}`} × ${e.reps}${profiles[ex.id]?.measure === 'seconds' ? 's' : ''}`;

  /** `confirmed`: the tap itself named the numbers ("Yes, I did that", "Hit target: 100 lb × 10"), so suggestions may be
   *  saved. `group`: Focus's big button, which stays in place while the set under it changes (see lib/tapGuard). */
  async function toggleSet(ex: PlanEx, i: number, confirmed = false, group?: string) {
    unlockAudio(); // a tap: lets the rest-end beep play later
    if (!session || closingRef.current) return;
    if (blockedIds.has(ex.id)) return; // UX-14: never log an unsupported type as weight × reps
    const key = `${ex.id}:${i}`;
    const t0 = clockNow();
    if (!taps.current.allow(key, confirmed ? 'confirm' : 'toggle', t0, group)) return; // double taps: see lib/tapGuard
    setError(''); setRowError(null);
    const row = rowsRef.current[ex.id][i];
    if (row.state === 'failed') { void syncNow(true); return; } // ↻ means retry, never undo
    if (row.done) {
      if (confirmed) return; // answering "log the target?" never undoes a set
      if (row.setId) addOp({ opId: newId(), kind: 'del', sessionId: session.id, at: t0, peId: ex.id, idx: i, setId: row.setId });
      setRow(ex.id, i, { done: false, setId: undefined, state: undefined });
      taps.current.committed(key, t0);
      void syncNow();
      return;
    }
    // A suggested number is saved only after an explicit "yes": a target is never silently recorded as performance.
    const t = targets[ex.id];
    const e = entryFor(ex, i, row);
    if (!e.ok) {
      setRowError({ key, text: `Enter the ${e.missing.join(' and ')} for set ${i + 1} first.` });
      return;
    }
    if (e.suggested && !confirmed && confirmKey !== key) { setConfirmKey(key); taps.current.opened(key, t0); return; }
    setConfirmKey(null);
    const { weight, reps } = e;
    // Stored on the device first (survives refresh and app close), then synced. Shown as saved to
    // the account only after the server confirms.
    const logId = logIdFor(ex);
    const setId = row.setId ?? newId();
    addOp({ opId: newId(), kind: 'set', sessionId: session.id, at: t0, peId: ex.id, idx: i,
      payload: { id: setId, exercise_log_id: logId, set_number: i + 1, reps, weight: toLb(weight, unit), completed: true, set_type: row.kind ?? 'working', ...(trackRir ? { rir: rirValue(row.rir) } : {}) } });
    setRow(ex.id, i, { weight: String(weight), reps: String(reps), done: true, setId, state: 'local' });
    taps.current.committed(key, t0, group);
    startRest(t.restSeconds);
    bringNextIntoView(ex, i);
    void syncNow();
  }

  /** UX-02: save a correction to a set that is already logged. Same set (same id, block, number, type); the RIR is
   *  whatever the editor shows, which starts as the saved one. Queued like any set, so it survives no signal and a
   *  refresh, and replaces a not-yet-sent version of the same set. The rest timer is left alone. */
  function saveEdit(ex: PlanEx) {
    if (!session || !editing || editing.exId !== ex.id || closingRef.current) return;
    const now = clockNow();
    if (now - editAt.current < 600) return; // a double tap on Save is one save
    const row = rowsRef.current[ex.id]?.[editing.idx];
    if (!row?.done || !row.setId) { setEditing(null); return; }
    const bwLift = profiles[ex.id]?.load !== 'external';
    const w = editing.weight === '' && bwLift ? 0 : parseFloat(editing.weight);
    const r = parseInt(editing.reps, 10);
    if (!Number.isFinite(w) || w < 0) return setEditing(v => v && { ...v, error: 'Enter the weight.' });
    if (!Number.isFinite(r) || r < 1) return setEditing(v => v && { ...v, error: `Enter the ${profiles[ex.id]?.measure === 'seconds' ? 'seconds' : 'reps'}.` });
    editAt.current = now;
    addOp({ opId: newId(), kind: 'set', sessionId: session.id, at: now, peId: ex.id, idx: editing.idx,
      payload: { id: row.setId, exercise_log_id: logIdFor(ex), set_number: editing.idx + 1, reps: r, weight: toLb(w, unit), completed: true, set_type: row.kind ?? 'working', ...(trackRir ? { rir: rirValue(editing.rir) } : {}) } });
    setRow(ex.id, editing.idx, { weight: String(w), reps: String(r), rir: editing.rir, state: 'local' });
    setEditing(null);
    void syncNow();
  }

  /** Save the plain-language effort answer for this exercise (queued like a set, so it survives no signal). */
  function answerEffort(ex: PlanEx, e: Effort) {
    if (!session) return;
    const logId = logIdFor(ex);
    addOp({ opId: newId(), kind: 'effort', sessionId: session.id, at: clockNow(), logId, effort: e });
    const wasPending = effortPending(ex);
    setEfforts(m => ({ ...m, [ex.id]: e }));
    setEffortOpen(m => ({ ...m, [ex.id]: false }));
    // The finished card folds to one line, which moves the page up: bring the next exercise back on screen.
    if (wasPending) bringNextIntoView(ex, (rowsRef.current[ex.id] ?? []).length - 1, true);
    void syncNow();
  }
  function skipEffort(ex: PlanEx) {
    const wasPending = effortPending(ex);
    setEffortOpen(m => ({ ...m, [ex.id]: false }));
    if (!session || !wasPending) return;
    setOwn(LS.effortSkips(session.id), JSON.stringify({ ...effortSkips, [ex.id]: true })); setSkipsVersion(v => v + 1);
    bringNextIntoView(ex, (rowsRef.current[ex.id] ?? []).length - 1, true);
  }

  function addSet(ex: PlanEx) {
    setRows(r => ({ ...r, [ex.id]: [...r[ex.id], { weight: '', reps: '', done: false }] }));
  }
  function removeLastSet(ex: PlanEx) {
    setRows(r => {
      const rs = r[ex.id];
      if (rs.length <= 1 || rs[rs.length - 1].done) return r;
      return { ...r, [ex.id]: rs.slice(0, -1) };
    });
  }

  async function discardWorkout() {
    if (!session || discardingRef.current || finishingRef.current || closingRef.current) return;
    discardingRef.current = true; setDiscarding(true);
    try {
      const { data: logs } = await supabase.from('exercise_logs').select('id').eq('workout_session_id', session.id);
      const ids = (logs ?? []).map(l => (l as { id: string }).id);
      if (ids.length) await supabase.from('exercise_sets').delete().in('exercise_log_id', ids);
      await supabase.from('exercise_logs').delete().eq('workout_session_id', session.id);
      const { error: err } = await supabase.from('workout_sessions').delete().eq('id', session.id);
      if (err) throw err;
      dropSession(session.id); // explicit discard: pending writes for this workout are no longer wanted
      setOwn(LS.draft(session.id), null); stopRest();
      setSession(null); await loadPlanDays(planId);
    } catch {
      setError('Could not discard the workout. Try again.');
    } finally {
      discardingRef.current = false; setDiscarding(false);
    }
  }

  /** Sync, and if a sync is already running (the set just logged), wait for it and try again, up to `ms`. */
  async function settle(ms: number): Promise<boolean> {
    const end = clockNow() + ms;
    let ok = await syncNow();
    while (!ok && clockNow() < end) {
      const st = getState();
      if (st.syncing) {
        await new Promise<void>(res => {
          let over = false; const stop = () => { if (over) return; over = true; un(); clearTimeout(tm); res(); };
          const un = subscribe(() => { if (!getState().syncing) stop(); });
          const tm = setTimeout(stop, Math.max(0, end - clockNow()));
        });
      } else if (!st.online || !st.ops.length || st.ops.some(o => o.failed)) break; // waiting won't help: say so
      else await new Promise(r => setTimeout(r, 400)); // a set logged during the last sync: send it too
      ok = await syncNow();
    }
    return ok;
  }

  async function finishWorkout() {
    if (!session || finishingRef.current || closingRef.current || discardingRef.current) return;
    if (doneCount === 0 && orphanSetCount === 0) {
      if (confirm('No sets are logged. Discard this workout?')) await discardWorkout();
      return;
    }
    finishingRef.current = true; setFinishing(true); setFinishBlocked(false); setError('');
    const synced = await settle(8000);
    finishingRef.current = false; setFinishing(false);
    if (!synced && forSession(getState().ops, session.id).length) { setFinishBlocked(true); return; }
    // The workout as it is now, including anything logged, corrected or undone while Finish waited (R-01).
    const { rows, orphans, exercises, deload } = latest.current;
    // Every set was undone during the wait (legacy sets count as logged): an empty workout is discarded, not finished.
    if (loggableRows(rows).every(r => !r.done) && orphans.every(o => o.sets.length === 0)) {
      if (confirm('No sets are logged. Discard this workout?')) await discardWorkout();
      return;
    }
    const unchecked = loggableRows(rows).filter(r => !r.done).length;
    if (unchecked > 0 && !confirm(`${unchecked} set${unchecked === 1 ? '' : 's'} not checked off will be skipped. Finish workout?`)) return;
    // From here to the summary, set entry pauses, so the summary is exactly what was confirmed and saved.
    closingRef.current = true; setClosing(true);
    const reopen = (msg: string) => { closingRef.current = false; setClosing(false); setError(msg); };
    if (!(await settle(8000)) && forSession(getState().ops, session.id).length) { closingRef.current = false; setClosing(false); setFinishBlocked(true); return; }
    try {
      const { error: err } = await supabase.from('workout_sessions')
        .update({ completed_at: new Date().toISOString() }).eq('id', session.id);
      if (err) throw err;
    } catch {
      reopen('Could not finish the workout. Your sets are saved. Check your connection and try again.');
      return;
    }
    // The workout is finished and every set is saved. If some exercise types couldn't be read when the workout loaded,
    // try once more (briefly) so the summary can be exact; if that fails too, the total is shown as unavailable (#8).
    const unknownAtLoad = new Set(typeUnknown.current); // types the best-so-far was judged without
    if (typeUnknown.current.size) {
      const ids = [...typeUnknown.current];
      const res = await Promise.race([
        supabase.from('exercises').select('id, tracking_type').in('id', ids).then(r => (r.error ? null : r.data as { id: string; tracking_type: string }[] | null), () => null),
        new Promise<null>(res => setTimeout(() => res(null), 4000)),
      ]);
      for (const r of res ?? []) { typeKnown.current[r.id] = r.tracking_type; typeUnknown.current.delete(r.id); }
    }
    const trackingOf = (id: string | null | undefined) => (id ? typeKnown.current[id] ?? meta[id]?.tracking ?? null : null);
    const unknownType = (id: string | null | undefined) => !!id && typeUnknown.current.has(id);
    // Summary. Volume is plain weight x reps; it is not a measure of strength or muscle gain.
    let sets = 0, volume = 0, volumeUnknown = false;
    const unknownLifts = new Set<string>();
    const kindOf = (ex: PlanEx, rs: SetRow[]) => measureOf(trackingOr(trackingOf(ex.exercise_id), ex.exercise_name), rs.filter(r => r.done).map(r => ({ weight: parseFloat(r.weight) || 0 })));
    const prs: Summary['prs'] = [];
    // Every saved set counts exactly once (by set id): sets in blocks, plus any shown under "Also saved in this workout".
    // A lift done in two blocks is ONE exercise with one best set to compare (FL-01).
    const counted = new Set<string>();
    const lifts = new Map<string, { name: string; sets: { weight: number; reps: number }[] }>();
    // Total lifted counts in the same pass, so a set is added at most once wherever it is shown. `weighted`: the set's
    // exercise is measured as weight x reps (external load), the only kind where that product means weight moved.
    // `unknown`: the set's exercise type couldn't be read, so whether w x n is weight moved is not known (#8).
    const add = (key: string, name: string, w: number, n: number, setId?: string, setType?: string | null, weighted = false, unknown = false) => {
      if (setId) { if (counted.has(setId)) return; counted.add(setId); }
      sets++;
      if (unknown) { unknownLifts.add(key); if (w > 0) volumeUnknown = true; }
      else if (weighted) volume += w * n;
      const lift = lifts.get(key) ?? { name, sets: [] }; lifts.set(key, lift);
      if (countsForRecords({ reps: n, set_type: setType })) lift.sets.push({ weight: toLb(w, unit), reps: n }); // stored pounds, like the best so far
    };
    // Weight moved: only where weight x reps means something (external loads); not assistance, holds or added load.
    for (const ex of exercises) {
      const rs = rows[ex.id] ?? [], weighted = kindOf(ex, rs) === 'load';
      for (const r of rs.filter(r => r.done)) add(identityOf(ex), ex.exercise_name, parseFloat(r.weight) || 0, parseInt(r.reps, 10) || 0, r.setId, r.kind, weighted, unknownType(ex.exercise_id));
    }
    // Sets under "Also saved in this workout" (legacy sets, or sets for exercises no longer in the plan): same rule,
    // judged by that exercise's own tracking (loaded with the workout), otherwise by its sets. Weights are already in
    // the display unit, like the rows.
    // They belong to the same lift as a block with the same exercise (#6): one exercise, one best set to compare. A
    // legacy set with no exercise id joins the block whose exercise has the same name, if exactly one does.
    const orphanKey = (o: Orphan) => {
      if (o.exerciseId) return identityOf({ exercise_id: o.exerciseId, exercise_name: o.name });
      const same = [...new Set(exercises.filter(e => normalizeName(e.exercise_name) === normalizeName(o.name)).map(identityOf))];
      return same.length === 1 ? same[0] : identityOf({ exercise_id: null, exercise_name: o.name });
    };
    const orphanTracking: Record<string, string | null> = {};
    const orphanWeights: Record<string, { weight: number }[]> = {};
    const countedBefore = counted.size;
    for (const o of orphans) {
      const key = orphanKey(o), tracking = trackingOr(o.tracking ?? trackingOf(o.exerciseId), o.name);
      orphanTracking[key] ??= tracking; (orphanWeights[key] ??= []).push(...o.sets.map(x => ({ weight: x.weight })));
      const weighted = measureOf(tracking, o.sets) === 'load';
      for (const x of o.sets) add(key, o.name, x.weight, x.reps, x.id, null, weighted, !tracking && unknownType(o.exerciseId));
    }
    const exCount = lifts.size;
    const unplaced = counted.size - countedBefore;
    for (const [key, lift] of lifts) {
      if (unknownLifts.has(key)) continue; // no record judged for a lift whose type is unknown: it could be wrong
      const ex = exercises.find(e => identityOf(e) === key);
      let before: Best | undefined = bestSet[key];
      // A lift with sets in a block is measured as before; a lift with only older sets (or both) also uses those sets'
      // tracking and weights, so a lift seen only under "Also saved" is never misread as bodyweight.
      const kind = ex && !orphanWeights[key] ? kindOf(ex, rows[ex.id] ?? [])
        : measureOf(trackingOr(trackingOf(ex?.exercise_id) ?? orphanTracking[key], lift.name),
          [...(ex ? (rows[ex.id] ?? []).filter(r => r.done).map(r => ({ weight: parseFloat(r.weight) || 0 })) : []), ...(orphanWeights[key] ?? [])]);
      // The type was unknown when the best so far was judged (guessed from weights) and is known now: judge it again,
      // from the same earlier sets, the exercise's own way. If those sets weren't read, the best can't be verified:
      // no record (a guessed best could make 40 lb assistance "beat" 60 lb).
      if (unknownAtLoad.has(key)) {
        before = bestRows.current ? bestSoFar([ex ?? { id: key, exercise_id: key, exercise_name: lift.name }], bestRows.current, () => kind)[key] : undefined;
        if (!bestRows.current) continue;
      }
      const top = bestOf(kind, lift.sets);
      // A record only when this workout beat the best so far the exercise's own way (more assistance never counts).
      if (!deload && top && before && better(kind, top, before)) prs.push({ name: lift.name, now: setText(kind, top, unit), before: setText(kind, before, unit) });
    }
    const firstTime = Object.keys(bestSet).length === 0;
    const minutes = Math.max(1, Math.round((Date.now() - new Date(session.started_at).getTime()) / 60000));
    setSummary({ dayName, minutes, exercises: exCount, sets, volume: volumeUnknown ? null : Math.round(volume), prs, firstTime, unplaced });
    setOwn(LS.draft(session.id), null); stopRest();
    setSession(null);
    closingRef.current = false; setClosing(false);
    await loadPlanDays(planId);
  }

  // ---------- render ----------

  const allRows = loggableRows(rows);
  // Sets that couldn't be placed in a block are saved sets too: they count, so the total matches the record.
  const orphanSets = orphans.reduce((n, o) => n + o.sets.length, 0);
  const totalSets = allRows.length + orphanSets, doneSets = allRows.filter(r => r.done).length + orphanSets;
  const currentEx = session ? exercises.find(e => !blockedIds.has(e.id) && (rows[e.id] ?? []).some(r => !r.done))?.id : undefined;

  const card = 'rounded-2xl bg-fl-s1 border border-fl-line p-4';
  // Typed numbers: bright and semi-bold. Suggested numbers (placeholders): dimmer and regular weight, still readable.
  const inputCls = 'h-12 w-full min-w-0 rounded-xl border border-fl-field bg-fl-bg text-center text-xl font-semibold tabular-nums text-fl-tx outline-none placeholder:font-normal placeholder:text-fl-tx2/75 focus:border-fl-acc focus-visible:ring-2 focus-visible:ring-fl-acc/50 disabled:opacity-40';

  /**
   * Effort, in plain words (not reps in reserve). Asked by itself only for this workout's check-ins (at most two),
   * once the exercise is finished; any exercise can be rated by hand. Optional, never blocks logging or the rest timer.
   */
  const effortBlock = (ex: PlanEx, rs: SetRow[]) => {
    if (!session || !rs.length) return null;
    const complete = rs.every(r => r.done);
    const doneAny = rs.some(r => r.done);
    const chosen = efforts[ex.id];
    const open = effortOpen[ex.id];
    const pending = effortPending(ex, rs);
    if (chosen && !open) return (
      <p className="mt-2 flex items-center text-sm text-fl-tx2">Felt: <span className="ml-1 font-semibold text-fl-tx">{EFFORTS.find(e => e.id === chosen)?.title}</span>
        <button onClick={() => setEffortOpen(m => ({ ...m, [ex.id]: true }))} className="-my-2 ml-1 h-11 min-w-11 px-2 underline underline-offset-2">Change</button></p>
    );
    if (open || pending) return (
      <div id={`effort-${ex.id}`} className="mt-3 scroll-mb-[150px] rounded-xl bg-fl-s2 p-3" role="group" aria-label={`How challenging was ${exLabel(ex)}?`}>
        {pending && <OnShown onShown={() => markShown(ex)} />}
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <p className="font-semibold">How challenging was that?</p>
          <span className="shrink-0 text-xs text-fl-tx2">Optional</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {EFFORTS.map(e => (
            <button key={e.id} onClick={() => answerEffort(ex, e.id)} aria-pressed={chosen === e.id}
              className={`min-h-12 rounded-lg border px-2.5 py-2 text-left text-sm ${chosen === e.id ? 'border-fl-acc bg-fl-tint' : 'border-fl-line bg-fl-s1'}`}>
              <span className="block font-semibold">{e.title}</span>{e.sub && <span className="block text-xs text-fl-tx2">{e.sub}</span>}
            </button>
          ))}
        </div>
        <button onClick={() => skipEffort(ex)} className="mt-1 h-11 text-sm text-fl-tx2 underline-offset-2 hover:underline">{chosen ? 'Keep my answer' : pending ? 'Not now' : 'Cancel'}</button>
      </div>
    );
    // Rate by hand: any exercise with a logged set (in Focus mode, only once it's finished, to keep logging clean).
    if (!doneAny || (focus && !complete)) return null;
    return <button onClick={() => setEffortOpen(m => ({ ...m, [ex.id]: true }))} className="-mb-2 mt-1 h-11 text-sm text-fl-tx2 underline underline-offset-2">Rate effort</button>;
  };
  /** One tap after the first set of a brand-new exercise; prefills the remaining sets. */
  const calibBlock = (ex: PlanEx, rs: SetRow[], bw: boolean) => {
    const t = targets[ex.id];
    if (!session || bw || t?.action !== 'start' || rs.length < 2 || !rs[0].done) return null;
    const done = calib[ex.id];
    if (done) return rs.some(r => !r.done) ? (
      <p role="status" className="mt-3 text-sm text-fl-tx2">Next sets: <span className="font-semibold text-fl-tx">{done.weight} {unitLabel(unit)}</span>. Next time&apos;s target comes from what you lift today.</p>
    ) : null;
    if (rs[1].done) return null;
    const w = parseFloat(rs[0].weight) || 0;
    const step = profiles[ex.id]?.step ?? stepFor(unit);
    const delta = Math.max(step, Math.round((w * 0.1) / step) * step);
    const pick = (feel: 'light' | 'right' | 'heavy') => {
      const nw = Math.round((feel === 'light' ? w + delta : feel === 'heavy' ? Math.max(0, w - delta) : w) * 10) / 10;
      rs.forEach((r, i) => { if (i > 0 && !r.done && (r.weight === '' || r.weight === rs[0].weight)) setRow(ex.id, i, { weight: String(nw) }); });
      setCalib(m => ({ ...m, [ex.id]: { feel, weight: nw } }));
    };
    return (
      <div className="mt-3 rounded-xl bg-fl-s2 p-3" role="group" aria-label={`How did the first set of ${exLabel(ex)} feel?`}>
        <p className="font-semibold">How did that first set feel?</p>
        <p className="mb-2 text-xs text-fl-tx2">We&apos;ll set the weight for your next sets.</p>
        <div className="grid grid-cols-3 gap-2">
          {([['light', 'Too light', `+${delta}`], ['right', 'About right', 'same'], ['heavy', 'Too heavy', `-${delta}`]] as const).map(([k, title, sub]) => (
            <button key={k} onClick={() => pick(k)} className="min-h-12 rounded-lg border border-fl-line bg-fl-s1 px-2 py-2 text-sm">
              <span className="block font-semibold">{title}</span><span className="block text-xs text-fl-tx2">{sub === 'same' ? 'keep it' : `${sub} ${unitLabel(unit)}`}</span>
            </button>
          ))}
        </div>
      </div>
    );
  };
  const rirNote = <p className="mb-2 text-xs text-fl-tx2">RIR (optional): how many more clean reps you could have done. 0 = none left.</p>;

  if (loading) return <main className="mx-auto max-w-xl px-4 pt-6 text-fl-tx"><p className="text-fl-tx2">Loading your workout...</p></main>;

  if (summary) {
    return (
      <main className="mx-auto max-w-xl px-4 pb-28 pt-6 text-fl-tx">
        <h1 className="mb-1 text-3xl font-bold">Workout done</h1>
        <p className="mb-5 text-fl-tx2">{summary.dayName}</p>
        {summary.prs.length > 0 && (
          <section className="mb-4 rounded-2xl border border-fl-acc/50 bg-fl-tint p-4">
            <div className="mb-2 flex items-center gap-2 font-bold"><Icon name="star" size={20} filled className="text-fl-acc" />{summary.prs.length === 1 ? 'New record' : `${summary.prs.length} new records`}</div>
            <ul className="space-y-1.5">
              {summary.prs.map(p => <li key={p.name} className="text-sm"><span className="font-semibold">{p.name}: {p.now}</span> <span className="text-fl-tx2">(best was {p.before})</span></li>)}
            </ul>
          </section>
        )}
        {summary.firstTime && (
          <section className="mb-4 rounded-2xl border border-fl-acc/50 bg-fl-tint p-4">
            <div className="mb-1 flex items-center gap-2 font-bold"><Icon name="star" size={20} filled className="text-fl-acc" />Starting numbers saved</div>
            <p className="text-sm text-fl-tx2">Next time, every exercise shows what you did today and a target to beat.</p>
          </section>
        )}
        <div className="mb-4 grid grid-cols-3 gap-2">
          {[['Time', duration(summary.minutes)], ['Exercises', String(summary.exercises)], ['Sets', String(summary.sets)]].map(([k, v]) => (
            <div key={k} className={card}><div className="text-xs uppercase tracking-wide text-fl-tx2">{k}</div><div className="text-2xl font-bold tabular-nums">{v}</div></div>
          ))}
        </div>
        {/* UX-10: a workout left open (overnight, or resumed much later) says so, instead of a nonsense workout length. */}
        {summary.minutes > LONG_WORKOUT_MIN && (
          <p role="note" className="mb-3 rounded-xl bg-fl-s2 p-3 text-sm text-fl-tx2">This workout was open for {duration(summary.minutes)}, from when you started it until you tapped Finish. If you took a break or left it open, that time is included; your sets and totals aren&apos;t affected.</p>
        )}
        {summary.unplaced > 0 && (
          <p className="mb-2 text-sm text-fl-tx2">Includes {summary.unplaced} earlier {summary.unplaced === 1 ? 'set' : 'sets'} saved without a block (listed under &quot;Also saved in this workout&quot;), counted once each.</p>
        )}
        {summary.volume === 0
          ? <p className="mb-5 text-sm text-fl-tx2">No total lifted: this workout has only assisted, bodyweight or timed sets, which aren&apos;t added up as weight.</p>
          : summary.volume === null
          ? <p className="mb-5 text-sm text-fl-tx2">Total lifted unavailable. Some exercise types couldn&apos;t be loaded, so a total could count assistance or bodyweight as weight. Every set is saved.</p>
          : <p className="mb-5 text-sm text-fl-tx2">Total lifted: {summary.volume.toLocaleString('en-US')} {unitLabel(unit)} (weight × reps of weighted sets, added up; a dumbbell counts once, per hand; assisted, bodyweight and timed sets aren&apos;t included).</p>}
        <button onClick={() => setSummary(null)} className="h-12 w-full rounded-xl bg-fl-acc text-base font-bold text-fl-on-acc">Done</button>
      </main>
    );
  }

  if (plansFailed) {
    return (
      <main className="mx-auto max-w-xl px-4 pt-6 text-fl-tx">
        <h1 className="mb-4 text-3xl font-bold">Start a workout</h1>
        <p role="alert" className="rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">⚠ Couldn&apos;t load your plans. Check your connection and <button onClick={() => window.location.reload()} className="underline">try again</button>. Anything you already logged is safe.</p>
      </main>
    );
  }

  if (plans.length === 0 || days.length === 0) {
    return (
      <main className="mx-auto max-w-xl px-4 pt-6 text-fl-tx">
        <h1 className="mb-4 text-3xl font-bold">Start a workout</h1>
        <div className={card}>
          <p className="mb-4 text-fl-tx2">{plans.length === 0 ? 'You do not have a plan yet.' : 'This plan has no workouts yet.'} Pick a template or build your own, then come back to log.</p>
          <Link href="/plan" className="flex h-12 items-center justify-center rounded-xl bg-fl-acc font-bold text-fl-on-acc">Go to Plan</Link>
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-fl-bad">{error}</p>}
      </main>
    );
  }

  const deloadChip = (
    <button type="button" role="switch" aria-checked={deload} aria-label="Deload" disabled={closing} onClick={() => toggleDeload(!deload)}
      className={`h-9 rounded-full px-3 text-xs font-semibold disabled:opacity-50 ${deload ? 'bg-fl-acc text-fl-on-acc' : 'border border-fl-field text-fl-tx'}`}>{deload ? 'Deload on' : 'Deload'}</button>
  );
  return (
    <main className={`mx-auto max-w-xl px-4 pt-4 text-fl-tx ${rest ? 'pb-64' : 'pb-44'}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-wide text-fl-tx2">{session ? 'Workout in progress' : dayId === suggestedDayId ? 'Up next' : 'Selected workout'}</div>
          <h1 className="truncate text-3xl font-bold">{dayName}</h1>
          <div className="text-sm text-fl-tx2">{plans.find(p => p.id === planId)?.name} · workout {days.findIndex(d => d.id === dayId) + 1} of {days.length}{session && (longOpen
            ? <> · <span className="tabular-nums" aria-label={`Open for ${duration(Math.floor(elapsed / 60))}`}>{duration(Math.floor(elapsed / 60))}</span></>
            : <> · <span className="tabular-nums" aria-label={`Elapsed ${clock(elapsed)}`}>{clock(elapsed)}</span></>)}</div>
        </div>
        {session && <button onClick={finishWorkout} disabled={finishing || closing || discarding} aria-busy={finishing || closing} className="h-11 shrink-0 rounded-xl bg-fl-acc px-4 font-bold text-fl-on-acc disabled:opacity-70">{closing ? 'Finishing…' : finishing ? 'Saving…' : 'Finish'}</button>}
      </div>

      {/* UX-10: a resumed workout that has been open for hours says so; the summary repeats it at Finish. */}
      {session && longOpen && (
        <p role="note" className="mb-4 rounded-xl bg-fl-s2 p-3 text-sm text-fl-tx2">
          Started {new Date(session.started_at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}, open for {duration(Math.floor(elapsed / 60))}. Your logged sets are safe. The workout time includes the break; tap Finish when you&apos;re done.
        </p>
      )}

      {session && totalSets > 0 && (
        // UX-03: the progress bar holds no controls. Reading order: progress, then the two switches, then the save status.
        // Page order (what a screen reader follows): count, bar, switches, status. The layout shows the switches beside the count.
        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span aria-hidden="true" className="order-1 flex-1 text-xs text-fl-tx2">{doneSets} of {totalSets} {totalSets === 1 ? 'set' : 'sets'} logged</span>
          <div role="progressbar" aria-label="Sets logged" aria-valuemin={0} aria-valuemax={totalSets} aria-valuenow={doneSets} aria-valuetext={`${doneSets} of ${totalSets} ${totalSets === 1 ? 'set' : 'sets'} logged`} className="order-3 flex basis-full gap-[3px]">
            {Array.from({ length: totalSets }, (_, i) => <i key={i} aria-hidden="true" className={`h-1 flex-1 rounded-sm ${i < doneSets ? 'bg-fl-ok' : 'bg-fl-s2'}`} />)}
          </div>
          <span className="order-2 flex gap-2" role="group" aria-label="Workout options">
            {deloadChip}
            <button type="button" role="switch" aria-checked={focus} aria-label="Focus mode" onClick={toggleFocus} className={`h-9 rounded-full px-3 text-xs font-semibold ${focus ? 'bg-fl-tx text-fl-bg' : 'border border-fl-field text-fl-tx'}`}>{focus ? 'Focus mode on' : 'Focus mode'}</button>
          </span>
          <div className="order-4 basis-full">
          {(() => {
            const mine = forSession(ob.ops, session.id).filter((o): o is Extract<Op, { kind: 'set' }> => o.kind === 'set');
            const failed = mine.filter(o => o.failed).length, waiting = mine.length - failed;
            const base = 'mt-2 flex items-center gap-2 text-xs';
            if (failed) return <p role="alert" className={`${base} text-fl-bad`}>{failed} set{failed === 1 ? '' : 's'} not saved to your account. <button onClick={() => void syncNow(true)} className="underline">Retry</button></p>;
            if (waiting && !ob.online) return <p role="status" className={`${base} text-fl-tx2`}>Offline. {waiting} set{waiting === 1 ? ' is' : 's are'} saved on this device and will sync when you reconnect.</p>;
            if (waiting) return <p role="status" className={`${base} text-fl-tx2`}>Syncing {waiting} set{waiting === 1 ? '' : 's'}…</p>;
            if (doneSets) return <p role="status" className={`${base} text-fl-ok-text`}>✓ All sets saved to your account</p>;
            return null;
          })()}
          {finishBlocked && (() => {
            // Drawn from the queue as it is now: gone as soon as nothing for this workout is pending.
            const mine = forSession(ob.ops, session.id); if (!mine.length) return null;
            const sets = mine.filter(o => o.kind === 'set'), failed = sets.filter(o => o.failed).length;
            const what = sets.length ? `${sets.length} set${sets.length === 1 ? ' is' : 's are'}` : 'Some workout details are';
            const text = failed ? `Not finished yet: ${failed} set${failed === 1 ? '' : 's'} could not be saved to your account. Use Retry above, then tap Finish.`
              : !ob.online ? `Not finished yet: ${what.toLowerCase()} saved on this device but not on your account. Tap Finish again once you're back online. Nothing is lost.`
              : `Not finished yet: ${what.toLowerCase()} still saving to your account. Tap Finish again in a moment. Nothing is lost.`;
            return <div role="alert" className="mt-2 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">{text}</div>;
          })()}
          {!ob.storageOk && <p className="mt-1 text-xs text-fl-bad">This browser is not keeping an offline copy (private mode or storage full). Stay connected while you log.</p>}
          </div>
        </div>
      )}

      {error && <div role="alert" className="mb-4 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">{error}</div>}
      {histFailed && exercises.length > 0 && <div role="alert" className="mb-4 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">⚠ Your past workouts didn&apos;t load, so there are no targets or &quot;previous&quot; numbers this time. Logging works as usual. Reload to try again.</div>}

      {!session && exercises.length > 0 && <div className="mb-3 flex justify-end">{deloadChip}</div>}
      {exercises.length > 0 && deload && (
        <div className="mb-3 rounded-2xl border border-fl-acc/60 bg-fl-tint p-3 text-sm">
          <p className="text-xs leading-relaxed text-fl-tx2">{DELOAD_HINT}</p>
          <label className="mt-2 flex min-h-9 items-center justify-between gap-3 text-xs">
            <span>Also the rest of this week (through Sunday)</span>
            <input type="checkbox" checked={deloadWeek} onChange={e => toggleDeloadWeek(e.target.checked)} className="h-5 w-5 accent-[var(--fl-acc)]" />
          </label>
        </div>
      )}

      {!session && (
        <div className="mb-4">
          <button onClick={startWorkout} disabled={starting || exercises.length === 0} className="h-14 w-full rounded-2xl bg-fl-acc text-lg font-bold text-fl-on-acc disabled:opacity-50">
            {starting ? 'Starting...' : exercises.length === 0 ? 'No exercises in this workout' : 'Start workout'}
          </button>
          {exercises.length === 0 && (
            <p className="mt-3 text-center text-sm text-fl-tx2">This workout has no exercises yet. <Link href="/plan" className="text-fl-acc underline">Add exercises in Plan</Link>, or choose a different workout.</p>
          )}
          <button onClick={() => setShowPicker(v => !v)} className="mt-3 w-full text-sm text-fl-tx2 underline-offset-2 hover:underline">Choose a different workout</button>
          {showPicker && (
            <div className={`${card} mt-3 space-y-3`}>
              {plans.length > 1 && (
                <label className="block text-xs text-fl-tx2">Plan
                  <select value={planId} onChange={e => changePlan(e.target.value)} className={`${inputCls} mt-1 text-base`}>
                    {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              )}
              <label className="block text-xs text-fl-tx2">Workout
                <select value={dayId} onChange={e => changeDay(e.target.value)} className={`${inputCls} mt-1 text-base`}>
                  {days.map(d => <option key={d.id} value={d.id}>{d.day_name}{d.id === suggestedDayId ? ' (up next)' : ''}{emptyDays.includes(d.id) ? ' (no exercises yet)' : ''}</option>)}
                </select>
              </label>
            </div>
          )}
        </div>
      )}

      {focus && session && exercises.length > 0 && (() => {
        const fid = focusId || currentEx || exercises[exercises.length - 1].id;
        const idx = exercises.findIndex(e => e.id === fid);
        return (
          <div className="mb-3 flex items-center justify-between gap-2 text-sm">
            <button disabled={idx <= 0} onClick={() => setFocusId(exercises[idx - 1].id)} className="h-11 rounded-xl bg-fl-s2 px-4 disabled:opacity-40">← Previous</button>
            <span className="text-fl-tx2">Exercise {idx + 1} of {exercises.length}</span>
            <button disabled={idx >= exercises.length - 1} onClick={() => setFocusId(exercises[idx + 1].id)} className="h-11 rounded-xl bg-fl-s2 px-4 disabled:opacity-40">Next →</button>
          </div>
        );
      })()}

      {closing && <p role="status" className="mb-2 text-sm text-fl-tx2">Finishing your workout. Logging is paused for a moment.</p>}
      <div inert={closing} aria-busy={closing} className={closing ? 'opacity-60' : undefined}>
      {/* The refs here are read only inside tap handlers (toggleSet), never while rendering. */}
      {/* eslint-disable-next-line react-hooks/refs -- false positive: handlers, not render */}
      {exercises.map(ex => {
        if (focus && session && ex.id !== (focusId || currentEx || exercises[exercises.length - 1].id)) return null;
        const t = targets[ex.id];
        const p = prev[ex.id];
        const rs = rows[ex.id] ?? [];
        const m = meta[ex.exercise_id ?? ''];
        const pf = profiles[ex.id];
        const bw = pf?.load === 'bodyweight';
        const assisted = pf?.load === 'assisted';
        const secs = pf?.measure === 'seconds';
        const wLabel = `${bw ? '+' : ''}${unit === 'kg' ? 'Kg' : 'Lb'}${assisted ? ' assist' : ''}`;
        const rLabel = secs ? 'Sec' : 'Reps';
        // UX-14: "Last time" says what the numbers are (seconds, assistance, added weight), never a bare weight × reps.
        const fmtSet = (w: number, r: number) => secs ? (w > 0 ? `${w} × ${r}s` : `${r}s`) : assisted ? (w > 0 ? `${w} assist × ${r}` : `${r}, no assist`) : bw ? (w > 0 ? `+${w} × ${r}` : `${r} reps`) : `${w} × ${r}`;
        const plainLoad = !secs && !assisted && !bw;
        const tRep = (i: number) => { const v = t.repsBySet?.at(i) ?? t.repsBySet?.at(-1); return v === undefined ? '' : String(v); };
        const loadNote = [m?.load === 'per_side' ? 'Weight is per side' : pf?.perDumbbell ? (m?.equipment === 'Kettlebell' ? 'Weight is per kettlebell' : 'Weight is per dumbbell') : '',
          assisted ? 'Weight is the assistance' : '', m?.unilateral ? 'Reps are per side' : ''].filter(Boolean).join(' · ');
        const so = settingsOpen[ex.id];
        // A finished exercise folds to one line (sets + Show) once its effort question is answered or not asked.
        const folded = !!session && !focus && rs.length > 0 && rs.every(r => r.done && r.state !== 'failed') && !effortPending(ex, rs) && !effortOpen[ex.id] && !openDone[ex.id];
        return (
          <section key={ex.id} aria-label={exLabel(ex)} className={`${card} mb-3 ${currentEx === ex.id ? '!border-fl-field' : ''} ${folded ? '!py-3' : ''}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="min-w-0 text-lg font-bold leading-snug">{folded && <span className="mr-1 text-fl-ok-text" aria-hidden="true">✓</span>}{ex.exercise_name}</h2>
              {session && rs.length > 0 && !blockedIds.has(ex.id) && <span className="shrink-0 text-xs tabular-nums text-fl-tx2">{rs.filter(r => r.done).length}/{rs.length}</span>}
            </div>
            {folded ? (
              <div className="flex items-center justify-between gap-2 text-sm text-fl-tx2">
                <span className="truncate tabular-nums">{rs.map(r => `${r.weight}×${r.reps}`).join(', ')}{efforts[ex.id] ? ` · ${EFFORTS.find(e => e.id === efforts[ex.id])?.title}` : ''}</span>
                <button onClick={() => setOpenDone(o => ({ ...o, [ex.id]: true }))} aria-expanded="false" className="-my-1.5 h-11 min-w-11 shrink-0 px-2 text-xs font-semibold underline underline-offset-2">Show</button>
              </div>
            ) : <>
            <div className="text-xs text-fl-tx2">{blockOf[ex.id] && <span className="mr-1.5 rounded-full border border-fl-field px-1.5 py-px font-semibold text-fl-tx">Block {blockOf[ex.id].n} of {blockOf[ex.id].of}</span>}{prescriptionText(ex.target_sets, ex.rep_min, ex.rep_max, secs ? 'seconds' : 'reps')}{loadNote ? ` · ${loadNote}` : ''}</div>
            <div className="flex flex-wrap items-center gap-x-4">
              <HowTo key={ex.exercise_id ?? ex.exercise_name} name={ex.exercise_name} exerciseId={ex.exercise_id} info={ex.exercise_id ? (m?.howto ?? undefined) : null} compact />
              {session && !rs.some(r => r.done) && swapFor !== ex.id && <button onClick={() => { setSwapFor(ex.id); setSwapName(''); setSwapId(''); setSwapTo(null); setSwapRange(null); setSwapRows(null); void loadPlanRows(planId).then(setSwapRows); }} aria-label="Swap exercise" className="-my-1 h-11 min-w-11 px-2 text-sm text-fl-tx2 underline-offset-2 hover:underline">Swap</button>}
              {session && rs.length > 0 && rs.every(r => r.done) && openDone[ex.id] && <button onClick={() => setOpenDone(o => ({ ...o, [ex.id]: false }))} className="-my-1 h-11 min-w-11 px-2 text-sm text-fl-tx2 underline-offset-2 hover:underline">Fold</button>}
            </div>
            {planUndo?.rowId === ex.id && !rs.some(r => r.done) && (
              <div role="status" className="mt-1 flex items-center justify-between gap-2 rounded-xl bg-fl-s2 px-3 py-1 text-sm">
                <span>{planUndo.to} replaces {planUndo.name} in your plan.</span>
                <button onClick={undoPlanSwap} className="h-11 shrink-0 px-2 font-semibold text-fl-acc underline underline-offset-2">Undo</button>
              </div>
            )}
            {readSwaps(session?.id)[ex.id] && <div className="text-xs text-fl-tx2">Swapped for today from {readSwaps(session?.id)[ex.id].fromName}</div>}
            {session && !rs.some(r => r.done) && swapFor === ex.id && (
              <div className="mt-2 rounded-xl bg-fl-s2 p-3">
                <div className="mb-2 text-sm text-fl-tx2">Swap {ex.exercise_name} for:</div>
                <ExercisePicker value={swapName} onChange={setSwapName} onPick={x => { setSwapId(x?.id ?? ''); setSwapTo(x); setSwapRange(null); }} />
                <fieldset className="mb-3">
                  <legend className="mb-1.5 text-xs text-fl-tx2">Why? Optional, helps Forgeload suggest better</legend>
                  <div className="flex flex-wrap gap-2">
                    {SWAP_REASONS.map(r => (
                      <button key={r.id} type="button" aria-pressed={swapReason === r.id} onClick={() => setSwapReason(v => (v === r.id ? '' : r.id))}
                        className={`min-h-9 rounded-full px-3 text-xs ${swapReason === r.id ? 'bg-fl-tx font-semibold text-fl-bg' : 'border border-fl-field'}`}>{r.label}</button>
                    ))}
                  </div>
                </fieldset>
                <label className="mb-3 flex items-center gap-2 text-sm text-fl-tx2"><input type="checkbox" checked={swapPlan} onChange={e => setSwapPlan(e.target.checked)} className="h-5 w-5" />Also change it in my plan</label>
                {swapTo && swapImpactOf(ex) && <SwapPreview impact={swapImpactOf(ex)!} from={ex.exercise_name} to={swapTo.name} typed={swapRange} setTyped={setSwapRange} today={!swapPlan} />}
                <div className="flex gap-2">
                  <button onClick={() => doSwap(ex)} className="h-11 flex-1 rounded-xl bg-fl-acc font-bold text-fl-on-acc">Swap</button>
                  <button onClick={() => { setSwapFor(''); setSwapName(''); setSwapId(''); setSwapPlan(false); }} className="h-11 rounded-xl bg-fl-s2 px-4">Cancel</button>
                </div>
                <p className="mt-2 text-xs text-fl-tx2">Only today changes unless you tick the box. Your past sets stay in your history either way.</p>
              </div>
            )}
            {ex.rep_min >= 30 && movement(ex.exercise_name)?.measure === 'reps' && ( // plans saved before SCI-01 was fixed
              <p role="note" className="mt-2 rounded-xl bg-fl-s2 p-3 text-sm">{ex.rep_min}-{ex.rep_max} looks like seconds, left over from a timed exercise. {movement(ex.exercise_name)!.range.join('-')} reps is usual here. You can change it on the Plan tab.</p>
            )}
            {blockedIds.has(ex.id) ? (
              <p role="note" className="mt-2 rounded-xl bg-fl-s2 p-3 text-sm text-fl-tx2">
                Forgeload can&apos;t log {unloggableReason(m?.tracking ?? '')} yet, so this exercise can&apos;t be logged here and nothing is saved as weight × reps. The rest of the workout works as usual{session ? '; you can also swap it for today.' : '.'}
              </p>
            ) : <>
            {/* Today's target: the number and one short line; the full reasoning is one tap away. */}
            <div className="mb-2 mt-2 border-l-4 border-fl-acc pl-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase tracking-wide text-fl-tx2">Today&apos;s target</span>
                <button onClick={() => setWhyOpen(o => ({ ...o, [ex.id]: !o[ex.id] }))} aria-expanded={!!whyOpen[ex.id]} aria-controls={`why-${ex.id}`}
                  className="-my-2 h-11 min-w-11 px-2 text-xs text-fl-tx2 underline underline-offset-2">{whyOpen[ex.id] ? 'Hide details' : 'Why?'}</button>
              </div>
              <div className="text-xl font-semibold leading-tight tracking-tight tabular-nums">
                {t.action === 'start' ? (secs ? `Hold ${ex.rep_min}-${ex.rep_max}s` : bw ? `Bodyweight × ${ex.rep_min}-${ex.rep_max}` : 'Find your starting weight') : headline(t, unitLabel(unit))}
              </div>
              <p className="text-sm leading-snug text-fl-tx2">{t.short}</p>
              {t.cautionShort && <p role="note" className="mt-0.5 text-sm font-semibold leading-snug text-fl-acc">{t.cautionShort}</p>}
              {whyOpen[ex.id] && (
              <div id={`why-${ex.id}`} className="mt-2 text-xs leading-relaxed text-fl-tx2">
                <p className="mb-1 text-sm text-fl-tx">{t.reason}</p>
                {t.caution && <p className="mb-1">{t.caution}</p>}
                {t.details.length > 0 && <ul className="list-disc space-y-0.5 pl-4">{t.details.map((d, k) => <li key={k}>{d}</li>)}</ul>}
                <p className="mt-1">Rest: {Math.floor(t.restSeconds / 60)}:{String(t.restSeconds % 60).padStart(2, '0')}{pf && !bw && !secs ? ` · Step: ${stepText(pf)}` : ''}. It&apos;s a suggestion: anything you type wins.</p>
                {so ? (
                  <div className="mt-2 rounded-xl bg-fl-s2 p-3 text-sm text-fl-tx">
                    <p className="mb-2 font-semibold">Settings for {ex.exercise_name}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {!bw && !secs && <label className="text-xs text-fl-tx2">Weight step ({unitLabel(unit)}{pf?.perDumbbell ? ' per dumbbell' : ''})
                        <input inputMode="decimal" value={so.step} onChange={e => setSettingsOpen(o => ({ ...o, [ex.id]: { ...so, step: clean(e.target.value), note: undefined } }))} className={`${inputCls} mt-1 !h-11`} /></label>}
                      <label className="text-xs text-fl-tx2">Rest (seconds)
                        <input inputMode="numeric" value={so.rest} onChange={e => setSettingsOpen(o => ({ ...o, [ex.id]: { ...so, rest: e.target.value.replace(/\D/g, '').slice(0, 3), note: undefined } }))} className={`${inputCls} mt-1 !h-11`} /></label>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button onClick={() => saveExSettings(ex)} className="h-11 flex-1 rounded-lg bg-fl-acc text-sm font-bold text-fl-on-acc">Save</button>
                      <button onClick={() => setSettingsOpen(o => ({ ...o, [ex.id]: undefined }))} className="h-11 rounded-lg bg-fl-s1 px-3 text-sm">Cancel</button>
                    </div>
                    {so.note && <p role="status" className="mt-2 text-xs text-fl-tx2">{so.note}</p>}
                  </div>
                ) : (
                  <button onClick={() => setSettingsOpen(o => ({ ...o, [ex.id]: { step: pf ? String(pf.step) : '', rest: String(t.restSeconds) } }))} className="mt-1 h-9 text-xs text-fl-tx2 underline underline-offset-2">Change step or rest for this exercise</button>
                )}
              </div>
              )}
            </div>
            {t.alternative && session && !rs.every(r => r.done) && (
              <button onClick={() => applyAlternative(ex)} className="mb-2 h-10 rounded-lg border border-fl-field px-3 text-sm font-semibold">{t.alternative.label}</button>
            )}
            {!session && <p className="text-sm tabular-nums text-fl-tx2">{p?.sets.length ? `Last time: ${plainLoad && [...new Set(p.sets.map(x => x.weight))].length === 1 ? `${p.sets[0].weight} × ${p.sets.map(x => x.reps).join(', ')}` : p.sets.map(x => fmtSet(x.weight, x.reps)).join(', ')}` : histFailed ? 'Past workouts didn’t load' : 'No history yet'}</p>}

            {focus && session && (() => {
              const ai = rs.findIndex(x => !x.done);
              const r = ai >= 0 ? rs[ai] : null;
              const pv = ai >= 0 ? (p?.sets[ai] ?? p?.sets.at(-1)) : undefined;
              return (
                <div>
                  {rs.some(x => x.done) && (
                    <ul className="mb-3 flex flex-wrap gap-2" aria-label="Saved sets">
                      {rs.map((x, i) => {
                        if (!x.done) return null;
                        if (x.state === 'failed') return <li key={i}><button type="button" onClick={() => toggleSet(ex, i)} className="min-h-11 rounded-lg border border-fl-bad px-2.5 py-1 text-sm tabular-nums text-fl-bad">↻ Set {i + 1}: {x.weight}×{x.reps}, not saved. Retry</button></li>;
                        const where = x.state === 'local' ? (ob.online ? 'saving' : 'on this device') : '';
                        const kind = x.kind === 'warmup' ? ' (warm-up)' : x.kind === 'drop' ? ' (drop)' : '';
                        const open = editing?.exId === ex.id && editing.idx === i;
                        return (
                          <li key={i}>
                            <button type="button" aria-expanded={open} aria-label={`Edit set ${i + 1}: ${x.weight}×${x.reps}${kind}${where ? `, ${where}` : ', saved to your account'}`}
                              onClick={() => setEditing(open ? null : { exId: ex.id, idx: i, weight: x.weight, reps: x.reps, rir: x.rir ?? '' })}
                              className={`min-h-11 rounded-lg px-2.5 py-1 text-sm tabular-nums text-fl-ok-text ${x.state === 'local' ? 'border border-dashed border-fl-ok' : 'bg-fl-ok/15'} ${open ? 'ring-2 ring-fl-acc' : ''}`}>
                              {x.state === 'local' ? '◌' : '✓'} Set {i + 1}: {x.weight}×{x.reps}{kind}{where ? ` (${where})` : ''} <span className="text-fl-tx2 underline underline-offset-2">Edit</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {editing?.exId === ex.id && rs[editing.idx]?.done && (
                    <div role="group" aria-label={`Edit set ${editing.idx + 1}`} className="mb-3 rounded-xl border border-fl-acc/60 bg-fl-s1 p-3">
                      <p className="mb-2 text-sm font-semibold">Correct set {editing.idx + 1}{rs[editing.idx].kind === 'warmup' ? ' (warm-up)' : rs[editing.idx].kind === 'drop' ? ' (drop)' : ''}</p>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="text-xs uppercase tracking-wide text-fl-tx2">{wLabel}
                          <input aria-label={`Set ${editing.idx + 1} weight in ${longName(unit)}`} inputMode="decimal" value={editing.weight}
                            onChange={e => setEditing(v => v && { ...v, weight: clean(e.target.value), error: undefined })} className={`${inputCls} mt-1 !h-12 !text-2xl`} />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-fl-tx2">{rLabel}
                          <input aria-label={`Set ${editing.idx + 1} ${secs ? 'seconds' : 'reps'}`} inputMode="numeric" value={editing.reps}
                            onChange={e => setEditing(v => v && { ...v, reps: e.target.value.replace(/\D/g, ''), error: undefined })} className={`${inputCls} mt-1 !h-12 !text-2xl`} />
                        </label>
                      </div>
                      {trackRir && (
                        <label className="mt-2 flex items-center justify-between gap-3 text-sm text-fl-tx2">
                          <span>RIR <span className="text-xs">(optional)</span></span>
                          <input aria-label={`Set ${editing.idx + 1} reps in reserve`} inputMode="numeric" value={editing.rir} placeholder="-"
                            onChange={e => setEditing(v => v && { ...v, rir: e.target.value.replace(/\D/g, '').slice(0, 2) })} className={`${inputCls} !h-11 !w-20`} />
                        </label>
                      )}
                      {editing.error && <p role="alert" className="mt-2 text-sm font-semibold text-fl-bad">⚠ {editing.error}</p>}
                      <div className="mt-3 flex gap-2">
                        <button type="button" onClick={() => saveEdit(ex)} className="h-11 flex-1 rounded-lg bg-fl-acc text-sm font-bold text-fl-on-acc">Save</button>
                        <button type="button" onClick={() => setEditing(null)} className="h-11 rounded-lg bg-fl-s2 px-4 text-sm">Cancel</button>
                      </div>
                      <p className="mt-2 text-xs text-fl-tx2">Your rest timer keeps running.</p>
                    </div>
                  )}
                  {r ? (
                    <div id="focus-entry" className="scroll-mb-[150px] scroll-mt-[60px]">
                      <div className="mb-2 flex justify-between text-sm text-fl-tx2">
                        <span>Set {ai + 1} of {rs.length}</span>
                        {pv && <button type="button" onClick={() => setRow(ex.id, ai, { weight: String(pv.weight), reps: String(pv.reps) })} className="underline decoration-dotted underline-offset-4">Last time {fmtSet(pv.weight, pv.reps)}</button>}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="text-xs uppercase tracking-wide text-fl-tx2">{wLabel}
                          <input aria-label={`${exLabel(ex)} set ${ai + 1} weight in ${longName(unit)}`} inputMode="decimal" value={r.weight}
                            placeholder={bw && !t.weight && !pv?.weight ? 'BW' : t.weight !== null ? String(t.weight) : pv ? String(pv.weight) : ''}
                            onChange={e => setRow(ex.id, ai, { weight: clean(e.target.value) })} className={`${inputCls} mt-1 !h-14 !text-3xl`} />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-fl-tx2">{rLabel}
                          <input aria-label={`${exLabel(ex)} set ${ai + 1} ${secs ? 'seconds' : 'reps'}`} inputMode="numeric" value={r.reps}
                            placeholder={tRep(ai) || (pv && t.action === 'review' ? String(pv.reps) : '')}
                            onChange={e => setRow(ex.id, ai, { reps: e.target.value.replace(/\D/g, '') })} className={`${inputCls} mt-1 !h-14 !text-3xl`} />
                        </label>
                      </div>
                      {trackRir && (
                        <label className="mt-3 flex items-center justify-between gap-3 text-sm text-fl-tx2">
                          <span>RIR <span className="text-xs">(optional, 0 = none left)</span></span>
                          <input aria-label={`${exLabel(ex)} set ${ai + 1} reps in reserve`} inputMode="numeric" value={r.rir ?? ''} placeholder="-"
                            onChange={e => setRow(ex.id, ai, { rir: e.target.value.replace(/\D/g, '').slice(0, 2) })} className={`${inputCls} !h-12 !w-20`} />
                        </label>
                      )}
                      {(() => { const fe = entryFor(ex, ai, r); const sug = fe.ok && fe.suggested; return (<>
                      <button onClick={() => toggleSet(ex, ai, true, `focus:${ex.id}`)}
                        className="mt-3 h-14 w-full rounded-2xl bg-fl-acc text-xl font-bold text-fl-on-acc">
                        {sug ? `Hit target: ${entryText(ex, fe)}` : `Complete set ${ai + 1}`}
                      </button>
                      <p className="mt-2 text-center text-xs text-fl-tx2">{sug ? 'Did something different? Type it first.' : 'Logs exactly what you typed.'}</p>
                      </>); })()}
                      {rowError?.key === `${ex.id}:${ai}` && <p className="mt-2 text-center text-sm font-semibold text-fl-bad" role="alert">⚠ {rowError.text}</p>}
                      <div role="group" aria-label={`Set ${ai + 1} type`} className="mt-3 flex justify-center gap-1.5">
                        {KINDS.map(k => (
                          <button key={k.id || 'working'} type="button" aria-pressed={(r.kind ?? '') === k.id} onClick={() => setRow(ex.id, ai, { kind: k.id || undefined })}
                            className={`h-8 rounded-full px-3 text-xs ${(r.kind ?? '') === k.id ? 'bg-fl-tx font-semibold text-fl-bg' : 'border border-fl-field text-fl-tx2'}`}>{k.label}</button>
                        ))}
                      </div>

                    </div>
                  ) : (() => {
                    // UX-01: say what is true for these sets now, in the same terms as the status at the top.
                    const failedN = rs.filter(x => x.state === 'failed').length, localN = rs.filter(x => x.state === 'local').length;
                    if (failedN) return <p className="font-semibold text-fl-bad">{failedN} set{failedN === 1 ? '' : 's'} not saved to your account. Tap ↻ to retry.</p>;
                    if (localN) return <p className="font-semibold text-fl-tx2">All sets logged. {ob.online ? `Saving ${localN} to your account…` : `${localN === 1 ? 'One is' : `${localN} are`} saved on this device and will sync when you reconnect.`}</p>;
                    return <p className="font-semibold text-fl-ok-text">✓ All sets saved to your account.</p>;
                  })()}
                  {calibBlock(ex, rs, bw)}
                  {effortBlock(ex, rs)}
                </div>
              );
            })()}

            {session && !focus && <>
            {trackRir && rirNote}
            <div className="mb-1 grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_3rem] gap-2 text-center text-[11px] uppercase tracking-wide text-fl-tx2">
              <span>Set</span><span>Previous</span><span>{wLabel}</span><span>{rLabel}</span><span className="sr-only">Done</span>
            </div>
            {rs.map((r, i) => {
              const pv = p?.sets[i] ?? p?.sets.at(-1);
              const active = currentEx === ex.id && i === rs.findIndex(x => !x.done); // the next set to log
              return (
                <div key={i} id={`set-${ex.id}-${i}`} className="mb-1.5 scroll-mb-[190px] scroll-mt-[90px]">
                <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_3rem] items-center gap-2">
                  <button type="button" disabled={!session || r.done} onClick={() => setRow(ex.id, i, { kind: r.kind === undefined ? 'warmup' : r.kind === 'warmup' ? 'drop' : undefined })}
                    aria-label={`Set ${i + 1}: ${r.kind === 'warmup' ? 'warm-up' : r.kind === 'drop' ? 'drop set' : 'working set'}. Tap to change the set type`}
                    className={`flex h-9 w-9 items-center justify-center rounded-[10px] text-sm font-bold ${r.done ? 'bg-fl-ok text-fl-on-ok' : r.state === 'failed' ? 'border-2 border-fl-bad text-fl-bad' : currentEx === ex.id && i === rs.findIndex(x => !x.done) ? 'border-2 border-fl-acc text-fl-acc' : 'border border-fl-field text-fl-tx2'}`}>{r.kind === 'warmup' ? 'W' : r.kind === 'drop' ? 'D' : i + 1}</button>
                  {pv && session && !r.done ? (
                    <button type="button" onClick={() => setRow(ex.id, i, { weight: String(pv.weight), reps: String(pv.reps) })}
                      aria-label={`Use last time: ${pv.weight} ${longName(unit)} for ${pv.reps} reps, for set ${i + 1}`}
                      className="h-11 truncate rounded-lg text-center text-sm tabular-nums text-fl-tx2 underline decoration-dotted underline-offset-4">{pv.weight}×{pv.reps}</button>
                  ) : (
                    <span className="truncate text-center text-sm tabular-nums text-fl-tx2">{pv ? `${pv.weight}×${pv.reps}` : '-'}</span>
                  )}
                  <input
                    aria-label={`${exLabel(ex)} set ${i + 1} weight in ${longName(unit)}`}
                    inputMode="decimal" disabled={!session} value={r.weight}
                    placeholder={bw && !t.weight && !pv?.weight ? 'BW' : t.weight !== null ? String(t.weight) : pv ? String(pv.weight) : ''}
                    onChange={e => setRow(ex.id, i, { weight: clean(e.target.value) })}
                    className={`${inputCls} ${r.done ? 'border-fl-ok/60 bg-fl-ok/10' : active ? '!border-fl-tx2 bg-fl-s1' : 'border-fl-line placeholder:!text-fl-tx2/50'}`}
                  />
                  <input
                    aria-label={`${exLabel(ex)} set ${i + 1} ${secs ? 'seconds' : 'reps'}`}
                    inputMode="numeric" disabled={!session} value={r.reps}
                    placeholder={tRep(i) || (pv && t.action === 'review' ? String(pv.reps) : '')}
                    onChange={e => setRow(ex.id, i, { reps: e.target.value.replace(/\D/g, '') })}
                    className={`${inputCls} ${r.done ? 'border-fl-ok/60 bg-fl-ok/10' : active ? '!border-fl-tx2 bg-fl-s1' : 'border-fl-line placeholder:!text-fl-tx2/50'}`}
                  />
                  <button
                    aria-label={r.state === 'failed' ? `Set ${i + 1} not saved to your account. Retry` : r.state === 'local' ? `Set ${i + 1} saved on this device, waiting to sync. Tap to undo` : r.done ? `Set ${i + 1} saved to your account. Tap to undo` : `Log set ${i + 1}`} aria-pressed={r.done}
                    disabled={!session} onClick={() => toggleSet(ex, i)}
                    className={`h-12 w-12 rounded-xl text-xl font-bold disabled:opacity-40 ${r.state === 'failed' ? 'border-2 border-fl-bad bg-fl-bad/15 text-fl-bad' : r.state === 'local' ? 'border-2 border-dashed border-fl-ok text-fl-ok-text' : r.done ? 'bg-fl-ok text-fl-on-ok' : 'bg-fl-s2 text-fl-tx2'}`}
                  >{r.state === 'failed' ? '↻' : r.state === 'local' ? '◌' : '✓'}</button>
                </div>
                {trackRir && session && (r.done
                  ? (r.rir ? <p className="mt-1 text-right text-xs text-fl-tx2">RIR {r.rir}</p> : null)
                  : (
                    <label className="mt-1 flex items-center justify-end gap-2 text-xs text-fl-tx2">RIR
                      <input aria-label={`${exLabel(ex)} set ${i + 1} reps in reserve`} inputMode="numeric" value={r.rir ?? ''} placeholder="-"
                        onChange={e => setRow(ex.id, i, { rir: e.target.value.replace(/\D/g, '').slice(0, 2) })} className={`${inputCls} !h-10 !w-16`} />
                    </label>
                  ))}
                {confirmKey === `${ex.id}:${i}` && !r.done && (() => { const ce = entryFor(ex, i, r); return ce.ok && ce.suggested ? (
                  <div role="group" aria-label={`Confirm set ${i + 1}`} className="mt-1 flex flex-wrap items-center justify-end gap-2 text-sm">
                    <span className="text-fl-tx2">Log the target, {entryText(ex, ce)}?</span>
                    <button onClick={() => toggleSet(ex, i, true)} className="h-11 rounded-lg bg-fl-acc px-3 font-semibold text-fl-on-acc">Yes, I did that</button>
                    <button onClick={() => setConfirmKey(null)} className="h-11 rounded-lg bg-fl-s2 px-3">Change</button>
                  </div>) : null; })()}
                {r.state === 'local' && !ob.online && <p className="mt-1 text-right text-xs text-fl-tx2" role="status">On this device. Syncs when you reconnect.</p>}
                {r.state === 'failed' && <p className="mt-1 text-right text-xs text-fl-bad" role="alert">Not saved to your account. Tap ↻ to retry.</p>}
                {rowError?.key === `${ex.id}:${i}` && <p className="mt-1 text-right text-sm font-semibold text-fl-bad" role="alert">⚠ {rowError.text}</p>}
                {i === 0 && calibBlock(ex, rs, bw)}
                </div>
              );
            })}
            {session && (
              <div className="mt-1 flex gap-4 text-sm">
                <button onClick={() => addSet(ex)} className="-my-2 h-11 min-w-11 px-2 text-fl-tx2 underline-offset-2 hover:underline">+ Add set</button>
                {rs.length > 1 && !rs[rs.length - 1].done && <button onClick={() => removeLastSet(ex)} className="-my-2 h-11 min-w-11 px-2 text-fl-tx2 underline-offset-2 hover:underline">Remove last set</button>}
              </div>
            )}
            {effortBlock(ex, rs)}
            </>}
            </>}
            </>}
          </section>
        );
      })}
      </div>

      {session && orphans.length > 0 && (
        // Sets saved in this workout that can't be placed in one of today's blocks. Shown and counted, never hidden or guessed.
        <section aria-label="Also saved in this workout" className={`${card} mb-3`}>
          <h2 className="text-lg font-bold">Also saved in this workout</h2>
          {orphans.map(o => (
            <div key={o.logId} className="mt-3 border-t border-fl-line pt-3">
              <p className="font-semibold">{o.name}{o.rx && <span className="ml-1.5 text-xs font-normal text-fl-tx2">{o.rx}</span>}</p>
              <p className="mt-0.5 text-xs text-fl-tx2">{o.reason === 'ambiguous'
                ? 'Saved before an app update, when repeats of one exercise shared a record. Forgeload can’t tell which block these belong to, so they are shown here instead of guessing.'
                : o.reason === 'earlier' ? 'Saved earlier in this workout, before an app update.'
                : 'From an exercise that is no longer in this workout (swapped or removed).'} They are in your history and exports.</p>
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={`${o.name} sets`}>
                {o.sets.map((x, i) => (
                  <li key={x.id} className="rounded-lg bg-fl-s2 px-2.5 py-1 text-sm tabular-nums"><span className="sr-only">Set {i + 1}: </span>
                    {x.weight > 0 ? `${x.weight} ${unitLabel(unit)} × ${x.reps}` : `${x.reps} reps`}{x.rir != null && <span className="ml-1 text-xs text-fl-tx2">RIR {x.rir}</span>}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {session && (
        <button type="button" disabled={finishing || closing || discarding} aria-busy={discarding}
          onClick={() => { if (!finishingRef.current && !closingRef.current && confirm('Discard this workout and everything logged in it?')) void discardWorkout(); }}
          className="mt-2 w-full py-3 text-sm text-fl-bad disabled:opacity-40">{discarding ? 'Discarding…' : 'Discard workout'}</button>
      )}

      {rest && (
        <div role="timer" aria-live="off" className="fixed inset-x-0 bottom-[calc(82px+env(safe-area-inset-bottom))] z-50 mx-auto max-w-xl overflow-hidden rounded-2xl border border-fl-line bg-fl-s2 shadow-lg" style={{ width: 'calc(100% - 1.5rem)' }}>
          {/* One compact row, so the next set stays visible above it. */}
          {restLeft > 0 && <div className="h-1 bg-fl-s1" aria-hidden="true"><div className="h-full bg-fl-acc transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(100, (restLeft / Math.max(1, rest.total)) * 100)}%` }} /></div>}
          <div className="flex items-center gap-1.5 px-2 py-1.5">
            <div className="min-w-0 flex-1 pl-1 leading-none">
              <div className="text-[10px] uppercase tracking-wide text-fl-tx2">{restLeft === 0 ? 'Rest over' : rest.paused !== undefined ? 'Paused' : 'Rest'}</div>
              <div className={`text-2xl font-bold tabular-nums ${restLeft === 0 ? 'text-fl-ok-text' : ''}`}>{mmss(restLeft)}</div>
            </div>
            {restLeft > 0 && <>
              <button onClick={() => adjustRest(-15)} aria-label="15 seconds less rest" className="h-11 w-12 rounded-xl border border-fl-field text-sm">-15</button>
              <button onClick={() => adjustRest(15)} aria-label="15 seconds more rest" className="h-11 w-12 rounded-xl border border-fl-field text-sm">+15</button>
              <button onClick={togglePause} aria-pressed={rest.paused !== undefined} aria-label={rest.paused !== undefined ? 'Resume rest' : 'Pause rest'} className="h-11 w-11 rounded-xl border border-fl-field text-base">{rest.paused !== undefined ? '▶' : '❚❚'}</button>
            </>}
            <button onClick={stopRest} aria-label={restLeft === 0 ? 'Close rest timer' : 'Skip rest'} className="h-11 shrink-0 rounded-xl bg-fl-acc px-3 text-sm font-bold text-fl-on-acc">{restLeft === 0 ? 'Close' : 'Skip'}</button>
          </div>
        </div>
      )}
    </main>
  );
}

/** Runs once when it is first put on screen: how a check-in question counts as shown only when it really was. */
function OnShown({ onShown }: { onShown: () => void }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when first shown
  useEffect(() => { onShown(); }, []);
  return null;
}
