# Phase 3 verification: plan writes land in the plan on screen; whole plan or nothing (FL-02, FL-06)

Date: 2026-12-10. Production was not touched. Migration 024 was applied to forgeload-dev (lwngtnwpycohbqimwqoh)
only, after review and approval. Branch `phase3-atomic-plans` (aaf5f12) pushed to `dev`; the preview's compiled
Supabase host was checked to be forgeload-dev only. Test account: leslieadjei+fl01qa@yahoo.com (disposable).
Slow and failed requests were simulated inside the page (delay, fail before sending, or let the save happen and
then drop the answer).

## Before: main 15c2650 (local stand-in database, `tests/e2e/phase3-*.cjs`, APP=main build)

| Case | Result |
|---|---|
| Create a second plan, add a workout while the plan list reloads | workout saved under the FIRST plan; the second plan had none |
| Switch to plan 1 (slow) then back to plan 2 | plan 2's name over plan 1's workouts; a new exercise went into plan 1 |
| Train picker: Full Body (slow) then Plan uA | "Full Body A" shown under "Plan uA" |
| Template, exercises step fails, retry | plan with 6 empty workouts + a second complete plan |
| Template, exercises saved but answer lost | browser resent the write: every workout got each exercise 3 times (18) |
| Add exercise 0 sets / 21 sets / min 12 > max 8 / 0-5 / 8-601 | all five saved |
| Two tabs make different plans current at once | no plan current |
| Home swap suggestion: Undo fails | Undo disappears, no message, plan keeps the swap |

## After, on forgeload-dev with 024 (real login, built-in browser)

| Case | Screen | forgeload-dev |
|---|---|---|
| Create "QA P3 second plan" with a 3 s save and 3 s list reload, tap Add workout during it | plan picker locked, "Creating...", Add does nothing | no workout written during the save |
| Add the workout once the screen settles | "QA P3 new day" under QA P3 second plan | day under QA P3 second plan |
| Switch to QA concurrency X (workouts answer 3 s late), straight back | QA P3 second plan with only its own workout | |
| Add "QA P3 Goblet Squat" to the workout on screen | listed under QA P3 new day | row under QA P3 second plan / QA P3 new day |
| Template PPL, request fails before saving | "Could not reach Forgeload. Check your connection and try again." | nothing |
| Retry | "PPL added" | 1 plan: 6 workouts, 30 exercises, all linked to the library |
| Template FBEOD, saved but the answer dropped | same connection message | 1 plan |
| Retry (same request) | "FBEOD added" | still 1 plan (database returned the one it made) |
| Add FBEOD again deliberately | "FBEOD added" | a second FBEOD (new request), as intended |
| Add exercise 0x8-12, 21x8-12, 3x12-8, 3x8-601 | each refused with a reason | 0 rows |
| Direct write of 0 sets, skipping the app | | refused by the database (23514 plan_exercises_prescription_check) |
| Two tabs tap "Make this my current plan" (X vs P3) with both requests in flight together (4-387 ms / 6-476 ms) | | exactly 1 current plan |
| Same request id twice (SQL, as the account) | | 1 plan; second call returned created=false |

Before/after counts on forgeload-dev: workout sessions 7, logs 10, sets 21 unchanged (history untouched). 5 existing
plans untouched (client_request_id NULL). Security advisors unchanged (the 2 existing definer-function notices and
leaked-password protection). The prescription check is NOT VALID; 0 existing rows fall outside it.

## Verified locally only (stand-in database; with and without 024)

- Home swap suggestion: a failed Undo says "Could not undo. Your plan still uses Hack Squat. Try again." and keeps
  Undo; the second Undo restores Leg Press.
- Onboarding: save succeeds but every answer is lost, then reload and Create again: 1 plan, current. Leave the page
  mid-request, come back, Create again: 1 plan.
- Train picker: late answers for a plan you left are dropped.
- Without 024 (fallback): a failed step deletes the partial plan; resent writes don't add rows (ids derived from the
  request). Two tabs switching at once can still leave no current plan there (the device's own choice still decides).
- Migration 024 on real Postgres (PGlite) with production table shapes and policies: 30/30 (atomicity, retries,
  per-account request ids, refusals, anon has no execute, cannot link another account's exercise or switch another
  account's plan, history kept when a plan is deleted, rollback and re-apply).

## Not verified

- A concurrent duplicate of the same request id racing inside the database (the unique index + retry path). The SQL
  test ran the two calls one after the other; the browser test only overlapped two different requests.
- Real phones on slow networks.

## Test data left on forgeload-dev (account leslieadjei+fl01qa@yahoo.com)

Plans: QA concurrency X, QA concurrency Y, QA same request, QA P3 second plan, Push Pull Legs (PPL), two
Full Body Every Other Day (FBEOD). Current plan: QA P3 second plan.
