# Phase 5 verification: beginner guidance and mobile recovery (FL-14, FL-15, FL-16, FL-17)

Date: 2026-12-10. Production was not touched. No database change. Branch `phase5-guidance-recovery` pushed to
`dev` (preview checked to use forgeload-dev only).

## Before: main 40aa6ba (local stand-in database, `tests/e2e/phase5-guidance.cjs`)

| Check | Result |
|---|---|
| Plan page while the plan list loads (2.5 s) | "No plan yet" |
| Plan page when the plan list read fails | "No plan yet" |
| Train when the plan list read fails | "You do not have a plan yet. Pick a template..." |
| One-set prescription | "1 sets × 8-12 reps" |
| How to do it: Leg Press | no written steps (all 42 starter-plan exercises have none in the library) |
| Start a workout, finish nothing | both picked check-ins already recorded as asked |
| Pause rest, old end time passes, reload | timer gone |
| "+ Add set" | 20 px tall |

## After

| Check | Local | forgeload-dev |
|---|---|---|
| Plan list loading | "Loading your plans..." | |
| Plan list read fails (Plan / Train) | "Couldn't load your plans... try again" / same, "Anything you already logged is safe." | |
| One-set prescription | "1 set × 8-12 reps", "1 set · 8-12 reps" | |
| How to do it | Leg Press: Set up / Each rep / Watch for | Barbell Bench Press and Assisted Pull-Up (assisted-specific setup) shown |
| Start, finish nothing | nothing recorded as asked | nothing recorded as asked |
| Exercise not picked | no question by itself; rated by hand Manageable, changed to Easy, kept after reload | |
| Picked, finished | question shown; only then recorded as asked (that exercise, that block); answered Very hard | |
| Picked, skipped | "Not now" stored as a skip with no answer; then rated by hand Not sure; kept after reload | |
| Third exercise | at most two questions per workout (the third never asks) | |
| Focus mode | finish the exercise in Focus mode, question shown, answered, kept after reload | |
| Paused timer, old end time 10 min ago, reload | "PAUSED 1:20"; Resume counts down | "PAUSED 1:58"; Resume: "1:56" counting (test workout then discarded) |
| "+ Add set" / "Remove last set" | 44 px tall | |
| 320x640 light and dark, 740x360 landscape | no sideways scrolling | |

Unit tests: every exercise reachable from the templates, comfort swaps and injury swaps (42) has cues; library
spellings resolve; paused/running/malformed timer restore; identical history with different effort answers and RIR
gives the same target; first-time external-load targets include the start-light path. 388 tests pass.

## Not verified (needs real devices or a person)

- A novice completing a first machine session from the instructions (usability; the cues are a DRAFT for review).
- VoiceOver / TalkBack, iOS keyboard and safe areas, Android back button, screen lock and reopening with pending
  writes, installed-PWA mode, notification permission denied / granted / revoked, timer and push in the background,
  push latency. Browser emulation only here (Chromium, iPhone 13 profile).
- Exercise demonstration videos: still a YouTube search per exercise, not a specific reviewed video.
