# FL-01 browser checks (local)

Not part of `npm test` (they need a browser and a running build). They run the real app against
`pgmock.cjs`, a small in-memory stand-in for Supabase that stores rows like the real database
(select with embeds, filters, upsert by id, update, delete).

```
node tests/e2e/pgmock.cjs &                       # NO_OCC_COLS=1 to behave like a database without migration 023
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=anon npx next build
npx next start -p 3100 &
EDIT=1 node tests/e2e/fl01-scenario.cjs after     # the audit's three-set scenario, step by step, with exports
node tests/e2e/fl01-regressions.cjs               # named-only, effort, swap, offline+reload, sign out/in, Focus, control
```

The deployed-database check (forgeload-dev) is separate and done through the preview.

## Phase 2 (device data belongs to one account)

`pgmock.cjs` signs in `a@test.dev` / `b@test.dev` (any password) and enforces per-account rows like the real
database's row-level security. Reset with `POST /__reset?seed=two`.

```
node tests/e2e/phase2-two-accounts.cjs after   # A signs out with unsynced work, B signs in, then A again
node tests/e2e/phase2-two-tabs.cjs             # tab 1 switches accounts while tab 2 holds A's unsynced work
node tests/e2e/phase2-storage-refused.cjs      # a browser that refuses storage
```

## Phase 3 (plan writes land in the plan on screen; whole plan or nothing)

`pgmock.cjs` adds one-shot hooks: `POST /__delay?table=T&method=M&ms=N&times=K&skip=S` holds matching requests,
`POST /__failnext?table=T&method=M&times=K[&after=1]` fails them (`after=1`: the write happens, then the answer is
lost), `GET /__rpc` lists `create_plan` / `set_current_plan` calls. `NO_PLAN_RPC=1` behaves like a database without
migration 024 (the app falls back to separate writes).

```
node tests/e2e/phase3-plans.cjs   # FL-02: new plan + immediate workout; late answers after switching. FL-06: failed and lost saves, retry
node tests/e2e/phase3-more.cjs    # invalid prescriptions, two tabs switching current plan, failed Undo, onboarding retry/reload, Train picker
APP=http://localhost:3101 ...     # the same against another build (e.g. main) for before/after
```

Migration 024 itself is checked against real Postgres (PGlite) with the production table shapes and policies:
`tests/db/migration024.mjs` (install `@electric-sql/pglite` in a scratch folder; see the file header).

## Phase 4 (one newest-first history; each lift measured its own way; long histories)

Seed `long` (`POST /__reset?seed=long`): 501 finished workouts with 1,001 Bench Press logs stored oldest first (the
newest is 205 x 10,10,10), an assisted pull-up that needed more help (40 -> 60 lb) and a plank going 30 -> 40 s.
`GET /__reqs` lists the reads each screen made (table, limit, order). `__failnext ... &status=500` fails a read
outright (the client retries 503 reads by itself).

```
node tests/e2e/phase4-history.cjs        # Home and Train targets, Progress, History pages, Export, unreadable history
```

The audit's 40 progression cases run through both Home and Train in `npm test` (tests/auditCases.test.ts).

## Phase 5 (setup instructions, effort check-ins, rest timer, loading vs empty)

```
node tests/e2e/phase5-guidance.cjs   # seed "control"; plan list loading/failing, one-set wording, How to do it,
                                     # check-ins (not picked / answered / skipped then rated, grid and Focus), paused
                                     # timer after its old end time, "+ Add set" size, 320 px and landscape, dark mode
```
