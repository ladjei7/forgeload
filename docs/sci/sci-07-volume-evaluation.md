# SCI-07: does filling the picked time give people too much volume?

**Decided on 2026-12-27 by the product owner: keep the volume defaults.** This evaluation is accepted. The optional extra sets pilot below is a separate future product experiment, not part of this PR, and there is no universal volume cap.

**Why:** The numbers below show the concern is real for sessions over 60 minutes, and small everywhere else. They don't show that a lower dose works better for Forgeload's users, and nobody has measured completion or recovery. A change needs the pilot at the end.

## What the app does

After choosing exercises, the app adds sets, main lifts first, until the estimate reaches the bottom of the time range the person picked. Newer lifters stop at 4 sets an exercise and 20 a workout. Everyone else stops at 5 sets an exercise, with no cap per workout. "Base dose" here is the same plan without that top-up: the template's own sets, plus any focus sets.

## What was compared

`node scripts/sci-volume.ts` builds each plan twice with the shipped builder and counts sets. Muscle columns are sets a week, with half credit for helpers (the audit's second ledger). "Shoulders" is one column for three different heads, so its totals look higher than the work any one of them gets.

### Named profiles

| Profile | Version | Sets per workout | Sets a week | Estimated minutes | chest | back | shoulders | biceps | triceps | quads | hamstrings | calves |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P07 High-volume specialist, 6 visits | Now | 24/24/22/25/25/23 | 143 | 65/65/60/65/65/60 | 20 | 34 | 47.5 | 24.5 | 24 | 23 | 14 | 8 |
| P07 High-volume specialist, 6 visits | Base dose | 17/17/16/17/17/16 | 100 | 45/45/45/45/45/45 | 12 | 22 | 34.5 | 17 | 16 | 15 | 9 | 8 |
| P10 New and eager, 4 visits | Now | 20/20/20/20 | 80 | 55/55/55/55 | 8 | 14 | 14 | 13 | 13 | 20 | 12 | 8 |
| P10 New and eager, 4 visits | Base dose | 16/15/16/15 | 62 | 45/40/45/40 | 6 | 12 | 12 | 10 | 10 | 15 | 9 | 6 |
| P10 New and eager, 6 visits | Now | 20/20/20/20 | 120 | 55/55/55/55 | 12 | 21 | 21 | 19.5 | 19.5 | 30 | 18 | 12 |
| P10 New and eager, 6 visits | Base dose | 16/15/16/15 | 93 | 45/40/45/40 | 9 | 18 | 18 | 15 | 15 | 22.5 | 13.5 | 9 |
| P06 Strength five days, 5 visits | Now | 18/18/18/19/18 | 91 | 60/60/60/60/60 | 12 | 19.5 | 22.5 | 15 | 15.5 | 18 | 11 | 7 |
| P06 Strength five days, 5 visits | Base dose | 15/15/16/16/15 | 77 | 50/50/50/50/50 | 9 | 16.5 | 19.5 | 12.5 | 12.5 | 15 | 9 | 7 |
| P30 Beginner six-day alternative, 6 visits | Now | 20/20/20/20/20/20 | 120 | 55/55/55/50/55/55 | 20 | 28 | 34 | 20 | 20 | 20 | 12 | 8 |
| P30 Beginner six-day alternative, 6 visits | Base dose | 15/15/16/15/15/16 | 92 | 40/40/45/40/40/45 | 15 | 21 | 25.5 | 15 | 15 | 15 | 9 | 8 |
| P16 Balanced intermediate, 4 visits | Now | 16/16/16/16 | 64 | 45/45/45/45 | 6 | 12 | 12 | 10 | 10 | 16 | 10 | 6 |
| P16 Balanced intermediate, 4 visits | Base dose | 16/15/16/15 | 62 | 45/40/45/40 | 6 | 12 | 12 | 10 | 10 | 15 | 9 | 6 |
| P05 Leg priority, 4 visits | Now | 16/18/16/18 | 68 | 45/50/45/50 | 6 | 12 | 12 | 10 | 10 | 18 | 12 | 6 |
| P05 Leg priority, 4 visits | Base dose | 16/17/16/17 | 66 | 45/45/45/45 | 6 | 12 | 12 | 10 | 10 | 17 | 11 | 6 |

### Every balanced, no-area plan, by session length

| Session | Sets a workout, median (now / base) | Most sets in one workout (now / base) | Workouts with more than 11 fractional sets for one muscle (now / base) | Estimated minutes, median (now / base) |
|---|---|---|---|---|
| 20-30 | 9 / 9 | 9 / 9 | 0 / 0 of 828 | 25 / 25 |
| 30-45 | 12 / 12 | 12 / 12 | 0 / 0 of 828 | 35 / 35 |
| 45-60 | 16 / 15 | 17 / 16 | 48 / 0 of 828 | 45 / 45 |
| over 60 | 20 / 15 | 24 / 16 | 192 / 0 of 828 | 60 / 45 |

With a focus, over 60 minutes: 2160 / 288 of 8280 workouts pass 11 fractional sets for one muscle.

P07 most fractional sets for one muscle in one workout: 17.5 now, 11 at base dose. Base dose leaves room for about 58 s more rest after each set within 60 minutes.

## What the research supports

- More weekly sets go with more growth, with diminishing returns ([Pelland et al., preprint](https://sportrxiv.org/index.php/server/preprint/view/460)). The ACSM's 2026 summary points to about 10 weekly sets per muscle group for growth ([ACSM](https://acsm.org/resistance-training-guidelines-update-2026/)). That is a population reference, not a pass mark.
- Within one workout, extra sets stop showing a detectable advantage at about 11 fractional sets per muscle for growth and about 2 direct sets for strength ([Remmert et al., preprint](https://sportrxiv.org/index.php/server/preprint/view/537)). The authors' point is about detectability. It is not a limit and not evidence of harm, and few studies went much higher.
- None of this was measured on Forgeload's plans or users.

## Reading the numbers

| Question | Finding | Weight for a change |
|---|---|---|
| Is 20 to 60 minutes affected? | Hardly. Medians are the same or one set apart; P16 differs by 2 sets a week. At 45 to 60 minutes, 48 of 828 workouts pass 11 fractional sets for one muscle, against 0 at base dose. | Low |
| Is over 60 minutes affected? | Yes. The median workout goes from 15 sets to 20, the largest from 16 to 24. 192 of 828 workouts pass 11 fractional sets for one muscle, against 0 at base dose. | Moderate |
| Does a focus add to it? | Yes. Over 60 minutes with a focus: 2,160 of 8,280 workouts pass 11, against 288. P07 reaches 17.5 in one workout. | Moderate |
| Would base dose cost anything? | Possibly. It takes P07 from 143 sets a week to 100, and P06's chest from 12 to 9, below the ACSM reference. More volume does help on average, and this person asked for long sessions. | Against a silent cut |
| Is the beginner case a volume problem? | Mostly cadence. P10 was 120 sets a week only because the text pointed at six visits. Agreeing on four (SCI-08) makes it 80 with the same workouts. | Fixed under SCI-08 |

## Options considered

1. **Keep it. Chosen.** Honest and unchanged, but long sessions stay set-heavy.
2. **Base dose for over 60 minutes, with the extra sets shown as optional.** Best fit to the audit. Base dose leaves about 58 seconds more rest after each set in P07's hour, which suits strength work too. It changes the default for everyone who picks over 60 minutes, so it needs evidence or a deliberate choice.
3. **Stop adding sets to a muscle at 11 fractional sets in one workout.** Smaller change, only where returns are hardest to detect. But it turns a research detectability point into a cap, which the audit warns against.

Option 2 is the one to pilot.

## Future experiment: the pilot, before any change to the default

- **Who:** people who pick over 60 minutes, with consent. No injury notes in the data.
- **Compare:** today's fill against base dose with an optional last set, for four weeks.
- **Measure:** planned against completed sets, last exercise skipped, actual minutes, next-workout performance on the same lift, and whether they'd do it again.
- **Change the default if:** base dose completes clearly more of its planned work, with no worse progress on repeated lifts. Set the thresholds before looking at the data.
- **Don't add:** a universal set cap, a forced deload calendar or a learned model on the strength of this audit alone.
