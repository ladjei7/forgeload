# Release gate

How a change gets to forgeload.vercel.app, what has to pass first, and the go/no-go for a wider beta.

## The gate (`.github/workflows/ci.yml`)

Every push and pull request runs three jobs; every successful Vercel deployment runs the fourth. Results are reported
in these classes and are never mixed: a pass in one class says nothing about another.

| Class | What runs | Where it proves things |
|---|---|---|
| 1. Pure logic | lint, typecheck, unit tests (incl. the audit's 40 progression cases through Home and Train), production build | functions and data rules, no network |
| 2. Database | schema rebuilt from the repo on Postgres 17 (baseline + migrations 011 onward, Supabase-only parts stubbed), migration folder rules, the app's column/function contract, migration 024 behaviour and rollback | that the repo's migrations produce what the code needs |
| 3. UI integration | `tests/e2e/gate.cjs`: every browser scenario (FL-01 round trip; owner fencing; plan writes; history, analytics, export; guidance and recovery) against the stand-in database, Chromium on a phone profile | app behaviour end to end, with failures injected on purpose |
| 4. Hosted preview | `tests/smoke/hosted.cjs` on the deployment itself: `/api/version` commit = the commit deployed; the bundle talks to exactly one database and it is the right one; that database has every column and function in `tests/contract/schema.json`; signed-in pass through every main screen (read-only) | the immutable release candidate, on real Supabase and Vercel |
| 5. Physical device | `device-checklist.md`, filled in by a person | phones, OS, screen readers, background behaviour |

Line coverage is not a gate. The FL-01 round trip (log, reload, edit, finish, history, export) is.

### Release candidate identity

`/api/version` is generated at build time (prerendered): commit, branch, Vercel environment, deployment, and the
Supabase project the client uses. The hosted smoke test refuses a deployment whose commit isn't the one it was
asked to check, or whose database isn't the one that environment must use (previews: forgeload-dev; production:
production).

### Settings the gate needs (repository > Settings > Secrets and variables > Actions)

| Name | Kind | Purpose |
|---|---|---|
| `SMOKE_EMAIL`, `SMOKE_PASSWORD` | secret | disposable forgeload-dev test account for the signed-in preview pass (skipped without them) |
| `VERCEL_BYPASS` | secret | only if previews are behind Vercel deployment protection |
| `PROBE_PRODUCTION` | variable | `true` to also check the production schema after production deployments (anonymous, reads no rows) |

`main` is protected by the ruleset "main gate" (set 2026-12-10): pull requests only, no force pushes or deletion, no
bypass, and the checks "1. Pure logic, typecheck, lint, build", "2. Database contract" and "3. UI integration
(stand-in database)" must pass. In an emergency the owner sets the ruleset to Disabled, then back to Active.
`SMOKE_EMAIL`/`SMOKE_PASSWORD` (test account B on forgeload-dev) and `PROBE_PRODUCTION=true` are set.

## Go / no-go for a wider beta

Hold the wider beta until every line is GO on the release candidate that would ship.

| Condition | Status (2026-12-10) | Evidence |
|---|---|---|
| FL-01 reconciles across log, reload, edit, finish, History, Progress, export | GO | UI gate `fl01` 22/22; docs/fl01-verification.md (forgeload-dev) |
| Plan writes reliable (FL-02, FL-06) | GO | UI gate `plans`, `plans2`; docs/phase3-verification.md (forgeload-dev, incl. concurrent current-plan switch) |
| History parity Home = Train (FL-03) and analytics (FL-04/07/12/13) | GO | UI gate `history`; audit cases 40/40; docs/phase4-verification.md |
| Owner and push boundaries (FL-05, FL-08) | GO for data; push delivery after sign-out NOT VERIFIED on a phone | UI gate `owner`, `tabs`, `storage`; docs/phase2-verification.md |
| Previews isolated from production | GO | Fixed 2026-12-10 in Vercel: Preview (all branches) uses forgeload-dev; production values are Production-only. Hosted smoke on the `phase6-release-gate` preview: commit, database (forgeload-dev), schema contract and signed-in pass all PASS. |
| Ordinary logging and recovery on both target phone platforms | NOT VERIFIED | device-checklist.md, iOS Safari/PWA and Android Chrome/PWA |
| Regression suite rerun on the immutable release candidate | Automated from now on | CI on the merge commit + hosted smoke on its production deployment |

## Free and Pro

Everything in the app today is Free: plans, logging, targets, progress, history and export. Nothing is gated. Basic
progression and personal history stay Free. A paid feature ships only after (1) the server authorizes it (the
`my_tier()` entitlement check, never the client alone), and (2) testers in the supervised cohort repeatedly find
that result valuable. No billing is connected.

## First supervised cohort: what to track

| Question | How |
|---|---|
| Can they finish the first session without help? | `supabase/diagnostics/cohort_metrics.sql` (finished workout 1, within 7 days of signing up) plus a short note per tester from the session ("needed help with: ...") |
| Do they come back for workout 2? | same query: finished workout 2, within 14 days of workout 1 |
| Do the screens and the export ever disagree? | ask each tester to export once (Settings > Export) after their second week and report any difference from History/Progress; log each report with the commit from `/api/version` |
| Why do people abandon a program? | ask at exit (message or form): what made you stop. Not collected in the app yet. |
