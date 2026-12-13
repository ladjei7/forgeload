# Workout summary: Total lifted counts legacy sets

Branch `r01-legacy-volume`, stacked on PR #4 (`r01-finish-counts` at `9465b5e`, verified independently).

## Problem

A workout whose only sets are legacy ones (saved without a block, so shown under "Also saved in this workout") showed
"3 sets" but "Total lifted: 0 lb" in the summary. History, after reload, already showed 1,540 lb for the same workout.
Cause: in `finishWorkout`, Sets counted those sets but Total lifted was added up from block rows only.

## Change (`app/log/page.tsx`)

- Total lifted is added in the same pass that counts sets, after the existing de-duplication by set id, so each set
  adds at most once wherever it is shown.
- The existing eligibility rule is unchanged and applied to both: only exercises measured as weight × reps (external
  load). Assisted, bodyweight, added-weight and timed sets stay out. For legacy sets, the rule uses that exercise's own
  tracking when known, otherwise its sets, the same inference blocks use.
- Weights are in the display unit for both block rows and legacy sets, so units are unchanged.

Not changed: legacy sets are still grouped by name for the Exercises count and records, as before.

## Results (seed `uxlegacy`: open workout with legacy cable-row sets 80 × 5, 60 × 10, 60 × 9)

| Case | `9465b5e` | this branch |
|---|---|---|
| Ordinary Finish | 3 sets, **0 lb** | 3 sets, **1,540 lb** |
| Log one newer set (save held 5 s), Finish, undo it during "Saving…" | 3 sets, **0 lb** (finishes: legacy sets keep it non-empty) | 3 sets, **1,540 lb** |
| History after reload (both) | 80 × 5, 60 × 10, 60 × 9 listed; 1,540 lb | same; the undone 90 × 5 is not listed |

Gate: 2 new checks in `tests/e2e/r01-finish.cjs`, both failing on `9465b5e`. Existing summary checks (1,050, 1,410,
1,590, 600 lb) unchanged.

## Hosted check

`tests/smoke/hosted.cjs` now also opens `/library` in the signed-in pass (all five tabs plus Settings), matching the
page heading and its "+ New" button rather than the word "Library", which also appears in the navigation.
