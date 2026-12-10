// Which plan is "current". Saved two ways: on the account (workout_plans.is_active, so every device
// agrees) and on this device under that account (so it still works offline). Plans are ordered oldest first.

import { pickCurrent, type PlanRow } from './pickCurrent';
import { getOwn, ACCOUNT } from './deviceStore';
export { pickCurrent, type PlanRow };
export { setCurrentPlan } from './planWrites';

export function storedPlanId(): string | null {
  return getOwn(ACCOUNT.plan);
}
