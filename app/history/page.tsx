'use client';
import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '../lib/supabase';
import Link from 'next/link';
import { ui } from '../components/ui';
import { getUnit, show, label, type Unit } from '../lib/units';
import { parseLocalDate } from '../lib/dates';
import { readWithOccurrenceColumns } from '../lib/schemaCompat';
import { prescriptionText } from '../lib/occurrence';
import { measureOf, setText, workload, countsForRecords } from '../lib/measure';
import { trackingOr } from '../lib/movements';

type SetData = {
  id: string;
  set_number: number;
  reps: number;
  weight: number;
  rir?: number | null;
  set_type?: string | null;
  skipped?: boolean | null;
};

type ExerciseLog = {
  id: string;
  plan_exercise_id?: string | null;
  sort_order?: number | null;
  exercise_name: string;
  exercise_id?: string | null;
  target_sets: number;
  target_rep_min: number;
  target_rep_max: number;
  exercise_sets: SetData[];
};

type Session = {
  id: string;
  session_date: string;
  completed_at: string;
  day_name: string | null;
  is_deload?: boolean | null;
  workout_days: { day_name: string } | null;
  exercise_logs: ExerciseLog[];
};

const PAGE = 20;
type Meta = { tracking: string | null; perHand: boolean };

// UX-16: History is reached from Home ("See all") or Progress ("All workouts"); the back link goes to the one you came from.
export default function HistoryPage() {
  return <Suspense fallback={null}><History /></Suspense>;
}

