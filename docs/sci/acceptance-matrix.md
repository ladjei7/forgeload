# Training Science Audit: acceptance matrix, SCI-01 to SCI-12

"Before" is `main` at `c5f01c9`, the audited commit. "After" is this branch. The exact tested commit, its CI run and its hosted run are in the pull request description, because a file can't name the commit that contains it.

Every finding was reproduced on `c5f01c9` before any fix: the shipped code gave the audit's plan for **16,944 of 16,944** matrix rows and all 30 profiles.

**How to check a row.** *Unit* is `npm test`. *Matrix* is `node scripts/sci-matrix.ts`, pinned by `tests/fixtures/sci-expected.json`. *UI* is `node tests/e2e/gate.cjs sci`, which answers the questions in a browser, saves, and reads the screen and the saved rows. *Hosted* is `tests/smoke/starterPlan.cjs` on the Vercel preview with forgeload-dev.

| Finding | Before (reproduced) | After | Evidence | Status |
|---|---|---|---|---|
| **SCI-01** P1. Seconds became reps | 54 of 864 baselines and 1,026 of 16,944 cases had a rep exercise with a range in seconds. P25: Cable Crunch 2×30-60, and Train said to pick a weight for about 62 reps. | 0. P25: 2×10-15 in all three workouts; Train says 10-15 reps, about 17 times. 60 lb × 15, 15 leads to 70 lb × 10, 10. P20's plank stays 30-60 seconds, also next to a custom exercise called "Plank" and when the library lookup fails. | Matrix, unit (`movements`, `starterPlan`), UI, hosted | Met |
| **SCI-02** P1. Alternating ranges lose targets | P08 Leg Press: one start, then seven "review" answers. P19: the 8-12 day was given 100×7,6,6 taken from the 6-10 day. 84 of 864 baselines have such a pair. | Each day uses its own last result. P08: 150×8,8,8 and 190×4,4,4. P19: 100×6,6,6 and 70×10,9,9. "Why?" names the workout that was set aside. Home and Train agree. A real change of range on the same row still asks for a review. | Unit (`sameJob`, eight visits), UI | Met |
| **SCI-03** P1. Limitation message contradicts the plan | 54 of 864 ankle cases lost both calf raises and said nothing needed changing. "No knee pain, shoulder pain" flagged both. | P15 names Standing Calf Raise as left out of Lower A and Lower B. P22 shows Shoulders on and Knees off, says why, and can be edited before the plan is made. The note lists changed, left out and still-used exercises, and says it isn't a safety check. | Matrix, unit (`personalize`), UI | Met |
| **SCI-04** P1. Short beginner plans miss hamstrings | 36 of 36 short beginner baselines, 99 of 864 baselines and 1,797 of 16,944 cases had no leg curl or hinge in the whole cycle. | 0 in every group. P28 Full Body B: Leg Curl 3×10-15, Machine Chest Press, Lat Pulldown. Still three exercises a workout. P01 says hamstring work comes round about every 3 weeks at one visit a week. | Matrix, unit, UI | Met |
| **SCI-05** P1. Area swaps erase a strength movement | P09 Lower A opened with Leg Extension 4×4-6 in place of the deadlift, Lower B with Leg Curl 3×4-6. 36 cases gave an exercise outside the equipment answer. | P09 Lower A: Hack Squat 4×4-6, Leg Press 3×4-6, Leg Curl 3×10-15, Calf Raise 3×10-15, and the note says the plan has no hip hinge. P26 stays on machines and cables and only mentions the dumbbell option. 0 cases outside the equipment answer. | Matrix, unit (`comfort`, `starterPlan`), UI | Met |
| **SCI-06** P2. Focus promises vanish | 243 of 3,456 single-focus cases promised more sets and added none (legs 87, chest and back 84, arms 24, shoulders 48). | 0. The note is worked out from the finished plan against the same balanced plan. P04 and P27 say no sets were added and why. P04 offers a trade: Dumbbell Curl for Seated Cable Row, which can be undone. | Matrix, unit, UI | Met |
| **SCI-07** P2. Time drives volume | P07: 143 sets a week. P10: 20 sets a workout. | **Defaults unchanged, on purpose.** Measured against base dose with more rest: P07 143 against 100, P10 at four visits 80 against 62. The evidence supports a pilot of optional extra sets for sessions over 60 minutes, not a silent cut. | [`sci-07-volume-evaluation.md`](sci-07-volume-evaluation.md), `scripts/sci-volume.ts` | Accepted. Product decision: keep the defaults; the pilot is a separate future experiment |
| **SCI-08** P2. Availability against cadence | P10 advised four days in one line and six in the next (80 or 120 sets). P01, with one day a week, was offered three weekdays. | P10 picks four or six before saving, and sees the weekly sets of each. P01 is offered one day, told that Full Body B and C would never come up on a fixed day, and nothing is saved unasked. Going 3 to 4 to 2 days keeps the old plans and the log. | Unit (`schedule`), UI | Met |
| **SCI-09** P2. Strength follows list position | P24 Lateral Raise 4×4-6. 1,631 of 5,648 strength cases had 4-6 reps on an isolation or back extension. P14 Full Body B had no heavy pull. P06 started with 4×4-6 pull-ups without asking. | 0. P24 Lateral Raise is 4×12-20. P14 Full Body B pairs Romanian Deadlift with Lat Pulldown 3×4-6. Strength plans offer one priority lift, and assisted pull-ups wherever pull-ups appear. Every lift offered as the priority really goes first at 4-6 reps in every workout that has it (0 of 47,806 offers fail; see the follow-up below). Neither is on by default, so P06 still starts with pull-ups unless the person ticks the box. | Matrix, unit (`starterPlan`, `priority`), UI, hosted | Met |
| **SCI-10** P2. Labels leak across days | 510 of 864 baselines had a false "Instead of". P25 Full Body B said its own crunch replaced a plank. P09 labelled an unchanged Leg Curl. | 0. Labels belong to one place in one workout. A swap for a different movement now says so. | Matrix (all 16,944 cases), UI (13 profiles, every label) | Met |
| **SCI-11** P2. Swaps spread a gap | Three swaps from RDL to Leg Extension offered to change both rows with no warning. Ranges were carried across units. | The offer names both workouts and says the plan would have no hip hinge. The person can still accept. A change between reps and seconds asks for a new range. Undo restores the exercise, sets and range. Equipment swaps still suggest nothing. | Unit (`swapImpact`), UI (Plan, Train, Home) | Met |
| **SCI-12** P2. Broad tests cover a prototype | The all-pattern and weekly-set tests imported `design-preview/generate`. | Onboarding and the tests call one function, `buildStarterPlan`. It is run over all 16,944 audited cases and more than 5,000 new combinations. The old tests are labelled "prototype generator". | Unit (`starterPlan`), UI (screen equals builder for 13 profiles) | Met |

