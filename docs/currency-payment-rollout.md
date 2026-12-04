# THB/LAK release preparation

Updated 2026-12-04. Implementation and isolated verification are complete. Cloud project `psxwhhwjmolqperxrlzj` now has all 41 pending migrations, including the 14 currency migrations, and the matching Telegram Edge Function. See [the release record](release-20261204.md). This release did not migrate Main Local.

## Scope and prerequisites

Use docs/currency-payment-contract.md, ADR 0128 and docs/currency-payment-verification-20261204.md as the current contract. Apply all 14 append-only migrations in filename order, from 20261204120000_currency_payment_foundation.sql through 20261204141000_currency_approval_payload_validation.sql.

The chain requires the existing purchase-product, dried-cassava, income/expense, approval, reporting and cash-count schema. Check target migration history and function ownership first. The release rehearsed all 41 migrations against a restored Cloud backup in a disposable database and verified core row counts before applying them to Cloud.

## Deployment sequence

1. Confirm the target and established deployment procedure. Capture a restorable backup of public/private schema and data, approval/submission history and migration history. Record application version and branch settings. Do not reset public schema or replace financial data.
2. Rehearse on a disposable target copy under the intended migration owner. Run currency and existing cash/sync SQL suites; verify helper execution, normalized approvals and the volatile cash-session endpoint through PostgREST.
3. Apply the full chain through the authorized migration mechanism, then deploy the matching application. Avoid operating older money writers during rollout. All branches default to currency UI off; migrations create no opening LAK.
4. Smoke-test a dedicated branch: legacy THB with switch off, manager rate/revision, small mixed entry and manual PDF, report native totals and cash-count endpoint. Check cross-branch denial and normal approval before enabling a real branch.
5. Super Admin/System Manager sets 1 THB = N LAK and enables the switch for intended branches. Establish actual opening LAK through a normal approved income entry. Preserve issued rate revisions and native snapshots.
6. Monitor queued commands, conflicted receipts and pending approvals through existing surfaces. Keep native cash separate from reference THB; exchange must not increase operating expense or bonus inputs.

## Recovery

Prefer an append-only forward fix. Turning off the switch hides new currency UI; it does not reverse native cash, approvals, reports or receipts. Do not drop currency columns, overwrite confirmed snapshots, reset queues or recalculate history at current rates.

For application rollback after currency records exist, first stop incompatible money writers and assess the older application's native-cash behavior. The UI flag alone cannot roll back database semantics. Restore backups only through the existing recovery procedure with reconciliation of subsequent commands.

## Reproducible isolated checks

```text
node scripts/verify-currency-migrations.cjs
node scripts/verify-currency-concurrency.cjs
npx playwright test --config=playwright.purchase-product.config.ts tests/currency-browser.spec.ts
npm run verify
node scripts/render-currency-receipt-examples.cjs
node scripts/render-currency-report-example.cjs
node scripts/refresh-currency-schema-snapshot.cjs
```

Migration/concurrency scripts target the dedicated test container. Browser tests need its synthetic fixtures, credentials and a task-owned dev server; never point at production. Stop dev before production build/verify to avoid concurrent .next writers. Snapshot refresh requires a matching verified migration receipt and checks existing object coverage before replacement.
