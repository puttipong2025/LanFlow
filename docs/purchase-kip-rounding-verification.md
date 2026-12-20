# Purchase kip cash rounding verification

The change rounds only the LAK cash leg of a purchase to the nearest 5,000, halfway up. The source calculation, FSC price, actual THB leg and existing approval ownership remain in place.

## Compatibility and installation

- Install `20261220010000_purchase_kip_cash_rounding.sql` before the web client. The new private validator dispatches only marked purchase payments to 5,000 rounding. Sale, direct and exchange sources cannot claim the new marker through either write or approval triggers.
- `kipRoundingStep: 5000` is stored in the existing payment JSON. Unmarked legacy commands remain at 500, including old offline commands and pending approvals. An unchanged legacy allocation is returned as a copy without conversion when the form is reconfirmed. New allocations and changed amounts use the new marker. A stored marked receipt cannot be silently downgraded while continuing to pay kip.
- Older clients can continue submitting unmarked legacy commands during compatibility. The marker is not proof of client age. Enforcing a complete retirement of old clients would require a separate cutover, outside this change.
- Reading or printing a stored bill does not call the payment calculator. PDF prices use existing weigh rows and the actual-payment block consumes the stored THB/LAK split.
- Recover a failed web rollout by retaining the database validator and returning the web client to the previous version. Preserve marked payments and deploy a forward fix for a database issue. Removing the validator while marked receipts or queued commands exist would break replay.
- No Cloud deployment or changes to the main Local database have been performed for this work.

## Debug ledger

1. Reproduced the missing purchase-only path with the executable test `tests/purchase-kip-rounding.spec.ts`. It failed because `purchaseBillPayment` did not exist. The control uses the old calculator and exchange at the same amount to distinguish shared rounding from purchase-only dispatch.
2. Traced `RubberBillModal` and `RubberPaymentDialog` through `PaymentFields` to `billPayment`, then the write and pending-approval triggers. The existing constant is 500 in both TypeScript and SQL. Alternative explanations involving exchange rate or PDF formatting do not explain the same-input control result.
3. Added the purchase path and scoped JSON marker. The first test passed, then expanded boundary, zero, old-receipt, actual-cash and UI rendering tests. An incorrect boundary-test expectation was corrected to expect rejection below the 2,500 midpoint. This was a test error, not a calculator defect.
4. The initial disposable schema restore failed on extension ownership and pg_cron database restrictions. Recreated only the new `lanflow_kip_test` database using `supabase_admin` and `pg_dump --exclude-extension=pg_cron --exclude-schema=cron`. The clean restore exited successfully. The cron-capable disposable queue stack is used for the broad SQL suite.
5. New SQL fixtures initially omitted a mandatory price-policy field and incorrectly referenced a variable inside dynamic SQL. Corrected the fixtures. All 27 assertions then passed, including real source persistence, one revision after replay, pending currency correction and private-function ACL.
6. Focused TypeScript/component/queue checks passed 53 tests. TypeScript typecheck passed. Debugger attachment to the original payment component confirmed `mode=kip`, both input strings empty, and a zero-rounded error. Its old render guard hid the error. The new zero tests cover kip-only and mixed remedies.
7. The first broad SQL run used the `postgres` session identity and omitted a persistent pgTAP extension. Some tests intentionally reject direct client writes and assume pgTAP is preinstalled. All 11 failing scripts passed on the isolated copy when run as `supabase_admin` with pgTAP installed. The final broad run uses that harness throughout.
8. Initial browser fixtures compared `4999` with PostgreSQL's `4999.00`. The bills were correctly stored for all three products. Corrected the test's numeric display expectation. The subsequent five-browser run passed, including genuine PDF generation before sync, rounded native cash, exact row prices, zero warnings at 375px and FSC mixed-mode switching.

## Evidence

- `output-kip-focused.log` records the focused 53-test pass.
- `output-kip-sql.log` records the purchase SQL assertions on the isolated database.
- `output-kip-typecheck.log` records the typecheck.
- `output-kip-debugger.log` records the original hidden-zero-error fail path from the debugger.
- `output-kip-verify.log` records `npm run verify` passing lint, types, source-size checks, 2,577 tests with two existing skips, production build, offline manifest, service-worker checks and bundle checks. First-load bundle was 319.0 / 320.0 kB.
- `output-kip-browser-complete.log` records five browser tests passing. For each of the three products the test creates a bill before sync, generates a real PDF using a mocked native share boundary, verifies stored prices and cash after sync, prints again, edits the customer name without changing payment, then requests a currency correction from the row action and verifies pending approval retains original cash. The other tests cover 375px zero errors and FSC mixed-mode switching. The reviewed screenshot is `output/kip/zero-mobile.png`.
- `output/kip/sql-final.json` records 132 SQL scripts and 3,927 passing assertions, including 38 new purchase assertions. Three probe tests create temporary sequences accessed by postgres-owned security-definer functions and therefore ran as `postgres`. The remaining scripts ran as `supabase_admin`. Original failures and successful role controls remain in `output-kip-sql-final.log` and `output-kip-sql-role-controls.log`. The latest new assertions are in `output-kip-sql-purchase-final.log`.
- `output-kip-concurrency.log` records 64 passing existing database contention tests and three pre-existing master-data skips, because their dedicated database environment variable was unset. Fixture copies in `C:/Users/Do/.codex/.tmp/kip-validation-20261220-a` redirect only Docker container names and the fixed attendance database port to the disposable queue stack. Production code and the original tests were not modified for this redirection. `output-kip-cash-race.log` additionally records concurrent identical marked-purchase submissions producing one bill, revision 1 and a single 3,000,000 LAK cash allocation.
- `output-kip-routes.log` records all 119 middleware and route-authorization checks passing against the isolated web server. `output-kip-migration-reapply.log` records a transactionally rolled-back baseline-to-new migration rehearsal with matching final function hashes. The schema snapshot updates only the two trigger functions and the new validator with its ACL.
- The stages of `verify:full` were executed individually with isolated targets. The package command itself was not run against its default main Local target. Final focused ESLint, typecheck and whitespace checks passed after test additions. No new feature test was skipped. Native sharing uses a mock boundary around real PDF files and does not establish physical-device or printer compatibility.

## End-to-end review

Reviewed both purchase entry points into `PaymentFields`, `purchaseBillPayment`, unchanged submission/queue ownership, both database triggers, old and new payment metadata, approval correction, FSC exact-price enforcement, source/feed reads, PDF values, Dashboard and cash-count balances. The simpler approach uses the existing calculator and validator. It adds no stock/cash owner, price-adjustment flow, table or PDF template.

Boundary, wrong-source marker, historic-rate, zero, replay and concurrent-write checks passed. The existing tests that assume different SQL session identities were rerun under the identities their probes require. No unresolved finding remains in the feature's checked paths.

Verdict — ship to the normal release gate. Install the migration before the new client and retain the compatibility validator while old queued commands exist. This report verifies Local behavior and prepares the rollout, without claiming a Cloud release.
