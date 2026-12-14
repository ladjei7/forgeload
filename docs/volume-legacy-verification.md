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

## Follow-up: exercises no longer in the plan (13 Dec)

Independent testing confirmed 1,540 lb and found that a resumed workout with a saved **assisted pull-up, 40 lb
assistance × 8**, whose exercise is no longer in the current plan, finished with **320 lb** lifted (History correctly
showed "40 lb assist × 8"). Cause: tracking types were loaded only for exercises in the current plan, so that set was
judged by its weight alone, and assistance read as load.

Change: when a workout is loaded, tracking types are also read for every exercise id on its saved logs that is not in
the plan, and sets under "Also saved in this workout" use them. If that read fails, the sets' own values decide, as
before.

| Resumed workout, exercise removed from the plan | `d64be39` | this branch |
|---|---|---|
| Assisted pull-up 40 lb assistance × 8 | 1 set, **320 lb** | 1 set, **0 lb** |
| Same, plus a removed weighted cable row 60 × 10 | 2 sets, **920 lb** | 2 sets, **600 lb** |
| History after reload | 40 lb assist × 8; 60 lb × 10 | same |

Gate: 2 new checks (seeds `uxremoved`, `uxremovedmix`), both failing on `d64be39`. The legacy 1,540 lb checks (ordinary
Finish; undo during "Saving…") still pass.

Tracked separately: #6 (a lift with both legacy and newer sets can count twice under Exercises) and #7 (an empty
exercise block remains in History after undoing the only set in a block).

## Hosted check

`tests/smoke/hosted.cjs` now also opens `/library` in the signed-in pass (all five tabs plus Settings), matching the
page heading and its "+ New" button rather than the word "Library", which also appears in the navigation.
