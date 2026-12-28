'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { supabase } from './lib/supabase';
import { nextDayId } from './lib/rotation';
import { chooseNext, homePrompt, localDate, type NextPick, type HomePrompt } from './lib/schedule';
import { loadScheduleState } from './lib/scheduleData';
import SchedulePrompt from './components/SchedulePrompt';
import { pickCurrent } from './lib/pickCurrent';
import { getUnit } from './lib/units';
import SwapSuggestionCard from './components/SwapSuggestionCard';
import { loadLiveHistory } from './lib/historyQuery';
import { storedPlanId } from './lib/currentPlan';
import { summarize, compactTarget, compactLast, weekDots, weekStart, todayIndex, estimateMinutes, rotationPosition, type ExSummary, type HistEntry, type PlanExLite } from './lib/homeSummary';
import { buildProfile, type ExerciseSettings } from './lib/engine';
import { exerciseKey } from './lib/engine/fromDb';
import { trackingOr, measureUnclear } from './lib/movements';

type Recent = { id: string; dayName: string; completedAt: string; sets: number };
type Home = {
  planCount: number;
  planName: string;
  active: { dayName: string } | null;
  next: { dayName: string; exercises: ExSummary[]; pos: { n: number; of: number } | null; minutes: number; histFailed?: boolean } | null;
  dots: boolean[];
  emptyPlan: boolean;
  weekCount: number;
  total: number;
  recent: Recent[];
  /** Weekly schedule state (rotation mode: pick.why === 'rotation' and no prompt). */
  sched: { planId: string; today: string; pick: NextPick; prompt: HomePrompt; names: Record<string, string>; weekly: boolean; days: string[] } | null;
  /** This week (Monday to Sunday, local time): finished workouts, and the days they were on (UX-07). */
  week: { workouts: number; days: number };
};

const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
function lsGet(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }

const card = 'rounded-2xl bg-fl-s1 border border-fl-line p-5';
const primary = 'flex h-14 w-full items-center justify-center rounded-xl bg-fl-acc text-lg font-bold text-fl-on-acc';

