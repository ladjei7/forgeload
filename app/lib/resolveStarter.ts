// Which library exercise a starter-plan name means (SCI-01). Pure: unit tested without a database.
import { ALIASES, movement, normName } from './movements.ts';

export type LibraryRow = { id: string; name: string; tracking_type?: string | null; is_custom?: boolean | null };

const TIMED = new Set(['duration', 'weight_duration', 'distance_duration']);

/**
 * Exact name first, then the reviewed library names for the same exercise, then the shortest name containing every word,
 * unless that is a different starter exercise. The match must be measured the way the plan is written: a custom "Plank"
 * logged as weight x reps is never linked to a 30-60 second plan row. Built-in exercises win over a custom one with the
 * same name. No fit: null, and the plan keeps its own name with no link.
 */
export function resolveStarter(want: string, rows: LibraryRow[]): LibraryRow | null {
  const m = movement(want), timed = m?.measure === 'seconds';
  const fits = rows.filter(r => !m || (r.tracking_type ? TIMED.has(r.tracking_type) === timed : !timed))
    .sort((a, b) => Number(!!a.is_custom) - Number(!!b.is_custom)); // stable: the database's order otherwise
  for (const n of [want, ...(ALIASES[want] ?? [])]) {
    const hit = fits.find(r => r.name === n) ?? fits.find(r => normName(r.name) === normName(n));
    if (hit) return hit;
  }
  const words = normName(want).split(' ');
  return fits.filter(r => words.every(w => normName(r.name).includes(w)) && (!m || !movement(r.name) || movement(r.name) === m))
    .sort((a, b) => a.name.length - b.name.length)[0] ?? null;
}
