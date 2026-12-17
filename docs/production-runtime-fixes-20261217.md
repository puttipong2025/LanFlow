# Production runtime fixes — 17 December 2026

Prepared on `codex/production-runtime-fixes`, based on `7cc7edd5`. The separate
checkout keeps the concurrent FSC work in the original checkout intact.

## Behavior

- Concurrent cookie-based requests share an in-flight refresh for the same
  credentials on one instance. Different sessions never share a response.
  Cross-instance refresh conflicts receive two short retries. If contention
  persists, middleware and route clients preserve cookies and return retryable
  authentication failure rather than declaring the session invalid. Actual
  invalid refresh tokens retain their existing rejection behavior.
- APIs with an Authorization header validate that identity in the route without
  refreshing an unrelated cookie. Purchase-product rewrites retain the header
  and product scope.
- Income/Expense statement cancellation (`57014`) returns `503`, no-store and
  `Retry-After: 3`. Invalid cursors retain `400`.
- Cash transfers blocked by `CASH_COUNT_ACTIVE` return `409` with the safe Thai
  business message instead of a generic `500`.

## Database change

`20261217014000_income_feed_report_lock_lookup.sql` replaces the per-bill pair
of report-lock function calls with the same indexed lateral lookup inside two
existing feed functions. It preserves the latest active report per bill before
the daily maximum, so multiple historical report contexts cannot duplicate
amounts or select an older report merely because its number sorts later.

The migration checks the existing lookup contract and exactly one replacement
site in each function. It retains function ownership, grants, volatility,
search paths, authorization and all financial predicates. No table, policy,
business row or Auth setting is changed. `supabase-schema.sql` includes the
matching two function-body changes.

## Experiment ledger

| Check | Before | After / conclusion |
| --- | --- | --- |
| Claims classifier regression | Refresh conflict produced 401 | 503; invalid JWT still 401 |
| Cash-count regression | Active count produced 500 | 409 with safe business message |
| Real SSR SDK, eight simultaneous expired sessions | Eight refresh requests and conflict errors | One refresh; all eight retain cookies |
| Cross-instance contention | SDK could clear expired cookies | Bounded retry; persistent conflict returns 503 in under two seconds without clearing cookies |
| Actual invalid refresh token | Authoritative rejection | Still rejected; expired cookie cleared |
| Feed timeout route regression | 57014 produced 500 | Retryable 503; no raw diagnostic in response |
| Local matching-search benchmark, three large branches | 1,299 / 1,029 / 1,047 ms | 423 / 219 / 357 ms |
| Two-page matching search | 1,974 ms | 562 ms for both calls |
| Ten feed cases | Captured hashes, rows, pagination and lock results | Exact parity; all below 900 ms per call |
| Report-lock fixture | Latest versus lexical maximum, deleted report, all three purchase products | 14 assertions pass, including amounts and branch isolation |

Performance was measured against a separate Local business-data copy, upgraded
through the 33 migrations after its `20261204080000` baseline. Auto-explain
identified report lookup/decorating work in the daily aggregation. A comparison
using the same data and unchanged row hashes isolates the lookup change.
This demonstrates reduced query cost; it does not recreate every condition of
the single historical Production timeout.

The copied data also contains existing cash-count and report locks. The
cancellation test's broad fixture cleanup hit those pre-existing locks, so it
was rerun against an empty schema copy with synthetic fixtures and passed.
Other seed-dependent suites were verified against the seeded data copy rather
than changing unrelated test/product behavior to accommodate an empty database.

## Validation

- `npm run verify`: passed, including lint, TypeScript, source/import checks,
  login outage regression, 2,482 isolated tests, production/PWA build, Service
  Worker and bundle checks. Two existing opt-in OCR tests were skipped.
- HTTP checks against the built app on isolated port 3137: 118 passed. Every
  registered API rejects anonymous and invalid bearer sessions; public asset
  handling and protected-page redirects remain correct.