## SCI-09 follow-up from independent verification

The review of `f6bcdb7` found three ways the priority lift broke its promise ("It goes first and heavy in every workout that has it"). All three were reproduced on that commit, with the review's own totals, before the fix.

| Issue | On `f6bcdb7` | Now | Cause and fix |
|---|---|---|---|
| **1. Offered but not kept** | 153 of 47,959 offers: Dumbbell Romanian Deadlift 102, Romanian Deadlift 51. 3 days, beginner, 20-30 min, mixed: last in Full Body B at 2×8-12. | 0 of 47,806. Those 153 are no longer offered. The deadlift stays at 2×8-12, and the screen says why it isn't listed. | The offer and the heavy sets used two different rules. Both now call `canGoHeavy`. That slot is the short plan's only hamstring work for a newer lifter, so it was not made heavy to pass a test. |
| **2. Assisted pull-ups** | Choosing the machine lost a Pull Up priority in 122 of 410 cases. 4 days, intermediate, 30-45 min: Assisted Pull-Up was last in Upper B at 3×6-10. | 0 of 410. Assisted Pull-Up is first in Upper B at 3×4-6. The screen says it took over, and unticking gives Pull Up back. | The priority was looked up by its old name. Both names now count as one lift. |
| **3. Focus trades** | 296 of 8,352 broke the promise: 224 removed the lift from the whole plan and 72 were issue 1 again. 1 day, beginner, 30-45 min, machines, arms: Seated Cable Row was gone. | 0 of 8,280. The trade uses another slot. When the usual trade would replace the priority, the person picks: keep it, or trade it and drop the priority. | Trades didn't know about the priority. Its slots are now off limits. |

