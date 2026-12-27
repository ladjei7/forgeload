'use client';
// Plan tab: choose how the plan follows the week. Rotation is the default and needs nothing set up.
// Weekly: pick which workout goes on which day; Home then shows today's planned workout and asks
// (once) about a planned workout that was missed. Saving restarts the schedule from today, so
// nothing earlier can count as missed.
import { useEffect, useState } from 'react';
import { suggestSchedule, unplanned, type Schedule, type Slot } from '../lib/schedule';
import { loadSchedule, saveSchedule, ROTATION } from '../lib/scheduleData';
import { getOwnJson, ACCOUNT } from '../lib/deviceStore';
import { ui, Notice } from './ui';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function ScheduleEditor({ planId, days }: { planId: string; days: { id: string; day_name: string }[] }) {
  const [saved, setSaved] = useState<Schedule | null>(null);
  const [mode, setMode] = useState<Schedule['mode']>('rotation');
  const [slots, setSlots] = useState<Slot[]>([]);
  // Visits a week: what was agreed when the plan was made, if this device knows; otherwise one per workout, shown and editable.
  const [visits, setVisits] = useState(() => { const v = Number(getOwnJson<{ visits?: unknown }>(ACCOUNT.answers, {}).visits); return v >= 1 && v <= 7 ? v : Math.min(7, Math.max(1, days.length)); });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    loadSchedule(planId).then(s => { if (!alive) return; setSaved(s); setMode(s.mode); setSlots(s.slots); setMsg(null); }, () => { if (alive) setSaved(ROTATION); });
    return () => { alive = false; };
  }, [planId]);

  const valid = slots.filter(s => days.some(d => d.id === s.dayId)); // a removed workout drops out
  const dayFor = (w: number) => valid.find(s => s.weekday === w)?.dayId ?? '';
  const setDay = (w: number, dayId: string) => setSlots([...valid.filter(s => s.weekday !== w), ...(dayId ? [{ weekday: w, dayId }] : [])].sort((a, b) => a.weekday - b.weekday));
  const ids = days.map(d => d.id), left = unplanned(ids, valid).map(id => days.find(d => d.id === id)!.day_name);
  const suggest = (n: number) => { setSlots(suggestSchedule(ids, 0, n).slots); setMsg(null); };
  const changed = saved && (mode !== saved.mode || JSON.stringify(valid) !== JSON.stringify(saved.slots.filter(s => days.some(d => d.id === s.dayId))));

  async function save() {
    if (busy) return;
    if (mode === 'weekly' && valid.length === 0) return setMsg({ kind: 'error', text: 'Pick at least one training day, or switch back to rotation.' });
    setBusy(true);
    const next: Schedule = { mode, weekStart: 0, slots: mode === 'weekly' ? valid : [] };
    const { error } = await saveSchedule(planId, next);
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: "Couldn't save your schedule. Check your connection and try again." });
    setSaved(next);
    setMsg({ kind: 'ok', text: mode === 'weekly' ? 'Schedule saved. Home will show what is planned each day, starting today.' : 'Back to rotation: just do the next workout whenever you train.' });
  }

  if (!saved) return null;
  const summary = saved.mode === 'weekly' ? `Weekly: ${saved.slots.map(sl => WEEKDAYS[sl.weekday].slice(0, 3)).join(', ') || 'no days'}` : 'Rotation';
  // UX-08: a disclosure of its own, so the workout's exercises stay at the top of the page.
  return (
    <details className={`${ui.card} group mt-4`} aria-label="Schedule">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 [&::-webkit-details-marker]:hidden">
        <h2 className={ui.h2}>Schedule</h2>
        <span className="text-sm text-fl-tx2">{summary} <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-180">▾</span></span>
      </summary>
      <div className="mt-3 space-y-2" role="radiogroup" aria-label="How this plan follows your week">
        {([
          ['rotation', 'Rotation (recommended)', 'Do the next workout whenever you train. Missing a day never puts you behind.'],
          ['weekly', 'Weekly schedule', "Pick your training days. Home shows what's planned and asks once if you miss one."],
        ] as const).map(([id, title, sub]) => (
          <button key={id} role="radio" aria-checked={mode === id} onClick={() => { setMode(id); setMsg(null); if (id === 'weekly' && valid.length === 0) suggest(visits); }}
            className={`w-full break-words rounded-xl border p-3 text-left ${mode === id ? 'border-fl-acc bg-fl-tint' : 'border-fl-line bg-fl-s2'}`}>
            <span className="block font-semibold">{title}</span>
            <span className="block text-sm text-fl-tx2">{sub}</span>
          </button>
        ))}
      </div>

      {mode === 'weekly' && (
        <div className="mt-4">
          <label className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm font-semibold">
            Days a week you&apos;ll train
            <select value={visits} onChange={e => { const n = Number(e.target.value); setVisits(n); suggest(n); }} className={`${ui.input} h-11 w-24`} aria-label="Days a week you'll train">
              {[1, 2, 3, 4, 5, 6, 7].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          {left.length > 0 && valid.length > 0 && (
            <p role="note" className="mb-2 rounded-xl bg-fl-s2 p-3 text-sm">
              Fixed days repeat the same workouts every week, so <span className="font-semibold">{left.join(' and ')}</span> would never come up. Rotation goes through all {days.length} workouts in order, however often you train.
            </p>
          )}
          <div className="divide-y divide-fl-line">
            {WEEKDAYS.map((w, i) => (
              <label key={w} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <span className="w-24 shrink-0 text-sm font-semibold">{w}</span>
                <select value={dayFor(i)} onChange={e => { setDay(i, e.target.value); setMsg(null); }} className={`${ui.input} h-11 min-w-0 flex-1 basis-40`} aria-label={`${w} workout`}>
                  <option value="">Rest</option>
                  {days.map(d => <option key={d.id} value={d.id}>{d.day_name}</option>)}
                </select>
              </label>
            ))}
          </div>
          <button onClick={() => suggest(visits)} className={`${ui.textBtn} -ml-2 mt-1`}>Suggest days for me</button>
        </div>
      )}

      {changed && <button onClick={save} disabled={busy} className={`${ui.secondary} mt-3`}>{busy ? 'Saving...' : 'Save schedule'}</button>}
      {msg && <div className="mt-3"><Notice msg={msg} /></div>}
    </details>
  );
}
