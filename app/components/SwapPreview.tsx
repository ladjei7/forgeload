'use client';
// What a lasting swap changes, shown before it is made (SCI-11): workouts, lost movement, and a new range to check when
// the old one can't carry over. The parent keeps the typed range and does the saving.
import { impactLines, type SwapImpact } from '../lib/swapImpact';

export type TypedRange = { min: string; max: string } | null;
export const effectiveRange = (i: SwapImpact, t: TypedRange) => (i.range ? { min: t?.min ?? String(i.range.min), max: t?.max ?? String(i.range.max) } : null);

export default function SwapPreview({ impact, from, to, typed, setTyped, today = false }: {
  impact: SwapImpact; from: string; to: string; typed: TypedRange; setTyped: (t: TypedRange) => void; today?: boolean;
}) {
  const r = effectiveRange(impact, typed);
  const lines = impactLines(impact, from, to).slice(today ? (impact.lost ? 2 : 1) : 0); // for today only, just the range matters
  if (!lines.length) return null;
  const box = 'mt-1 h-11 w-full rounded-lg border border-fl-field bg-fl-s1 px-3 text-base tabular-nums';
  return (
    <div role="group" aria-label="What this swap changes" className="mb-3 rounded-xl border border-fl-line bg-fl-s1 p-3 text-sm">
      {lines.map((l, i) => <p key={i} className={i ? 'mt-1' : ''}>{l}</p>)}
      {r && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-xs text-fl-tx2">From ({impact.to})<input inputMode="numeric" value={r.min} onChange={e => setTyped({ ...r, min: e.target.value })} className={`${box} text-fl-tx`} /></label>
          <label className="text-xs text-fl-tx2">To ({impact.to})<input inputMode="numeric" value={r.max} onChange={e => setTyped({ ...r, max: e.target.value })} className={`${box} text-fl-tx`} /></label>
        </div>
      )}
    </div>
  );
}
