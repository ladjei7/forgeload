import { supabase } from './supabase';

// Which plan is "current". Saved two ways: on the account (workout_plans.is_active, so every device
// agrees) and on this device under that account (so it still works offline). Plans are ordered oldest first.

import { pickCurrent, type PlanRow } from './pickCurrent';
import { getOwn, setOwn, ACCOUNT } from './deviceStore';
export { pickCurrent, type PlanRow };

export function storedPlanId(): string | null {
  return getOwn(ACCOUNT.plan);
}

/** Makes one plan current on this device and on the account. Never deletes or changes anything else. */
export async function setCurrentPlan(id: string): Promise<boolean> {
  setOwn(ACCOUNT.plan, id);
  const a = await supabase.from('workout_plans').update({ is_active: true }).eq('id', id);
  if (a.error) return false;
  const b = await supabase.from('workout_plans').update({ is_active: false }).neq('id', id);
  return !b.error;
}
