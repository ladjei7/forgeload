import { supabase } from './supabase';
import type { PlanTemplate } from './templates';
import { createPlan, type CreateResult } from './planWrites';
import type { NewDay } from './planRules';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The plan a template makes, with each exercise linked to the library where it can be found. */
export async function templateDays(tpl: PlanTemplate): Promise<NewDay[]> {
  // Exact name first; otherwise the shortest result containing every word; otherwise the template's own name with
  // no link. Nothing is guessed. A failed lookup leaves that exercise unlinked.
  const wanted = [...new Set(tpl.days.flatMap(d => d.exercises.map(e => e[0])))];
  const found: Record<string, { id: string; name: string } | null> = {};
  await Promise.all(wanted.map(async w => {
    const { data } = await supabase.rpc('search_exercises', { q: w, lim: 10 });
    const rows = (data ?? []) as { id: string; name: string }[];
    const exact = rows.find(r => norm(r.name) === norm(w));
    if (exact) { found[w] = exact; return; }
    const tokens = norm(w).split(' ');
    const hits = rows.filter(r => { const x = norm(r.name); return tokens.every(t => x.includes(t)); });
    hits.sort((a, b) => a.name.length - b.name.length);
    found[w] = hits[0] ?? null;
  }));
  return tpl.days.map(d => ({
    name: d.name,
    exercises: d.exercises.map(([name, sets, rep_min, rep_max]) => ({ name: found[name]?.name ?? name, exercise_id: found[name]?.id ?? null, sets, rep_min, rep_max })),
  }));
}

/**
 * Creates a plan from a template in one step: the whole plan or nothing. `requestId` identifies this intended
 * creation; repeating it (a retry) returns the plan already made. `current: false` adds it without making it current.
 */
export async function createPlanFromTemplate(tpl: PlanTemplate, opts: { requestId: string; current?: boolean }): Promise<CreateResult> {
  const days = await templateDays(tpl);
  return createPlan({ requestId: opts.requestId, name: tpl.name, current: opts.current ?? true, days });
}
