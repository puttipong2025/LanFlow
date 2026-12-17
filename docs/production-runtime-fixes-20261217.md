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

Production migration/deployment remain pending. Before applying, recheck the
remote migration ledger and current Vercel/Git revision to accommodate concurrent
FSC work. After applying, compare definitions and ACLs against the receipt,
repeat the read-only role check, deploy the reviewed web revision, and inspect
login/API responses, current logs, Cron and queue state. Recovery for the SQL
change is a forward migration restoring the saved function bodies.
