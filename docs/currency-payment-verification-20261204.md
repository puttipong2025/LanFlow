# Currency payment verification — 2026-12-04

## Delivery boundary

Phases 0–8 are implemented in the working tree, including integration checks, document visual verification and release preparation. This is code delivery, not production deployment. All 14 currency migrations (`20261204120000`–`20261204141000`) were applied only inside `supabase_db_lanflow-purchase-product-test` and its disposable validation database. Main Local and Cloud were not written; no commit or push was performed. Unrelated working-tree changes were preserved.

The current behavior is in `docs/currency-payment-contract.md` and ADR `0128-unify-thb-lak-payments-in-existing-owners.md`. Earlier separate-route, bill-picker and separate-report-table proposals are superseded. The requested Daily checklist is `codingDO/10_Daily/2026-12-04 1.md`.

## Verified checks

| Gate | Result and evidence |
| --- | --- |
| Fresh migration chain | `node scripts/verify-currency-migrations.cjs`: restored main Local **schema only** into a disposable database in the isolated container, applied all 14 migrations as postgres, then passed **259 SQL assertions** across 10 suites. Synthetic fixtures only; main Local/Cloud writes are false in the receipt. |
| Currency SQL | **160 assertions**: payment 34, source workflows 87, edge cases 19, exchange workflows 20. Covers branch/role boundaries, rate revisions, direct/rounded money, approval/cancellation/rejection, purchase products, sale stock, report locks/opening chains, cash snapshots and both exchange directions. |
| Existing SQL regression | **99 assertions** in six existing suites: sync guard, background sync, operational-feed volatility, four bank accounts, independent cash counts and overdue locks. Assertions were retained; fresh-schema fixtures include a synthetic administrator for the existing unlock authorization test. |
| Real concurrent sessions | `node scripts/verify-currency-concurrency.cjs`: **3 races passed**. Exact replay produces one source; changed payload under the same identity conflicts; competing expected revisions have one winner. Separate PostgreSQL sessions prove actual lock contention. |
| Browser integration | `tests/currency-browser.spec.ts`, isolated purchase-product configuration: **7 passed**. Real save/queue/payment/PDF flows for rubber, cassava and dried cassava; mixed cash and exchange; mobile/keyboard/validation; sale amount reconciliation and stock; offline/reconnect plus hidden historical LAK and temporary cash-count visibility. |
| Full repository verification | `npm run verify`: lint, typecheck, source-size ratchet, time/payroll import direction, auth-outage checks, isolated tests, production build, service-worker and bundle checks. Final log: `tmp/kip/verify-complete.log`. Isolated suite: **2,111 passed, 2 existing skips**. |
| Schema snapshot | `node scripts/refresh-currency-schema-snapshot.cjs`: regenerated `supabase-schema.sql` from the verified disposable database; checked existing repository object names before replacement. Receipt: 14 migrations, 1,988,391 bytes, SHA-256 `30526c1c21cd886bf71136875d8917671381d1fbdb6aad2cf20c53794a1bccb4`. Whitespace-only lines and trailing empty lines are normalized; `git diff --check` passed for the snapshot. |

Browser checks assert actual source counts and stock movements rather than only UI success text. Sale stock reads use the canonical acid_stock_movements view. Account/branch isolation also uses revisioned cache keys and scope-reset paths; the existing offline queue/database version remains unchanged.

## UI and document review

- One income/expense route contains THB, LAK, mixed and exchange actions. Choices show Thai/Lao/both flags. Payment dialogs have no PDF button. General drafts contain no amount or add-line action before payment selection; sales retain product lines.
- Branch settings use the Super Admin/System Manager permission boundary. Hiding currency UI preserves confirmed native history, reports, PDFs and queued commands. Historical nonzero LAK can be temporarily revealed in its cash-count session without changing branch settings.
- Generic and sale PDFs are manual row actions. Purchase completion shares once from a tab-local confirmed-payment intent; replay, navigation, pending approval and reopening history do not print retrospectively.
- Sale receipts retain ordered product lines and one **รับจริง** block, with no separate grand-total box, including legacy THB and zero-price sales. Purchase receipts replace the net-payment area with compact **จ่ายจริง**. Generic receipts use **รับจริง** / **จ่ายจริง**.
- `node scripts/render-currency-receipt-examples.cjs` rendered production templates into 12 single-page receipts (expense, income, sale, purchase × THB, LAK, mixed). All pages were rendered and visually inspected. Comparison examples shorten only the purchase stamp-space override; production stamp space remains unchanged.
- `node scripts/render-currency-report-example.cjs` produced a searchable seven-page A4 report with 65 synthetic rows, long descriptions, maximum-size amounts and native opening/closing totals, plus a cash-count roll with both currencies. All pages were inspected. Report summary font size was reduced to fit large native totals. Preview, print and PDF share the seven-column presentation.

Artifacts: `output/pdf/currency-receipt-designs.pdf`, `output/pdf/currency-report-example.pdf`, `output/pdf/currency-cash-count-example.pdf`. Synthetic examples only.

## End-to-end review and resolved failures

