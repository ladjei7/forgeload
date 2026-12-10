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