export default function HomePage() {
  const [data, setData] = useState<Home | null>(null);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [reloadKey, setReloadKey] = useState(0); // bumped after answering a schedule prompt
  const [showAllEx, setShowAllEx] = useState(false); // Up next shows 3 exercises until expanded

  useEffect(() => {
    supabase.auth.getSession().then(({ data: s }) => setEmail(s.session?.user.email ?? ''));
    (async () => {
      try {
        const { data: plans } = await supabase.from('workout_plans').select('id, name, is_active').order('created_at');
        const planList = (plans ?? []) as { id: string; name: string; is_active: boolean | null }[];
        const h: Home = { planCount: planList.length, planName: '', active: null, next: null, emptyPlan: false, weekCount: 0, total: 0, recent: [], dots: Array(7).fill(false), sched: null, week: { workouts: 0, days: 0 } };

        // An unfinished workout always comes first.
        const { data: act } = await supabase
          .from('workout_sessions').select('id, day_name, workout_days(day_name, plan_id)')
          .is('completed_at', null).order('started_at', { ascending: false }).limit(1);
        const a = act?.[0] as unknown as { day_name: string | null; workout_days: { day_name: string; plan_id: string } | { day_name: string; plan_id: string }[] | null } | undefined;
        if (a) h.active = { dayName: a.day_name ?? one(a.workout_days)?.day_name ?? 'Workout' };

        if (planList.length) {
          const stored = storedPlanId();
          const plan = pickCurrent(planList, stored)!;
          h.planName = plan.name;
          const { data: days } = await supabase
            .from('workout_days').select('id, day_name, sort_order').eq('plan_id', plan.id).order('sort_order');
          const dayList = (days ?? []) as { id: string; day_name: string }[];
          if (dayList.length) {
            const ids = dayList.map(d => d.id);
            const [{ data: last }, { data: exs }] = await Promise.all([
              supabase.from('workout_sessions').select('workout_day_id, exercise_logs!inner(exercise_sets!inner(id))').in('workout_day_id', ids)
                .not('completed_at', 'is', null).order('completed_at', { ascending: false }).limit(1),
              supabase.from('plan_exercises').select('id, workout_day_id, exercise_name, exercise_id, target_sets, rep_min, rep_max, sort_order').in('workout_day_id', ids).order('sort_order'),
            ]);
            const byDay = new Map<string, PlanExLite[]>();
            for (const r of (exs ?? []) as { id: string; workout_day_id: string; exercise_name: string; exercise_id: string | null; target_sets: number; rep_min: number; rep_max: number }[]) {
              byDay.set(r.workout_day_id, [...(byDay.get(r.workout_day_id) ?? []), { id: r.id, name: r.exercise_name, exerciseId: r.exercise_id, sets: r.target_sets, repMin: r.rep_min, repMax: r.rep_max }]);
            }
            const lastId = (last?.[0] as { workout_day_id: string } | undefined)?.workout_day_id ?? null;
            let nextId = nextDayId(dayList, lastId, id => byDay.has(id));
            // Weekly schedule, if the user turned it on: planned or moved workouts come first.
            try {
              const st = await loadScheduleState(plan.id, ids);
              const today = localDate(new Date());
              const pick = chooseNext({ ...st, today, rotationNext: nextId });
              if (pick.dayId && byDay.has(pick.dayId)) nextId = pick.dayId;
              const prompt = homePrompt({ ...st, today, activeSessionId: h.active ? 'active' : null, promptedKeys: [] });
              const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
              h.sched = { planId: plan.id, today, pick, prompt, names: Object.fromEntries(dayList.map(d => [d.id, d.day_name])),
                weekly: st.sch.mode === 'weekly', days: [...new Set(st.sch.slots.map(sl => sl.weekday))].sort((a, b) => a - b).map(w => WD[w]) };
            } catch { /* the rotation still works without the schedule */ }
            const next = dayList.find(d => d.id === nextId);
            if (next && byDay.has(next.id)) {
              const planEx = byDay.get(next.id) ?? [];
              // Last performance for these exercises, from COMPLETED sessions only (same source the workout screen uses).
              const exIds = planEx.map(e => e.exerciseId).filter(Boolean).join(',');
              const blocks = planEx.map((e, i) => ({ id: e.id ?? `plan-${i}`, exercise_name: e.name, exercise_id: e.exerciseId, rep_min: e.repMin, rep_max: e.repMax }));
              const [histRead, { data: metaRows }, settingsRes] = await Promise.all([
                loadLiveHistory(blocks), // newest logs per exercise, same query and order as the workout screen
                exIds ? supabase.from('exercises').select('id, tracking_type, load_convention, equipment, mechanic').in('id', exIds.split(',')) : Promise.resolve({ data: [] }),
                supabase.from('exercise_settings').select('exercise_key, weight_step_lb, rest_seconds').in('exercise_key', planEx.map(e => exerciseKey({ exercise_id: e.exerciseId, exercise_name: e.name }))).then(r => r, () => ({ data: null })),
              ]);
              const entries: HistEntry[] = histRead.rows.map(r => ({ id: r.id, sessionId: r.workout_session_id, planExerciseId: r.plan_exercise_id ?? null, name: r.exercise_name, exerciseId: r.exercise_id,
                at: one(r.workout_sessions)?.completed_at ?? '', is_deload: one(r.workout_sessions)?.is_deload ?? false, sets: r.exercise_sets ?? [],
                prescription: r.target_rep_min && r.target_rep_max ? { sets: r.target_sets ?? 0, repMin: r.target_rep_min, repMax: r.target_rep_max } : null }));
              const metaById = new Map(((metaRows ?? []) as { id: string; tracking_type: string; load_convention: string; equipment: string | null; mechanic: string | null }[]).map(m => [m.id, m]));
              const settingsByKey = new Map(((settingsRes?.data ?? []) as { exercise_key: string; weight_step_lb: number | null; rest_seconds: number | null }[])
                .map(r => [r.exercise_key, { weightStepLb: r.weight_step_lb == null ? null : Number(r.weight_step_lb), restSeconds: r.rest_seconds } as ExerciseSettings]));
              const u = getUnit();
              const profileFor = (p: PlanExLite) => { const m = p.exerciseId ? metaById.get(p.exerciseId) : undefined;
                const tracking = trackingOr(m?.tracking_type, p.name); return buildProfile(m || tracking ? { tracking, load: m?.load_convention, equipment: m?.equipment, mechanic: m?.mechanic } : null, u, settingsByKey.get(exerciseKey({ exercise_id: p.exerciseId, exercise_name: p.name }))); };
              h.next = { dayName: next.day_name, exercises: summarize(planEx, entries, u, profileFor, histRead.failed, p => measureUnclear({ linked: !!p.exerciseId, tracking: metaById.get(p.exerciseId ?? '')?.tracking_type, name: p.name, max: p.repMax })), pos: rotationPosition(dayList.map(d => d.id), next.id), minutes: estimateMinutes(planEx), histFailed: histRead.failed };
            }
            else h.emptyPlan = true;
          } else h.emptyPlan = true;
        }

        const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
        const { data: wk } = await supabase.from('workout_sessions').select('completed_at, exercise_logs!inner(exercise_sets!inner(id))')
          .not('completed_at', 'is', null).gte('completed_at', new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString());
        const done = ((wk ?? []) as { completed_at: string }[]).map(r => r.completed_at);
        h.dots = weekDots(done, new Date());
        // Workouts are sessions, not days: two on one day count as two (UX-07). Same local-time week as the dots.
        const ws = +weekStart(new Date());
        h.week = { workouts: done.filter(iso => { const t = new Date(iso); return +new Date(t.getFullYear(), t.getMonth(), t.getDate()) >= ws; }).length, days: h.dots.filter(Boolean).length };
        const [{ count: total }, { count: week }, { data: rec }] = await Promise.all([
          supabase.from('workout_sessions').select('id, exercise_logs!inner(exercise_sets!inner(id))', { count: 'exact', head: true }).not('completed_at', 'is', null),
          supabase.from('workout_sessions').select('id, exercise_logs!inner(exercise_sets!inner(id))', { count: 'exact', head: true }).not('completed_at', 'is', null).gte('completed_at', weekAgo),
          supabase.from('workout_sessions').select('id, completed_at, day_name, workout_days(day_name), exercise_logs!inner(exercise_sets!inner(id))')
            .not('completed_at', 'is', null).order('completed_at', { ascending: false }).limit(3),
        ]);
        h.total = total ?? 0; h.weekCount = week ?? 0;
        h.recent = ((rec ?? []) as unknown as {
          id: string; completed_at: string; day_name: string | null; workout_days: { day_name: string } | { day_name: string }[] | null;
          exercise_logs: { exercise_sets: { id: string }[] | null }[] | null;
        }[]).map(r => ({
          id: r.id, dayName: r.day_name ?? one(r.workout_days)?.day_name ?? 'Workout', completedAt: r.completed_at,
          sets: (r.exercise_logs ?? []).reduce((n, l) => n + (l.exercise_sets?.length ?? 0), 0),
        }));
        setData(h);
      } catch {
        setError('Could not load your home screen. Check your connection and refresh.');
      }
    })();
  }, [reloadKey]);

  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  return (
    <main className="mx-auto max-w-xl px-4 pb-8 pt-6 text-fl-tx">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Image src="/brand/forgeload-symbol-1024.png" alt="" width={44} height={32} className="fl-logo-dark h-8 w-auto" priority />
        <Image src="/brand/forgeload-symbol-light-1024.png" alt="" width={44} height={32} className="fl-logo-light h-8 w-auto" />
        <div className="min-w-0">
          <h1 className="text-2xl font-bold leading-none tracking-tight">Forgeload</h1>
          <p className="mt-1 text-xs text-fl-tx2">Plan. Log. Overload.</p>
        </div>
      </div>

      {error && <p role="alert" className="mb-4 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">{error}</p>}
      {!data && !error && <p className="text-fl-tx2">Loading...</p>}

      {data && (
        <div className="space-y-4">
          {data.active ? (
            <section className={card}>
              <div className="text-xs uppercase tracking-wide text-fl-tx2">In progress</div>
              <h2 className="mb-3 mt-1 text-2xl font-bold">{data.active.dayName}</h2>
              <Link href="/log" className={primary}>Resume workout</Link>
            </section>
          ) : data.planCount === 0 ? (
            <section className={card}>
              <h2 className="mb-1 text-2xl font-bold">Start with a plan</h2>
              <p className="mb-4 text-fl-tx2">Answer a few quick questions and get a plan that fits your week.</p>
              <Link href="/start" className={primary}>Set up my plan</Link>
              <Link href="/plan" className="mt-3 block text-center text-sm text-fl-tx2 underline-offset-2 hover:underline">Or build it yourself</Link>
            </section>
          ) : data.emptyPlan ? (
            <section className={card}>
              <h2 className="mb-1 text-2xl font-bold">{data.planName}</h2>
              <p className="mb-4 text-fl-tx2">Your plan has no exercises yet. Add some to get your next workout.</p>
              <Link href="/plan" className={primary}>Add exercises</Link>
            </section>
          ) : data.next ? (
            <>
            {data.sched && data.sched.prompt.kind !== 'none' && data.sched.prompt.kind !== 'resume' && (
              <SchedulePrompt prompt={data.sched.prompt} planId={data.sched.planId} today={data.sched.today}
                names={data.sched.names} todayPlanned={data.sched.pick.why === 'planned' ? data.sched.pick.dayId : null}
                onAnswered={() => setReloadKey(k => k + 1)} />
            )}
            <section className={card} aria-label="Next workout">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs uppercase tracking-wide text-fl-tx2">Up next · {data.planName}</div>
                {data.total === 0 && <span className="rounded-full bg-fl-s2 px-2.5 py-1 text-xs text-fl-tx2">First workout</span>}
              </div>
              <h2 className="mt-1 text-2xl font-bold">{data.next.dayName}</h2>
              <p className="mb-3 text-sm text-fl-tx2">
                {(() => {
                  const s = data.sched?.pick;
                  const when = s?.why === 'planned' ? 'Planned for today' : s?.why === 'moved' ? 'Moved to today'
                    : s?.why === 'rest' ? `Rest day today${s.nextPlanned ? `. Next planned: ${new Date(s.nextPlanned.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' })}` : ''}`
                    : data.next.pos ? `Workout ${data.next.pos.n} of ${data.next.pos.of} in your rotation` : '';
                  return [when, data.next.minutes ? `about ${data.next.minutes} min` : ''].filter(Boolean).join(' · ');
                })()}
              </p>
              {/* Start sits right under the title: no scrolling past the list to begin. */}
              {/* UX-15: this opens Train's preview, where the workout actually starts. */}
              <Link href="/log" className={primary}>{data.sched?.pick.why === 'rest' ? 'Review & train anyway' : 'Review & start'}</Link>
              <p className="mt-2 text-center text-xs text-fl-tx2">Next you can check the exercises, pick a different workout or a deload, then start.</p>
              {data.next.histFailed && <p role="alert" className="mt-3 rounded-xl bg-fl-s2 p-3 text-sm text-fl-bad">⚠ Your past workouts didn&apos;t load, so targets aren&apos;t shown. Pull down or reload to try again.</p>}
              <ul id="up-next-list" className="mt-3 divide-y divide-fl-line">
                {data.next.exercises.slice(0, showAllEx ? undefined : 3).map((e, i) => (
                  <li key={`${i}-${e.name}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5">
                    <div className="min-w-0">
                      <div className="font-semibold leading-snug">{e.name}</div>
                      <div className="text-xs text-fl-tx2">{e.sets} {e.sets === 1 ? 'set' : 'sets'} · {e.repMin}-{e.repMax} {e.target.measure === 'seconds' ? 's' : 'reps'}</div>
                    </div>
                    <div className="ml-auto text-right text-sm tabular-nums">
                      {e.lastShown ? (
                        <>
                          <div className="text-fl-tx2">Last {compactLast(e.lastShown, e.target)}</div>
                          <div className="font-semibold">Target {compactTarget(e.target)}</div>
                        </>
                      ) : (
                        <div className="text-fl-tx2">{data.next?.histFailed ? 'Not loaded' : 'Find your weight'}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {data.next.exercises.length > 3 && (
                <button onClick={() => setShowAllEx(v => !v)} aria-expanded={showAllEx} aria-controls="up-next-list" className="h-11 w-full text-sm font-semibold text-fl-tx2 underline-offset-4 hover:underline">
                  {showAllEx ? 'Show fewer' : `Show all ${data.next.exercises.length} exercises`}
                </button>
              )}
              {data.total === 0 && (
                <p className="mt-2 rounded-xl bg-fl-s2 p-3 text-sm leading-relaxed text-fl-tx2">
                  First time through: pick a weight you can lift for the rep range with a rep or two left in the tank. Forgeload remembers it, then shows what you did last time and a target next time.
                </p>
              )}
            </section>
            </>
          ) : null}

          {!data.active && data.planCount > 0 && <SwapSuggestionCard />}

          {data.total > 0 && (
            <section className={card} aria-label="This week">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
                <h2 className="text-lg font-bold">This week</h2>
                {/* UX-07: workouts are counted as workouts; the dots are training days. */}
                <span className="text-sm text-fl-tx2">{data.week.workouts} {data.week.workouts === 1 ? 'workout' : 'workouts'}{data.week.days !== data.week.workouts ? ` on ${data.week.days} ${data.week.days === 1 ? 'day' : 'days'}` : ''}</span>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l, i) => (
                  <div key={i} className="flex min-w-0 flex-col items-center gap-1.5" aria-label={`${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]}: ${data.dots[i] ? 'trained' : i === todayIndex(new Date()) ? 'today' : 'no workout'}`}>
                    <span className={`flex aspect-square w-full max-w-9 items-center justify-center rounded-full text-sm font-bold ${data.dots[i] ? 'bg-fl-ok text-fl-on-ok' : i === todayIndex(new Date()) ? 'border-2 border-fl-field text-fl-tx' : 'border border-fl-line text-fl-tx2'}`}>{data.dots[i] ? '✓' : ''}</span>
                    <span className="text-xs text-fl-tx2">{l}</span>
                  </div>
                ))}
              </div>
              {/* UX-06: the same schedule as the card above. */}
              <p className="mt-3 text-xs text-fl-tx2">
                {data.sched?.weekly
                  ? `You train on a weekly schedule${data.sched.days.length ? ` (${data.sched.days.join(', ')})` : ''}. If you miss a planned day, Home asks once what to do; nothing is skipped unless you say so.`
                  : 'Your plan follows a rotation, not the calendar: a missed day never skips a workout.'}
                {' '}{data.total} {data.total === 1 ? 'workout' : 'workouts'} logged in total.</p>
            </section>
          )}

          {data.recent.length > 0 && (
            <section className={card}>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-bold">Recent workouts</h2>
                <Link href="/history?from=home" className="text-sm text-fl-tx2 underline underline-offset-2">See all</Link>
              </div>
              <ul className="space-y-2">
                {data.recent.map(r => (
                  <li key={r.id} className="flex items-center justify-between border-b border-fl-line pb-2 last:border-0 last:pb-0">
                    <span className="font-semibold">{r.dayName}</span>
                    <span className="text-sm text-fl-tx2">{when(r.completedAt)} · {r.sets} {r.sets === 1 ? 'set' : 'sets'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Link href="/library?from=home" className="block text-center text-sm text-fl-tx2 underline-offset-2 hover:underline">Browse the exercise library</Link>

          <section className={`${card} flex items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-wide text-fl-tx2">Signed in as</div>
              <div className="truncate text-sm">{email || 'your account'}</div>
            </div>
            <Link href="/settings" className="flex h-11 shrink-0 items-center rounded-xl bg-fl-s2 px-4 text-sm font-semibold">Settings</Link>
          </section>
        </div>
      )}
    </main>
  );
}