Review followed UI → payload → source sync → approval → native effects → cash/report/PDF, including permissions, duplicate commands and money-transfer integration.

1. Renamed PL/pgSQL owners retained implicit function-label references. The real purchase workflow reproduced a missing-FROM failure; an append-only migration fixes those references.
2. Sale approval normalization changed the submission payload. A server-owned approval fingerprint accepts only the normalized approved command while retaining original replay conflict checks.
3. Decimal transport noise in derived LAK metadata caused false rejection. Native amounts stay exact; only metadata has a narrow tolerance. Small positive direct LAK amounts whose reference THB rounds to zero are supported without permitting ordinary zero-value cash entries.
4. A private helper created under the migration role was not executable by existing postgres-owned cores. A narrow grant fixes that boundary, verified by fresh restore and deployment-owner application.
5. Confirmed currency-only corrections could avoid amount-based approval reasons. The dedicated currency_correction reason and constraints now force approval; pending/rejected/cancelled states preserve original native cash.
6. Bank-transfer items assumed the source was fully THB. UI/database guards now reject sources confirmed with LAK, including direct item writes and concurrent source locking. Corrections use normal approval before existing THB transfer handling.
7. The cash-session wrapper was STABLE while its owner expires sessions with writes. Actual PostgREST requests reproduced failure; the wrapper is now VOLATILE and the browser endpoint succeeds.
8. Invalid explicit-null or inconsistent allocations could reserve an unapprovable pending request. Validation now runs before pending rows are inserted for both source owners.

The old form harness now targets LegacyIncomeExpenseModal, the actual owner after extraction; original invalid/unused-line assertions remain. Fresh-schema fixtures restore independent request context and seed synthetic prerequisites. Product assertions were not weakened.

An intermediate build collided with an active Next dev process sharing .next. The exact task-owned dev session was stopped; production build and final verification then ran without concurrent writers. No broad process kill, cache purge or database reset was used.

## Release preparation

See `docs/currency-payment-rollout.md`. Coding phases are complete; main Local/Cloud migration and application deployment have not been executed. Results apply to the isolated environment and listed flows, not a production smoke test.

## Subsequent Business Logic / Route scrutiny

`docs/currency-payment-scrutiny-20261204.md` records the follow-up review and three fixes: native decimal precision, bounded/strict UTF-8 reads on sync/background/approval routes, and settings response validation/error semantics. Focused 79 passed; final `npm run verify` exit 0 with 2,131 passed / 2 existing skips and build/SW/bundle passed. No SQL or migration changes were needed; the earlier SQL/browser counts above remain baseline evidence rather than new runs.

Round 2: `docs/currency-payment-scrutiny-round2-20261204.md` fixes report THB accumulation losing a satang on large valid ledgers and sale detail accepting malformed/non-bill currency allocations. Focused 52 passed; final `npm run verify` exit 0 with 2,147 passed / 2 existing skips and build/SW/bundle passed. Strict unused checks passed. No SQL, migration or deployment changes were made.

Round 3: `docs/currency-payment-scrutiny-round3-20261204.md` fixes confirmed feed rows retaining previous native effects and missing dashboard invalidation after matching income/cash-delete approvals. Focused 67 passed; final `npm run verify` exit 0 with 2,158 passed / 2 existing skips, build/SW/bundle passed (first load 313.0/320 kB). Strict unused checks passed. No SQL, migration or deployment changes were made.

Round 4: `docs/currency-payment-scrutiny-round4-20261204.md` fences late detail/edit/create/exchange-entry/PDF and sale/general completion by existing account/branch context, and bounds approval-decision bodies to 8 KiB with strict UTF-8 validation. Focused 73 passed; final `npm run verify` exit 0 with 2,190 passed / 2 existing skips and build/SW/bundle passed (313.0/320 kB). Strict unused checks passed. These are component-state/Route tests; no new browser/SQL runs or deployment were performed.

Round 5: `docs/currency-payment-scrutiny-round5-20261204.md` fixes stale settings drafts after read failure, ambiguous settings-write recovery and confirmed settings handoff to the owner/branch offline cache. Focused 55 passed; final `npm run verify` exit 0 with 2,205 passed / 2 existing skips and build/SW/bundle passed (312.9/320 kB). Strict unused/final changed-file lint passed. These are component/logic tests; no Route/RPC/schema changes, new browser/SQL runs or deployment were performed.

Round 6: `docs/currency-payment-scrutiny-round6-20261204.md` validates optional native cash effects at the shared feed/history row boundary so malformed amounts cannot reach the display or overwrite a valid offline copy. Focused 41 passed; final `npm run verify` exit 0 with 2,220 passed / 2 existing skips and build/SW/bundle passed (313.0/320 kB). Strict unused checks passed. These are contract/Route/history-IDB tests; no RPC/schema/migration changes, new browser/SQL runs or deployment were performed.

Round 7: `docs/currency-payment-scrutiny-round7-20261204.md` records a follow-up trace of calculations, documents and Route boundaries with no new proven defect or unused production symbol. Existing isolated currency suites: 119 passed; strict unused checks passed. No product/test changes or new full-build/SQL/browser execution; round 6 remains the latest full repository gate.