If a lift can't be the priority at all, for example after picking another plan, the priority is cleared and the screen says so.

**Regression coverage, `tests/priority.test.ts`:** every priority offered over the 5,648 strength cases, then every focus trade and assisted pull-up change on top, in both orders, and undone again. It repeats this for pairs of focus areas, areas to go easy on and every alternative plan. Each step also checks the time limit, the newer lifter caps, that only suitable lifts are heavy, and that hamstring work survives. Putting back any one of the three faults makes its named case and both sweeps fail. The three review cases also run in the browser, from the questions to the saved rows, and issues 2 and 3 on the hosted preview.

**Also found by that sweep and fixed:** ticking assisted pull-ups could be counted as a chest and back "trade". The screen never showed it.

No prescription in the audited matrix changed: the three fixes only affect plans where someone picks a priority lift.

## Before and after, same answers, same data

Chromium emulation at 390 px, both builds against the stand-in database.

- SCI-01: [P25 plan](evidence/P25.jpg), [P25 in Train](evidence/P25-train-crunch.jpg)
- SCI-02: [P19, the 8-12 day](evidence/sci-jobs19-B.jpg)
- SCI-03: [P15](evidence/P15.jpg)
- SCI-04: [P28](evidence/P28.jpg)
- SCI-05, SCI-10: [P09](evidence/P09.jpg)
- SCI-09 follow-up, after only: [not offered and why, assisted takes over, the trade choice, the priority kept](evidence/priority.jpg)
- SCI-11: [swap suggestion](evidence/swap-suggestion.jpg)

## What changed across the matrix

8,258 of 16,944 cases changed, and 330 of the 864 balanced baselines. Reasons overlap: SCI-09 4,636, SCI-05 3,320, SCI-04 1,914, SCI-01 1,026. P05, P07, P10, P16, P17, P20, P29 and P30 are identical to the audit.

| Goal (1,412 cases per cell) | 20-30 min | 30-45 min | 45-60 min | Over 60 min |
|---|---|---|---|---|
| Muscle | 704 | 315 | 369 | 369 |
| Fat loss | 704 | 315 | 369 | 369 |
| Strength | 1,186 | 1,186 | 1,186 | 1,186 |

Row-by-row profiles: [`matrix-changes.md`](matrix-changes.md).

## Remaining exceptions

- **Some focuses still add nothing:** legs 87, chest and back 68, arms 672, shoulders 156 of 864 each. Each one now says so and says why.
- **Some workouts are shorter than the time picked:** 430 cases, up from 347, because exercises that don't fit are left out instead of replaced badly. The plan says so.
- **Some plans lose their hinge when the lower back is flagged.** The plan says so. This is the intended trade.
- **Plans saved before this change keep their old ranges.** There is no migration. Train now points out a rep exercise whose range looks like leftover seconds.

## Existing checks that were edited

- **FL-03, history reads:** the check wanted every read to ask for exactly 40 rows. SCI-02 adds one read of 6 rows for a workout's own results when 40 results from other workouts crowd them out. The check now allows 40 or 6, newest first, and nothing else.
- **`comfort.test.ts`:** one test read the old plan-wide "swapped" map, which was the SCI-10 fault. It now checks each swap in its own workout and position.
- **`personalize.test.ts`:** one test expects the new wording for an exercise that was kept, and the check of the old focus note moved to `starterPlan.test.ts`, where the note is now written.
- **`generate.test.ts`:** names only ("prototype generator").

## Not proven

- Nothing was run on a physical phone. The UI checks are Chromium emulation at 390 px.
- Production's exercise library was not read. The names were checked on forgeload-dev only.
- No coach reviewed the movement roles, the rep bands or the replacement order.
- Half credit for helper muscles is an assumption, the same one the audit used.
- Better plans on paper are not better results. Nobody has trained on these yet.

SCI-13, the optional readiness check after a gap (P3), was outside this request and is not included.

No database migration, no change to production and no Edge Function deploy. `supabase/functions/push/shared/schedule.ts` is the synced copy of the shared schedule code; the deployed reminder function keeps its current version until someone deploys it.
