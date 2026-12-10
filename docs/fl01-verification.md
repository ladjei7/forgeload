# FL-01 verification (Phase 1)

Date: 2026-12-10. Database: forgeload-dev (lwngtnwpycohbqimwqoh). Production was not touched.
Test account: disposable, created for this check (leslieadjei+fl01qa@yahoo.com). Test plan: one custom cable row in
one day twice, block 1 = 1 x 4-6, block 2 = 2 x 8-12, RIR on, automatic effort questions off (as in the audit).
Scenario (audit): log 80x5 RIR 1 in block 1, 60x10 RIR 2 and 60x9 RIR 2 in block 2.
Each deployment was checked to point only at forgeload-dev before any write (compiled Supabase host).
Exports were read inside the page (no files downloaded).

## Before: audited revision 86951a3 (immutable deployment forgeload-6islqwuy1)

| Step | Screen | forgeload-dev |
|---|---|---|
| Log 3 sets | 80x5; 60x10, 60x9; 3 of 3 | 1 log, 1x4-6: #1 60x10, #1 80x5, #2 60x9 |
| Reload | both blocks 60x10, 60x9; 4 of 4 | unchanged |
| Correct block 1 set 1 (it showed 60x10) back to 80x5 | 4 of 4 | 60x10 deleted; 1x4-6: #1 80x5, #1 80x5, #2 60x9 |
| Finish | 2 exercises, 4 sets, 2,080 lb | same |
| JSON / CSV | | one log 1x4-6: 80x5, 60x9, 80x5. The logged 60x10 is absent |

## After: branch fl01-occurrence-identity, before migration 023 (bcd73e0)

| Step | Screen | forgeload-dev |
|---|---|---|
| Log 3 sets | 80x5; 60x10, 60x9; 3 of 3; "All sets saved" | 2 logs: 1x4-6 #1 80x5 rir1; 2x8-12 #1 60x10 rir2, #2 60x9 rir2 |
| Reload | block 1: 80x5; block 2: 60x10, 60x9; 3 of 3 | unchanged |
| Correct block 1 set 1 (it showed 80x5) | 3 of 3 | only block 1 touched; block 2 intact |
| Effort: block 1 Very hard, block 2 Easy then Manageable | each block shows its own | 1x4-6 very_hard; 2x8-12 manageable |
| Reopen in a new tab | same; no "Also saved" section | unchanged |
| Finish | 1 exercise, 3 sets, 1,540 lb | same |
| JSON / CSV | | 3 rows, each with its own log id, prescription, effort, RIR |
| History | 3 sets; each block with its prescription | |
| Home next targets | block 1: last 80x5, target 80x6; block 2: last 60x10, target 60x10,10 | |

## After: same branch with migration 023 applied to forgeload-dev

Existing 7 logs untouched (plan_exercise_id and sort_order NULL). New workout:

| Step | Screen | forgeload-dev |
|---|---|---|
| Train targets | 80 lb x 6; 60 lb x 10, 10 (same as Home) | |
| Log 3 sets, reload | block 1: 80x5; block 2: 60x10, 60x9; 3 of 3 | 1x4-6 plan block f664b744, order 0: #1 80x5 rir1; 2x8-12 plan block 89db209c, order 1: #1 60x10 rir2, #2 60x9 rir2 |
| Finish | 1 exercise, 3 sets, 1,540 lb | same |
| JSON / CSV | | 3 rows; order_in_workout 1 / 2; plan_exercise_id and sort_order in JSON |

## Not verified live

Sign out and back in on the hosted preview (verified locally only; needs the password again), a real phone,
two devices at once, the production legacy count (needs owner approval), and an ambiguous pre-update open workout
on the hosted database (verified locally; the audit's own open workout sits in a different account).
