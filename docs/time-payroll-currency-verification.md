# Time and payroll cash currencies

Implementation and Local verification, 2026-12-21. Cloud deployment is separate from these results.

The existing payment dialog now offers the renamed THB transfer/cash choice, the LAK/THB cash choice, and outside-system payment. Only the LAK/THB main choice has the two country flags. Cash supports baht, kip, and mixed payment. The mixed form takes baht and converts the remainder at the selected branch rate, rounding kip to the nearest 5,000 with ties upward. The stored source value remains THB.

## Ownership and compatibility

The database retains `branch_and_transfer` and `outside_system`. Cash currencies are an optional `currency_payment` on `financial_transactions` and `payroll_slips`. Native cash has zero transfer amount. Existing baht payments require no rate or new currency payload. No independent income/expense row or rounding expense is inserted.

`private.currency_cash_sources`, the native report rows, and operational feed cash effects consume the saved allocation. A 10,000 THB source paid as 4,000 THB and 3,900,000 LAK changes each native balance by exactly those amounts and preserves the 10,000 THB operating cost. Cash count sessions consume the same native balance. Changing or cancelling a source removes its previous cash effects through the existing source lifecycle.

The implementation reuses `billPayment(..., 5000)` and the existing private server validator. The purchase-specific validator is called internally with the same bill arithmetic after payroll source validation. Keeping that call avoids changing purchase, sale, exchange, and legacy rounding behavior.

The new `payment_revision` protects edits from stale dialogs. A client without a revision cannot overwrite a saved kip allocation. New approval replays compare the entire native allocation. Withdrawal create receipts bind actor, request ID, and full payload in one transaction. Existing request IDs remain stable across a retry after connection loss. Replays recheck manager and branch access. The create, approval, and change API responses check native amounts against the expected allocation.

## Verified behavior

- Isolated payment, currency, route response and route error tests pass, including rejection of missing or altered native receipt data.
- Real Chromium component tests pass at 390 and 1,280 pixels. They check the flag placement, mixed rounding, disabled kip for an unconfigured branch, and clearing hidden currency fields.
- The existing application payment browser suite passes on a dedicated Local API. Its added scenario uses the actual approval and change route handlers, REST RPC, and PostgreSQL, verifies 4,000 THB plus 3,900,000 LAK, then changes to outside-system payment and verifies the source allocation was cleared.
- The database integration test exercises withdrawal creation and identical create replay, payroll creation with a kip allocation, and two database sessions contending to change the same source. The waiting writer is rejected after the first writer commits.
- SQL assertions cover native cash, operational rows, report rows and saved report balance, cash count balance, rounding, rate changes, full transfers, switching bank to mixed, moving between branches with different rates, cancellation, replay, and stale writers. Existing payroll balance, report balance and currency suites remain regression checks.

SQL tests run in rolled-back transactions. The database concurrency test uses synthetic committed fixtures in an explicitly named disposable payroll database. Set `PAYROLL_VERIFY_DATABASE_URL` to a localhost database whose name starts with `lanflow_payroll_currency_` before running that test.

```powershell
npx.cmd playwright test --config=playwright.isolated.config.ts tests/time-payroll-payment-allocation.spec.ts tests/currency-payment.spec.ts tests/time-payroll-route-response.spec.ts tests/time-payroll-route-failures.spec.ts
npx.cmd playwright test --config=playwright.ui-smoke.config.ts tests/time-payroll-currency-browser.spec.ts
npx.cmd playwright test --config=playwright.database.config.ts tests/time-payroll-currency-database.spec.ts
# Set PAYROLL_VERIFY_APP_URL to the Local application connected to that database.
npx.cmd playwright test --config=playwright.payroll.config.ts
```

The completed Local checks comprise 89 isolated tests, two component browser tests, eight application browser tests (including one real mutation flow), one real database/concurrency test, and 309 SQL assertions across six suites. Typecheck, lint, source-size, import-direction checks and production build pass. The production build generated 186 offline assets.

## Debug and review evidence

The original parser discarded an added native allocation and the original history label always described baht. The contract and receipt tests now distinguish native allocations and the history displays stored amounts and rate.

Review also found that the legacy overview read full baht costs and that the canonical summary omitted approved withdrawal adjustment deltas. The legacy overview now uses canonical cash balances. The canonical base reader includes approved adjustment cash effects and signed operating cost, including existing baht adjustments, so changing a parent's payment currency cannot hide an adjustment. Native-parent adjustment, report, cash-count and legacy adjustment tests pass.

The first migration experiment exposed a numeric typmod mismatch while extending the existing cash view. Matching its `numeric(12,2)` source column resolved it. The first outside-system reversal experiment exposed a temporary old currency value during the existing source update. Restricting the currency consistency check to currency changes allowed that atomic transition while preserving the allocation API guard. Both findings have passing database regressions.

The default Local application's auth fixtures and database were behind the current source. Verification therefore used an isolated database, REST service, and application instance. The baseline schema tests supply minimal Auth and Realtime definitions for restoring the application schema. The application browser check uses the existing Local Auth service and a dedicated REST database. Its initial employee directory and branch summaries are fixtures, while approval, list/history, and change payment requests reach the real API and database.

## Rollout and recovery

Apply `20261221020000_time_payroll_currency.sql` before serving a UI that writes native payroll cash. It adds columns and private helpers without recalculating existing rows. Existing cash readers and native report functions are extended in the same database transaction. Exercise a representative approval and reversal against the target environment before accepting new kip payroll payments.

If target verification fails, stop accepting new kip payroll allocations while retaining the read support and all saved source and audit data. Continue reviewing saved native values and existing report/slip restrictions. Reverting to a server that ignores currency fields would discard the protections added by this change.

The verification covers Local readiness. It does not establish Cloud installation or a Cloud schema snapshot update.
