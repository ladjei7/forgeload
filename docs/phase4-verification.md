# Phase 4 verification: one newest-first history; each lift measured its own way; long histories

Date: 2026-12-10. Production was not touched. No database change. Branch `phase4-history-analytics` pushed to
`dev`; the preview's compiled Supabase host was checked to be forgeload-dev only. Test account
leslieadjei+fl01qa@yahoo.com (disposable) was given a long history on forgeload-dev by SQL (plan "QA P4 long
history": 501 finished workouts tagged notes='QA P4 seed', 1,001 Barbell Bench Press logs, the newest 205 x 10,10,10;
Assisted Pull-Up 40 -> 60 -> 60 lb assistance at 8 reps; Plank 30 -> 35 -> 40 s).

## The audit's 40 progression cases (`npm test`, tests/auditCases.test.ts)

Run through BOTH production adapters (Home `summarize`, and Train's `liveHistory` + engine, with history delivered
oldest-first and newest-first): 40/40 match the audit's expected values, Home and Train identical. Exactly one
result changed from the audit run: case 31, 20 kg with a custom 0.1 kg step, `add_weight:20` -> `add_weight:20.1`.
Disjoint (11) and overlapping (12) ranges, the missed-set alternative (7), deloads (9, 10), explicit warm-ups and
drops (14, 15, 34) and the capped assistance change (25: "no assistance (5 lb less)", not "10 lb less") are among them.
Steps finer than 0.1 (e.g. 0.05 kg) are refused when entered, with the reason.

## Before: main 01e5bc1 (local stand-in database seeded the same way, `tests/e2e/phase4-history.cjs`)

| Screen | Result |
|---|---|
| Home | Bench: Last 124x10, Target 129 (one read, limit 500, no order) |
| Train | Bench: Last 149x10, Target 154 (one read, limit 1000, no order). Home and Train disagree; both miss 205 |
| Progress | read workouts 1-500 only; newest workout missing; Assisted Pull-up "40 -> 60 lb" listed as a record; Plank "30 reps -> 35 reps" |
| History | 20 workouts, no way to older ones |
| Export, preferences unreadable | "Downloaded" (success), preferences silently empty |
| Train, history unreadable | "First time: pick a weight you could do about 12 times." |

## After, on forgeload-dev (real login, built-in browser)

| Screen | Result |
|---|---|
| Home | Bench: Last 205x10, Target 210x8,8,8; Pull-up: Target 60 assist x 9,8; Plank target in seconds. Three reads, one per exercise, limit 40, newest first |
| Train | Bench 210 lb x 8,8,8 ("Every set hit 10: up 5 lb"), last time 205 x 10,10,10; Pull-up 60 lb assist x 9,8; Plank Hold 45s, 40s. Reads: 3 x limit 40 + 3 x limit 200 |
| Train, history reads failing | banner "Your past workouts didn't load..."; every target "Past workouts didn't load: no target this time"; no "first time" text |
| Progress | read in two pages (0-499, 500-); 15 workouts this month incl. the newest; Plank "First 30 s · Best 40 s", "+10 seconds", chart line "seconds"; Assisted Pull-Up best stays 40 lb assist x 8, the 60 lb workouts are not records, no gain shown, chart "assistance (lb, lower is better)"; headline counts 3 of 4 lifts stronger (the pull-up is not) |
| History | 20 per page; "Show older workouts" 25 times reached the oldest (Nov 4, 2025): "That's every workout (505)." Sets read "60 lb assist x 8", "40 s"; Plank compared by total seconds |
| Export | normal: complete=true, 505 workouts in created_at/id order, exercise tracking for 4 exercises. Preferences read failing: file says complete=false, missing ["training_preferences"]; screen "Downloaded, but INCOMPLETE ... training preferences" |

## Verified locally only

- History: a failed older page says "Couldn't load older workouts. Try again" (never "no workouts").
- CSV gains `reps_measure` and `weight_meaning` after the existing columns (first ten unchanged).
- Finish summary: records judged the exercise's own way; "Total lifted" counts external loads only.
- Phase 1-3 browser checks re-run on this build: all pass.

## Not verified

- A kg account entering a 0.1 kg step in the app (the engine result is covered by case 31 and unit tests).
- The best-so-far used for "New record" at Finish looks at the newest 200 workouts of that exercise; an older best
  than that would not be seen there (Progress looks at everything).
- Real PostgREST ordering by `workout_sessions(completed_at)` was checked on forgeload-dev; production runs the same
  Supabase version family but was not queried.

## Test data left on forgeload-dev

Account leslieadjei+fl01qa@yahoo.com: plan "QA P4 long history" (current) with 501 workouts tagged
`notes = 'QA P4 seed'`. Remove with: delete from workout_sessions where notes = 'QA P4 seed' (logs and sets cascade).
