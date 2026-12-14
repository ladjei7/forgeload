'use client';
// One lift over time: a single orange line (no legend needed; the heading names it), recessive grid,
// end-dot with a surface ring, the latest value labelled. Tap, drag or use arrow keys to read any
// workout; the same numbers are always listed in the table under the chart.
import { useState } from 'react';
import { setLabel, recordName, dateLabel, type Point } from '../lib/progressStats';
import { chartMeaning, lowerIsBetter, type MeasureKind } from '../lib/measure';
import { show, label, type Unit } from '../lib/units';

const W = 320, H = 150, L = 12, R = 14, T = 14, B = 22;

export default function LiftChart({ points: raw, kind, name, unit = 'lb' }: { points: Point[]; kind: MeasureKind; name: string; unit?: Unit }) {
  const [hover, setHover] = useState<number | null>(null);
  const unitName = label(unit);
  // Estimates and weights are computed in pounds; shown in the person's unit. Reps and seconds are plotted as they are.
  const points = kind === 'load' || kind === 'added' || kind === 'assisted' ? raw.map(p => ({ ...p, value: show(p.value, unit) })) : raw;
  // Deload workouts are planned light weeks: shown as hollow, dimmed points off the line, so they
  // never read as a step back.
  const line = points.filter(p => !p.deload);
  if (line.length < 2) return <p className="text-sm text-fl-tx2">Log this exercise once more to see a trend.</p>;

  const vals = points.map(p => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(2, Math.round((hi - lo) * 0.15)); lo = Math.max(0, lo - pad); hi = hi + pad;
  const t0 = +points[0].date, t1 = +points[points.length - 1].date;
  const x = (p: Point) => L + (t1 === t0 ? 0.5 : (+p.date - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = line.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const area = `${path} L${x(line[line.length - 1]).toFixed(1)},${H - B} L${x(line[0]).toFixed(1)},${H - B} Z`;
  const ticks = [lo, (lo + hi) / 2, hi].map(v => Math.round(v));
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const last = points[points.length - 1];
  const i = hover ?? points.length - 1;
  const cur = points[i];

  function nearest(clientX: number, el: SVGSVGElement) {
    const r = el.getBoundingClientRect(); const px = ((clientX - r.left) / r.width) * W;
    let best = 0; points.forEach((p, k) => { if (Math.abs(x(p) - px) < Math.abs(x(points[best]) - px)) best = k; });
    setHover(best);
  }

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-sm" aria-live="polite">
        <span className="font-semibold tabular-nums text-fl-tx">{setLabel(cur, unit, kind)}{cur.record && <span className="ml-1.5 text-xs font-semibold text-fl-ok-text">New {recordName(kind).toLowerCase()}</span>}{cur.deload && <span className="ml-1.5 text-xs font-semibold text-fl-tx2">Deload</span>}{cur.weightUp && <span className="ml-1.5 text-xs font-semibold text-fl-ok-text">▲ Moved up to {show(cur.workWeight, unit)} {unitName}</span>}</span>
        <span className="text-xs tabular-nums text-fl-tx2">{dateLabel(cur, points)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none select-none outline-none" role="img" tabIndex={0}
        aria-label={`${name}: ${points.length} workouts${points.length > line.length ? ` (${points.length - line.length} deload)` : ''}${points.some(p => p.weightUp) ? `, moved up in weight ${points.filter(p => p.weightUp).length} ${points.filter(p => p.weightUp).length === 1 ? 'time' : 'times'}` : ''}, plotting ${chartMeaning(kind, unit)}, first ${setLabel(points[0], unit, kind)} on ${fmt(points[0].date)}, latest ${setLabel(last, unit, kind)} on ${dateLabel(last, points)}. Use left and right arrow keys to read each workout.`}
        onPointerMove={e => nearest(e.clientX, e.currentTarget)} onPointerDown={e => nearest(e.clientX, e.currentTarget)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') { e.preventDefault(); setHover(Math.max(0, i - 1)); }
          if (e.key === 'ArrowRight') { e.preventDefault(); setHover(Math.min(points.length - 1, i + 1)); }
        }}>
        {ticks.map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--fl-line)" strokeWidth="1" />
            {/* No numbers on this axis: the line is a blend of weight and reps, so it has no unit to read. */}
          </g>
        ))}
        <text x={L} y={H - 6} fontSize="10" fill="var(--fl-tx2)">{fmt(points[0].date)}</text>
        <text x={W - R} y={H - 6} fontSize="10" fill="var(--fl-tx2)" textAnchor="end">{fmt(last.date)}</text>
        <path d={area} fill="var(--fl-acc)" opacity="0.1" />
        <path d={path} fill="none" stroke="var(--fl-acc)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {/* A step up in weight: a small triangle above the point (shape, not just color). The estimate
            often dips right after one, because the reps start over at the bottom of the range. */}
        {points.filter(p => p.weightUp).map(p => (
          <path key={'up' + p.sessionId} d={`M${(x(p) - 4).toFixed(1)},${(y(p.value) - 8).toFixed(1)} l4,-6 l4,6 z`} fill="var(--fl-ok)" />
        ))}
        {points.filter(p => p.deload).map(p => (
          <circle key={p.sessionId} cx={x(p)} cy={y(p.value)} r="3.5" fill="var(--fl-s1)" stroke="var(--fl-tx2)" strokeWidth="1.5" opacity="0.8" />
        ))}
        {hover !== null && <line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} stroke="var(--fl-tx2)" strokeWidth="1" />}
        <circle cx={x(cur)} cy={y(cur.value)} r="4.5" fill={cur.deload ? 'var(--fl-s1)' : 'var(--fl-acc)'} stroke={cur.deload ? 'var(--fl-tx2)' : 'var(--fl-s1)'} strokeWidth="2" />
      </svg>
      <p className="mt-1 text-xs text-fl-tx2">Line: {chartMeaning(kind, unit)}{lowerIsBetter(kind) ? '. Down is progress.' : '.'}</p>
    </div>
  );
}
