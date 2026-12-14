# Issue #8: Total lifted when the exercise-type lookup fails

Branch `fix-8-type-lookup` from `main` at `0ba40f7`. Reproduced there first.

## Problem

When a workout loads, the app reads each exercise's type (weight × reps, assisted, bodyweight, timed) for the plan's
exercises and for exercises on the workout's saved logs that are no longer in the plan. If a read failed, nothing
noticed: the summary guessed from the weights, so a 40 lb assistance × 8 assisted pull-up counted as **320 lb lifted**.

## Change (`app/log/page.tsx`)

- When the workout loads, the app records which exercises' types couldn't be read (the read failed or the row didn't
  come back).
- At Finish, after the workout is marked finished and every set is saved, it retries those reads once, for up to 4 s.
- If a weighted set's exercise type is still unknown, the summary shows **"Total lifted unavailable"** with a short
  reason, instead of a guessed total. Sets with no weight can't change the total, so they don't trigger it.
- No record is judged for a lift whose type is unknown, since it could be wrong (for example, more assistance read as
  more weight).
- The workout still finishes and every set is kept. History reads types on its own and is unchanged.

## Results (seeds `uxremoved` / `uxremovedmix`; every `exercises` read fails with HTTP 500)

| Case | `0ba40f7` | this branch | History after reload |
|---|---|---|---|
| Lookup fails: assisted pull-up 40 lb assist × 8 | 1 set, **320 lb** | 1 set, **Total lifted unavailable** | 40 lb assist × 8 (both) |
| Lookup fails: + weighted cable row 60 × 10 | 2 sets, **920 lb** | 2 sets, **Total lifted unavailable** | both sets (both) |
| Fails at load, works when Finish retries | 320 lb / 920 lb | **0 lb / 600 lb** | same |
| Lookup works (existing checks) | 0 lb / 600 lb | 0 lb / 600 lb | same |

Gate: 3 new checks in `tests/e2e/r01-finish.cjs` (scenario `typefail`), all failing on `0ba40f7`. All earlier R-01 and
volume checks still pass. `pgmock` gains `/__unfail` to end injected failures partway through a test.

## Follow-up: false record when the type recovers at Finish (14 Dec)

Independent testing found that when the lookup fails at load and recovers at Finish, the record check compared
today's set with a best judged without the type. Earlier assisted pull-ups 20 lb and 60 lb assistance × 8, read as
weight × reps, made 60 the "best". Judged correctly at Finish, today's 40 lb assistance (less is better) "beat" it.

Change: the earlier sets the best was built from are kept. When a lift's type was unknown at load and is recovered at
Finish, its best is judged again from those sets, the exercise's own way. If those sets couldn't be read, no record is
judged, since the best can't be verified. Lifts whose type stays unknown were already skipped.

| Earlier 20 and 60 lb assist × 8 (seed `uxpullup`) | `ec0134e` | this branch |
|---|---|---|
| Lookup recovers at Finish, today 40 lb assist × 8 | **record, "best was 60 lb assist × 8"** | no record |
| Lookup recovers at Finish, today 10 lb assist × 8 | record, "best was **60**" | record, "best was **20** lb assist × 8" |
| Lookup works, today 40 / 10 | no record / record vs 20 | same |

All cases: 0 lb lifted, the set stored, and in History after reload. Gate: 3 new checks (scenario `typepr`); the first
two fail on `ec0134e`. The no-earlier-sets branch (best can't be verified) is covered by the code path, not by its own
browser fixture.
