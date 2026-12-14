# Issues #6 and #7

Branch `fix-6-7-exercise-identity` from `main` at `cdf770c`. Both reproduced there first, using seed `uxlegacy`: a
resumed workout with older cable-row sets 80 × 5, 60 × 10 and 60 × 9 saved without a block.

## #6: older and newer sets for the same lift counted as two exercises

Cause: in the workout summary, sets under "Also saved in this workout" were grouped by exercise name, while sets in
blocks were grouped by exercise id.

Change (`app/log/page.tsx`, `finishWorkout`): older sets are grouped by their exercise id, so they join the block for
the same lift: one exercise and one best set to compare for records. A legacy set with no exercise id joins the block
whose exercise has the same name, if exactly one does. A lift seen only under "Also saved" is measured by its own
tracking and sets. Set count and Total lifted were already per set (PR #5) and are unchanged.

| Older 80 × 5, 60 × 10, 60 × 9 + newer 90 × 5 | `cdf770c` | this branch |
|---|---|---|
| Summary | **2 exercises**, 4 sets, 1,990 lb | **1 exercise**, 4 sets, 1,990 lb |
| History after reload | all four sets | same |

## #7: empty History entry and ↓ after undoing the only set in a block

Cause: logging the first set in a block creates its exercise entry. Undo deletes the set but not the entry, and
History drew every entry. An empty one worked out to 0 lb, compared with last time's 360 lb, giving ↓.

Change (`app/history/page.tsx`): entries with no sets are not shown and never get a trend. A workout with no sets at all
shows a single "No sets logged". The comparison with last time also skips empty entries, so an empty entry can't hide a
real earlier result. This also hides empty entries already stored in production. The entry itself is still stored (and
still appears in the data export, with no sets). Deleting it at the source would need a new kind of queued change, which
the offline queue shared by open tabs doesn't have today.

| Log 90 × 5 in a block, undo it, Finish | `cdf770c` | this branch |
|---|---|---|
| Summary | 1 exercise, 3 sets, 1,540 lb | same |
| History card after reload | the 3 older sets **plus "1 set · 4–6 reps, No sets logged" with ↓** | the 3 older sets only; no empty entry, no ↓ |

## Tests

`tests/e2e/r01-finish.cjs` scenarios `mixed` and `emptyblock`, as 2 gate checks. Both fail on `cdf770c` and pass here.
All earlier R-01 and volume checks still pass (19/19 locally).
