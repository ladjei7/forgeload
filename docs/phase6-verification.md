# Phase 6 verification: release gate

Branch `phase6-release-gate`. No app behaviour changed and no migration. Production was not touched: no deploys,
no production reads beyond loading the public JS bundle of a preview, and no sign-ins on any preview.

## What was added

| Piece | File |
|---|---|
| CI with four job classes (push, pull request, Vercel deployment) | `.github/workflows/ci.yml` |
| Release identity: commit, branch, environment, deployment, Supabase project, build time | `app/api/version/route.ts` (prerendered at build) |
| UI integration gate: every browser scenario with pass/fail checks | `tests/e2e/gate.cjs` |
| Database contract: schema rebuilt from the repo, migration folder rules, app column/function contract | `tests/db/replay.mjs`, `tests/contract/schema.json` |
| Hosted smoke test on the deployed release candidate | `tests/smoke/hosted.cjs` |
| Gate classes, required settings, go/no-go, Free/Pro, cohort tracking | `docs/release/README.md` |
| Per-release physical device checklist | `docs/release/device-checklist.md` |
| Cohort metrics (read-only) | `supabase/diagnostics/cohort_metrics.sql` |

`supabase/migrations/010_rollback.sql` moved to `supabase/rollbacks/`. In `migrations/` a migration runner would
apply it forward, and it drops columns. The replay now fails if a rollback script is put in `migrations/`, or if a
migration from 023 onward has no rollback.

## Results by class

GitHub Actions run 48685562134 on a9e07b1: jobs 1, 2 and 3 green.


| Class | Result | Where |
|---|---|---|
| 1. Pure logic | lint, typecheck, 388/388 unit tests, production build: pass | GitHub Actions, and locally |
| 2. Database | 24/24 replay checks + 30/30 migration 024 checks: pass | GitHub Actions (Postgres 17 via PGlite) |
| 3. UI integration | 41/41: pass | GitHub Actions (Chromium, stand-in database), and locally |
| 4. Hosted preview | FAIL, correctly: the branch preview uses the production database (below) | GitHub Actions on the Vercel deployment |
| 5. Physical device | not run; manual | `docs/release/device-checklist.md` |

## The gate catches the audit's bugs

The same UI gate run against the Phase 2 merge (15c2650, before the plan, history and guidance fixes) fails 19 checks:

- every plan-write check: FL-02 (writes landing in the wrong plan, late answers), FL-06 (half-saved templates, duplicate plans), invalid prescriptions accepted, the failed Undo, two current plans
- every history check: FL-03 (Home 124 → 129 versus Train 154; unbounded reads), FL-04 (assistance as a record), FL-12 (plank in reps), FL-07 (stops at 500 workouts), FL-13 (no older pages), FL-09 (incomplete export not marked)
- "Unreadable history is never first time"

The guidance checks (FL-14 to FL-17) did not run there, because that build has no Phase 5 screens. FL-01 and owner
fencing pass on that build, which is expected: those fixes were already in it.

## Three test-script fixes found on the CI runner (not app bugs)

1. Focus-mode check-in: the test assumed the first exercise was picked for an effort question. Picks are random per
   workout, so the test now reads which exercise was picked and finishes that one.
2. FL-02b: the exercise results list was still open and covered "Add exercise" (different fonts on the runner). A
   person closes the list first, and so does the test now.
3. The workflow YAML had an expression inside a one-line mapping, which GitHub refused to parse.

## Finding: previews were not isolated (fixed 2026-12-10)

Before the fix, the hosted smoke test on this branch's Vercel preview:

```
PASS  Build identity readable at /api/version
PASS  Deployed commit is the release candidate
FAIL  Uses the expected database (forgeload-dev)  {"uses":"ltvhszozgzgymsbexgps","expected":"lwngtnwpycohbqimwqoh"}
FAIL  Bundle is wired to one database only, the expected one  ["production"]
SKIP  Database schema check  not run: wrong database
SKIP  Signed-in screens  not run: wrong database
```

Feature-branch previews were built against production: the "All Environments" Supabase variables carried the
production values to every preview branch without its own override. The owner removed Preview from those variables
and added Preview (all branches) variables for forgeload-dev. After a redeploy of the same commit (5a67b12):

```
PASS  Build identity readable at /api/version
PASS  Deployed commit is the release candidate
PASS  Uses the expected database (forgeload-dev)
PASS  Bundle is wired to one database only, the expected one
PASS  Database has every column and function this build uses (12 tables, 2 functions)
PASS  Signs in / Opens / /log /plan /progress /history /settings / Signs out
PASS  No page errors
```

The smoke test stops at the first wrong-database check and never probes or signs in to a database it wasn't asked
to check.

## Repository settings (done by the owner, 2026-12-10)

- Secrets `SMOKE_EMAIL`, `SMOKE_PASSWORD` (test account B on forgeload-dev).
- Variable `PROBE_PRODUCTION=true`: anonymous schema probe after production deploys, no rows read.
- Ruleset "main gate" on `main`: pull requests only, the three CI checks required, no bypass.

## Still open

- Physical device pass on iOS and Android (`docs/release/device-checklist.md`).
- Push delivery after sign-out, confirmed on a phone.
