# REX work payment: business logic and route scrutiny

Scope: the current REX work-payment change, its existing verify/revert routes, cancellation authorization, read models and actual UI callers. This is a local review, with no commit, Cloud or Production release.

Goal: accept only the intended authorized payment command and return a reliable result, including malformed inputs, concurrent permission changes and shrinking queues.

Simpler alternative: keep the existing RPC lifecycle, native dialogs and shared validation primitives. Repair the concrete boundaries instead of adding another payment service or a new state-management layer.

## Reproduction ledger

| Experiment | Observation before fix | Conclusion |
| --- | --- | --- |
| `rubber-export-payment.spec.ts`: operation coercion | `operation: ["pay"]` passes String-based validation, selects the cancel RPC and produces a 500 after the wrong command | Validate the original operation as a string, before dispatch; do not coerce it. |
| Same suite: thrown transport failure | GET rejects with the private exception instead of returning an opaque JSON response | Enclose database calls and response parsing at the route boundary. |
| Same suite: timestamp/result predicates | `pending_at: "1"` passes Date.parse | Reuse strict ISO and PostgreSQL primitives; unsupported operations must fail closed. |
| Actual PostgreSQL, maximum integer expected revision | The paid retry check raises SQLSTATE 22003 rather than a business conflict | Widen only the comparison arithmetic to bigint; keep stored revisions as integer. |
| Real dashboard read models for new-contract REX | Six pgTAP assertions fail: pending/zero exports disappear from export totals/physical inventory, payment changes water-loss metrics, and a zero-REX branch receipt disappears | Dashboard functions mix operational and financial queries. Keep the original REX table for operational joins/statistics and use the financial projection only for the work-expense row. |
| Real two-session PostgreSQL: revoke a manager while its decision waits on the branch | The request is approved after the flag is revoked, even though branch access is retained | Recheck managerial authority after the branch fence, before deciding. |
| Actual React browser: pay the 21st item while on page 2 | Pending total drops to 20, page 2 becomes empty and its paginator disappears | Keep an explicit return-to-first-page action for an out-of-range queue. |
| TypeScript unused locals/parameters | No production source diagnostic; only two unrelated declarations in ignored UI-preview output | Do not delete application exports or framework entry points by name alone. |

Ranked hypotheses tested for authorization were stale branch access, stale manager authority and a failed update/revision check. The test retains user-location access, revokes only the manager flag after observing a real lock wait, and checks both the request and paid revision. This isolates the authority check rather than weakening existing branch or revision rules.

The control inputs are the existing ten valid route/result tests; they pass while malformed operation and thrown-transport cases fail. This rules out a generic auth rejection or a broken loader as the cause. The first pagination experiment had an ambiguous test locator shared with the REX table; scoping it to the payment region then reproduced the actual missing-navigation failure. No product code changed for that fixture correction.

No debugger attachment can expose the PostgreSQL session wait inside the Node route process. For that path, the harness uses real SQL barriers and `pg_stat_activity`, then reads the committed rows. Route failures use the existing production-module loader with only the RPC/auth boundaries replaced; the queue regression renders the real component and query hook.

## Findings and minimal fixes

1. **Major — payment eligibility was applied to physical-rubber metrics.** `supabase/migrations/20261201110800_rex_payment_operational_dashboard_boundary.sql:11` restores original REX reads for inventory, export statistics and receipt joins in both dashboard functions. Only the branch work-expense row uses the payment projection. Six real pgTAP regressions verify pending/zero metrics, public overview, payment invariance and branch receipts. Original REX-row equality tests alone could not catch this derived-read error.
2. **Major — stale manager permission after a branch wait.** `supabase/migrations/20261201110700_rex_payment_authority_and_revision_guards.sql:9` rechecks `can_delete_reports` after the branch fence. The real race retains normal branch access, revokes only the manager flag, and now leaves the request pending and payment paid.
3. **Major — coercion can dispatch a different mutation.** `src/app/api/lanflow/rubber-export-payments/[id]/route.ts:33` checks the original string and PostgreSQL integer range before dispatch. Array/object commands are rejected with400 and zero RPC calls; no wrong command can commit before a response-validation error.
4. **Medium — integer-max idempotency checks can crash.** Migration107 line22 uses bigint comparison arithmetic for both pay and cancel. The same stale maximum integer now returns `REX_CONFLICT` rather than SQLSTATE22003, without changing paid state or revision.
5. **Medium — transport exceptions escape the JSON route contract.** Both payment route files now catch database/serialization exceptions and preserve an opaque JSON500. Returned business failures still retain their existing400/403/404/409 mapping, and authentication is checked before any data access.
6. **Medium — shrinking page becomes a navigation dead end.** `src/components/income-expense/RubberExportPaymentQueue.tsx:48` offers a return to page1 when the current page is empty. It covers both a local payment and an externally shrinking queue without another effect or duplicate pagination state.
7. **Low — permissive response predicates accept malformed timestamps/operations.** `src/lib/rubber-exports/payment-contract.ts:2` reuses the existing strict JSON/UUID/ISO/PostgreSQL primitives and rejects unsupported result operations. Four duplicate local validator declarations were removed; they were redundant code, not unused exports.

## Dead-code scan

TypeScript unused-local/parameter diagnostics found no production-source issue. A language-service reference scan covered 67 exports in the REX/payment route graph, followed by `rg` call-site checks. Zero candidates remain after preserving Next.js HTTP handlers and `dynamic` registration exports, which are called by the framework. No unused application function, variable or import was deleted. Unrelated ignored preview artifacts were left alone.

## Verified result

| Gate | Final result |
| --- | --- |
| Focused route/result tests | 13 passed |
| Payment pgTAP | 65 passed, including six operational-dashboard regressions |
| Full pgTAP on an isolated Supabase project | 99 files / 2,680 passed |
| Full real-database concurrency after both forward fixes | 54 passed |
| Real HTTP authentication route audit | 114 passed |
| UI smoke | 38 passed, including six REX browser cases |
| `npm run verify` | Lint, TypeScript, source-size, import direction, auth outage, 1,770 isolated tests /2 existing skips, build, Service Worker and bundle checks passed |
| Schema and diff | Snapshot parity, public/private DB lint error-level, tracked/untracked whitespace checks passed |
| Dead code | No unused application candidates among67 scanned exports; no production unused-local/import diagnostics |

Migration107 adds the authority/revision guards;108 narrows dashboard financial projection. Both were applied locally and replayed in the isolated project. No application database reset, Cloud business mutation, commit, push or deployment was performed.

Verdict: ship locally after these fixes — the reproduced authorization, dispatch and operational-dashboard failures now have passing regression coverage. Production deployment remains a separate release action.