function History() {
  const back = useSearchParams()?.get('from') === 'home' ? { href: '/', label: 'Home' } : { href: '/progress', label: 'Progress' };
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false); // a read failed: never shown as "no workouts"
  const [more, setMore] = useState(false);     // older workouts exist past the ones shown
  const [meta, setMeta] = useState<Record<string, Meta>>({});
  const [unit] = useState<Unit>(() => getUnit());

  /** One page of finished workouts, newest first, strictly older than the last one shown (keyset: completed_at, id). */
  async function readPage(after: Session | null, known: Record<string, Meta>): Promise<{ page: Session[]; more: boolean; meta: Record<string, Meta> } | null> {
    const { data, error } = await readWithOccurrenceColumns<Session[]>(cols => {
      let q = supabase.from('workout_sessions').select(`
          id, session_date, completed_at, day_name, is_deload,
          workout_days ( day_name ),
          exercise_logs ( id,${cols ? ' plan_exercise_id, sort_order,' : ''} exercise_name, exercise_id, target_sets, target_rep_min, target_rep_max,
            exercise_sets ( id, set_number, reps, weight, rir, set_type, skipped ) )`)
        .not('completed_at', 'is', null);
      if (after) q = q.or(`completed_at.lt.${after.completed_at},and(completed_at.eq.${after.completed_at},id.lt.${after.id})`);
      return q.order('completed_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE + 1);
    });
    if (error || !data) return null;
    const page = data.slice(0, PAGE);
    // Each logged block in workout order (logs saved before blocks were recorded keep the order they came in).
    for (const s of page) s.exercise_logs = [...(s.exercise_logs ?? [])].map((l, i) => ({ l, i }))
      .sort((a, b) => (a.l.sort_order ?? 1e9) - (b.l.sort_order ?? 1e9) || a.i - b.i).map(x => x.l);
    const ids = [...new Set(page.flatMap(s => s.exercise_logs.map(l => l.exercise_id).filter((x): x is string => !!x)))].filter(id => !(id in known));
    const add: Record<string, Meta> = {};
    if (ids.length) {
      const { data: m } = await supabase.from('exercises').select('id, tracking_type, equipment, load_convention').in('id', ids);
      for (const r of (m ?? []) as { id: string; tracking_type: string | null; equipment: string | null; load_convention: string | null }[])
        add[r.id] = { tracking: r.tracking_type, perHand: r.equipment === 'Dumbbell' || r.equipment === 'Kettlebell' || r.load_convention === 'per_hand' };
    }
    return { page, more: data.length > PAGE, meta: add };
  }
  const apply = (after: Session | null) => (r: Awaited<ReturnType<typeof readPage>>) => {
    if (!r) { setFailed(true); setLoading(false); return; }
    setMeta(x => ({ ...x, ...r.meta }));
    setSessions(x => (after ? [...x, ...r.page] : r.page));
    setMore(r.more); setLoading(false);
  };
  function loadPage(after: Session | null) { setLoading(true); setFailed(false); void readPage(after, meta).then(apply(after)); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- first page once
  useEffect(() => { void readPage(null, {}).then(apply(null)); }, []);

  const kindOf = (log: ExerciseLog) => measureOf(trackingOr(log.exercise_id ? meta[log.exercise_id]?.tracking : null, log.exercise_name), log.exercise_sets);
  const counted = (sets: SetData[]) => sets.filter(countsForRecords).map(x => ({ weight: x.weight, reps: x.reps }));
  /** This workout's work the lift's own way (weight moved, reps or seconds); null where a total would mislead. */
  const workOf = (log: ExerciseLog) => workload(kindOf(log), counted(log.exercise_sets), !!(log.exercise_id && meta[log.exercise_id]?.perHand));

  function getTrend(current: number, previous: number | null) {
    if (previous === null) return null;
    if (current > previous * 1.01) return '↑';
    if (current < previous * 0.99) return '↓';
    return '→';
  }

  // Compare with the most recent earlier session that included the same exercise (not just the session before).
  // A lift done in two blocks compares each block with the same block last time (FL-01), when that's known.
  function previousWork(sessionIndex: number, log: ExerciseLog) {
    for (const older of sessions.slice(sessionIndex + 1)) {
      if (older.is_deload) continue; // compare with real training, not a planned light week
      const logged = older.exercise_logs.filter(x => x.exercise_sets.length); // an entry with no sets is not a past result (#7)
      const l = (log.plan_exercise_id && logged.find(x => x.plan_exercise_id === log.plan_exercise_id)) || logged.find(x => x.exercise_name === log.exercise_name);
      if (l) return workOf(l)?.value ?? null;
    }
    return null;
  }
  const TREND = {
    '↑': { cls: 'text-fl-ok-text', label: 'More than last time' },
    '↓': { cls: 'text-fl-tx2', label: 'Less than last time' },
    '→': { cls: 'text-fl-tx2', label: 'About the same as last time' },
  } as const;

  return (
    <main className={ui.main}>
      <Link href={back.href} className="-ml-1 mb-1 inline-flex h-10 items-center gap-1 px-1 text-sm font-semibold text-fl-tx2"><span aria-hidden="true">←</span> {back.label}</Link>
      <h1 className={`${ui.h1} mb-5`}>All workouts</h1>

      {loading && sessions.length === 0 && <p className="text-fl-tx2">Loading...</p>}

      {failed && sessions.length === 0 && (
        <p role="alert" className="rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">⚠ Couldn&apos;t load your workouts. Check your connection and <button onClick={() => loadPage(null)} className="underline">try again</button>.</p>
      )}

      {!loading && !failed && sessions.length === 0 && (
        <section className={`${ui.card} text-center`}>
          <p className="mb-4 text-fl-tx2">No workouts yet. Finished workouts show up here with every set you logged.</p>
          <Link href="/log" className={ui.primary}>Start a workout</Link>
        </section>
      )}

      <div className="space-y-4">
        {sessions.map((session, sessionIndex) => {
          const setCount = session.exercise_logs.reduce((n, l) => n + l.exercise_sets.length, 0);
          return (
            <section key={session.id} className={ui.card}>
              <h2 className="flex items-center gap-2 text-xl font-bold">{session.day_name ?? session.workout_days?.day_name ?? 'Workout'}
                {session.is_deload && <span className="rounded-full border border-fl-field px-2 py-0.5 text-xs font-semibold text-fl-tx2">Deload</span>}</h2>
              <p className="text-sm text-fl-tx2">
                {parseLocalDate(session.session_date).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
                {setCount > 0 && ` · ${setCount} ${setCount === 1 ? 'set' : 'sets'}`}
              </p>

              {/* An exercise entry with no sets (e.g. its only set was undone) is not shown, and never gets a trend (#7). */}
              {setCount === 0 && <p className="mt-3 border-t border-fl-line pt-3 text-sm text-fl-tx2">No sets logged</p>}
              <ul className="mt-3 divide-y divide-fl-line border-t border-fl-line empty:hidden">
                {session.exercise_logs.filter(log => log.exercise_sets.length > 0).map(log => {
                  const kind = kindOf(log);
                  const work = workOf(log);
                  const trend = session.is_deload || !work ? null : getTrend(work.value, previousWork(sessionIndex, log));
                  const sorted = [...log.exercise_sets].sort((a, b) => a.set_number - b.set_number || a.id.localeCompare(b.id));
                  const rx = prescriptionText(log.target_sets, log.target_rep_min, log.target_rep_max, kind === 'time' || kind === 'loaded_time' ? 'seconds' : 'reps');
                  return (
                    <li key={log.id} className="py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="min-w-0 font-semibold">{log.exercise_name}{rx && <span className="ml-1.5 text-xs font-normal text-fl-tx2">{rx}</span>}</h3>
                        <span className="flex shrink-0 items-baseline gap-1.5 text-xs tabular-nums text-fl-tx2">
                          {trend && work && <span className={`text-base font-bold ${TREND[trend].cls}`} title={`${TREND[trend].label} (${work.what})`}>
                            <span aria-hidden="true">{trend}</span><span className="sr-only">{TREND[trend].label} ({work.what})</span></span>}
                          {work && work.value > 0 && (kind === 'load'
                            ? `${Math.round(show(work.value, unit)).toLocaleString('en-US')} ${label(unit)} moved${work.what.includes('per hand') ? ' (per hand)' : ''}`
                            : `${work.value} ${kind === 'time' ? 's' : 'reps'} total`)}
                        </span>
                      </div>
                      {sorted.length > 0 ? (
                        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={`${log.exercise_name} sets`}>
                          {sorted.map((set, i) => (
                            <li key={set.id} className="rounded-lg bg-fl-s2 px-2.5 py-1 text-sm tabular-nums">
                              <span className="sr-only">Set {i + 1}: </span>
                              {setText(kind, set, unit)}
                              {set.set_type === 'warmup' && <span className="ml-1 text-xs text-fl-tx2">warm-up</span>}
                              {set.set_type === 'drop' && <span className="ml-1 text-xs text-fl-tx2">drop</span>}
                              {set.skipped && <span className="ml-1 text-xs text-fl-tx2">skipped</span>}
                              {set.rir != null && <span className="ml-1 text-xs text-fl-tx2">RIR {set.rir}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : <p className="mt-1 text-sm text-fl-tx2">No sets logged</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {sessions.length > 0 && failed && <p role="alert" className="mt-4 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">⚠ Couldn&apos;t load older workouts. <button onClick={() => loadPage(sessions.at(-1)!)} className="underline">Try again</button></p>}
      {more && !failed && (
        <button onClick={() => loadPage(sessions.at(-1)!)} disabled={loading} className={`${ui.secondary} mt-4`}>{loading ? 'Loading...' : 'Show older workouts'}</button>
      )}
      {!more && !failed && sessions.length > PAGE && <p className="mt-4 text-center text-sm text-fl-tx2">That&apos;s every workout ({sessions.length}).</p>}
    </main>
  );
}
