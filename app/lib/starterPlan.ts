// The one composition behind every starter plan: onboarding, "change training days" and the tests all call this, so
// what the tests check is what people get (SCI-12). Pure: no database, no UI.
import { TEMPLATES, forExperience, type PlanTemplate } from './templates.ts';
import { recommendPlan, tailorTemplate, fitToTime, type Experience, type Goal, type Minutes, type Rec } from './recommend.ts';
import { applyComfort, type Comfort } from './comfort.ts';
import { applyAreas, applyFocus, inFocus, type Area, type Focus } from './personalize.ts';

export type StarterAnswers = {
  days: number; experience: Experience; goal: Goal; minutes: Minutes; comfort: Comfort; focus: Focus[]; areas: Area[];
  /** Another offered plan the person picked instead of the recommendation. */
  templateId?: string | null;
};
export type StarterPlan = { rec: Rec; tpl: PlanTemplate; comfortNotes: string[]; focusNotes: string[]; areaNotes: string[]; insteadOf: (name: string) => string | undefined };

export function buildStarterPlan(a: StarterAnswers): StarterPlan {
  const rec = recommendPlan(a.days, a.experience);
  const found = TEMPLATES.find(t => t.id === (a.templateId || rec.primary)) ?? TEMPLATES.find(t => t.id === rec.primary)!;
  // Order: experience, comfort (which version of each lift), goal and time (what fits), then areas to
  // go easy on (so the note only talks about exercises that are really in the plan), then focus.
  const newer = a.experience === 'new' || a.experience === 'brand_new';
  const adapted = applyComfort(forExperience(found, a.experience), a.comfort);
  const tailored = tailorTemplate(adapted.tpl, a.goal, a.minutes, { newer });
  const gentle = applyAreas(tailored, a.areas);
  const focused = applyFocus(gentle.tpl, a.focus);
  // Swaps and focus sets change the length a little: one last pass keeps every workout in the picked time.
  const tpl = fitToTime(focused.tpl, a.minutes, n => inFocus(n, a.focus), { newer });
  return { rec, tpl, comfortNotes: adapted.notes, focusNotes: focused.notes, areaNotes: gentle.notes, insteadOf: n => gentle.swapped?.[n] ?? adapted.swapped[n] };
}