- Ten relevant SQL files: 490 passing assertions across the seeded Local copy
  and synthetic fixture database. Includes numbering, all purchase products,
  currency, payroll/withdrawal feeds, cancellations and the new lock regression.
- Migration-file scan and `git diff --check`: passed. The scan also reports
  heuristic warnings for historical dynamic SQL; this migration creates no new
  definer or grants.

Local evidence is ignored under `output/income-feed-runtime/`,
`output/runtime-db-tests/` and `output-runtime-*.log`.

## Production preflight

- Confirmed Supabase target: `psxwhhwjmolqperxrlzj` (LanFlow).
- Backed up the two original function definitions, their ACLs/owners/settings
  and the shared report lookup. The ignored backup receipt contains SHA-256
  `fd7cb1138d89a91b2ddbc6198f0ba331329eddd0867d4a2416a21a19a0fb5d9d`.
- Current Cloud migration at preflight: `20261217012000`.
- Pinned Supabase CLI 2.118.0 dry-run: exactly the new `20261217014000` migration;
  no seeds or roles.
- A read-only PostgreSQL transaction with the `authenticated` role and an
  existing super-admin identity returned 100 matching-search rows with valid
  pagination in 2,616 ms before deployment. No fixtures were inserted in Cloud.
- The Management API's read-only role cannot `SET ROLE authenticated`; the
  PostgreSQL role check used the existing linked connection instead.

## Production rollout

The user approved deployment and inclusion of the completed FSC promotion work
from chat `01a27a5a-cc2c-7191-b857-f7969b20bc85`. Commits `0fb06c94` (runtime)
and `f80d5005` (FSC) were pushed together to `main`.

- Applied `20261217014000` and verified the two changed functions, unchanged
  shared lookup, owners, ACLs, volatility and search paths against the backup.
- Applied the independent pending `20261217013000` FSC validator with an
  explicit `--include-all` plan containing that file alone. No history repair,
  seed or role application was used. Final pinned CLI dry-run reports up to date.
- The same read-only authenticated search returned 100 rows with pagination in
  903 ms after the change, versus 2,616 ms before (one live sample each).
- FSC validation passed seven read-only Cloud cases: old notices, all three
  promotion modes, blank text, invalid mode and oversized text. Owner/ACLs and
  anonymous/authenticated denial for the private helper remain unchanged.
- Combined Local validation passed 2,484 tests (two existing optional skips),
  production build and bundle checks (318.6 / 320.0 kB). Combined FSC/feed SQL
  tests passed 74 assertions. Browser checks found no overflow at 600, 601, 640
  and 800 px and generated all four receipt PDF variants.
- The initial combined Vercel deployment reached Ready and passed anonymous
  HTTP checks. Later traffic exposed `ERR_INVALID_URL` during session renewal.
  The Vercel Edge fetch bridge treated the forwarded `Request` as a string.
  Its repeated failures caused 504 responses on the protected page, and Vercel
  was temporarily rolled back to `7cc7edd5`.
- The Edge fix sends the URL and fetch options explicitly. The regression test
  reproduces the failure with a fetch bridge that rejects `Request` objects.
  Verify the expired-cookie path on the staged Production deployment before
  promoting it, then repeat the check on the public domain.
- All six Cron jobs have recent successful runs, 36 Dashboard snapshots are
  ready with zero failures, and a queued job observed during release drained;
  the follow-up showed no backlog and three recently completed jobs.
- Implementation CI: [Quality gates](https://github.com/puttipong2025/LanFlow/actions/runs/49981936241).

Evidence remains in ignored `output/production-backups/runtime-fixes-20261217/`
and the combined verification logs. Cloud verification uses existing identities
and read-only transactions; no Production fixture or settings write was used.
The paused Singapore-region planning files were left outside this release.
Recovery for the SQL change is a forward migration restoring the saved function
bodies.
