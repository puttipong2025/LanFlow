# Cassava rollout and recovery

## Verified state

The two-product implementation is present in the working tree. Ordinary Local has the fifteen `20261202` product migrations, including the queue product fence and removal of an unused control-function variable. The subsequent branch-receipt route fix binds pagination to product and contains rejected dependencies; see [round 2 scrutiny](cassava-scrutiny-round2-20261202.md). Cassava has no real price, groups or thresholds configured and has no purchase rows. Cloud, Git publication and application deployment are separate release actions; this work does not establish their completion.

## Reproduce acceptance safely

1. Run `node scripts/prepare-individual-bonus-tests.mjs --purchase-products` to create/update **only** the disposable Supabase project `lanflow-purchase-product-test` (API 55631, PostgreSQL 55632). On an existing manually modified test stack, inspect history before pushing migrations; recreate that disposable project if necessary. Never reset/seed ordinary Local to run these tests.
2. Seed only that project's database with `supabase/seed.sql` when preparing a clean test run. The seed truncates Auth and business master data. `node scripts/run-purchase-product-concurrency.mjs --seed` enforces the dedicated container, copies legacy race suites into ignored output and redirects both Docker targets and the direct PostgreSQL port before running them. It does not change the original test files. Do not run the legacy `test:db:concurrency` command against a populated application database: several suites invoke global maintenance workers.
3. Install `pgtap` once in the dedicated stack's `extensions` schema before a manual SQL run (`create extension if not exists pgtap with schema extensions`). Some legacy suites expect that harness setup instead of installing it themselves. Run all SQL files under `supabase/tests`, as `postgres`, with `psql -X -v ON_ERROR_STOP=1`. Check TAP `not ok`/plan failures as well as the process exit code. Each suite rolls back its synthetic fixture. Schema-only clones without cron are insufficient for the maintenance suites.
4. Run `npm.cmd run verify` and `npm.cmd run test:ui-smoke`. Stop the development server first, or execute the verification from a separate source copy with its own `.next` directory: the Auth-outage script starts another dev server, and shared build artifacts can cause false 404/500 results. Include `supabase/functions/_shared` and `postcss.config.js` in a build copy. To test real browser/PWA flows, build/start port 3007 against the dedicated status file's API/key values, then run `npx.cmd playwright test --config=playwright.purchase-product.config.ts`. Keep credentials in the temporary status file/environment, never in a command log or a note. Do not overlap Playwright runs that use the same output directory.
5. Run Route authorization tests against the built server with an empty storage state. Test both product aliases as well as their existing authenticated handlers. Inspect `docs/cassava-implementation-verification.md` for actual receipts and limitations.

## Backend before client

1. Confirm the target project, current migration history and pending migration list. Use the pinned Supabase CLI `2.118.0`; inspect a dry-run before applying. Apply only reviewed forwards, in filename order from `20261202010000` through `20261202150000`. Never rewrite already deployed migration history or run the repository seed during rollout.
2. Save a consistent custom-format backup of public/private/Auth/migration schemas outside Git, record its SHA-256 and validate it with `pg_restore --list`. Capture cron configuration separately. Record counts and sorted-row hashes before mutation. Compare legacy rows excluding only the newly added product fields and deliberately added cassava settings/catalog rows.
3. Pause only relevant active local jobs during a controlled comparison and restore their previous state in a `finally` block. Use the authorized database owner for migrations and the required administrative role for cron changes. Do not change notification destinations or send a Telegram message as a smoke test.
4. Apply the forwards and verify constraints, RLS/grants, private helpers, persisted queue product, and `get_purchase_product_capabilities()` version 1 under an actual authenticated user. Every authenticated cassava API request checks this version before proceeding; an old/malformed backend must fail 503 before direct/queued business writes. An unset header means rubber; `X-Lanflow-Product` is routing context and does not grant access. Mixed-product membership and attempts to change a saved product must fail.
5. Export `supabase-schema.sql` from an actual full CLI dump after application. Normalize trailing whitespace/random dump markers only. Keep extension and publication metadata; migrations remain authoritative.
6. Deploy the matching API/client together after the backend is ready. `/cassava-bills` and `/cassava-exports` are authenticated rewrites to the existing handlers. Refresh old PWA clients before operators use the new product. Preserve old outbox payloads, command IDs and receipt fingerprints.

## Configure and open cassava

- Open **ตั้งค่าและอนุมัติบิลมันสำปะหลัง**. Before configuration, price 0 means **ยังไม่ตั้งค่า**, not a usable purchase price; creation must return not-ready. Set the real central price and independently chosen allowance/Admin cap. No rubber price is copied to cassava.
- Assign cassava price groups for the intended branches. A branch can belong to one group within each product. Editing time, date rule and reset enablement remain global; group clocks/exemptions remain independent.
- Set cassava weight groups/thresholds in Admin. The existing checker reads `cassava.rubberRemaining.netWeight`; no additional timer is needed. If Telegram delivery is required, explicitly choose the new catalog keys in the existing notification settings. Their creation does not enable delivery automatically.
- Enter cassava bonus rates, loss/age targets and weights in each branch assessment. There is one combined result, automatic inclusion of all actual original purchases, one daily count bonus, and no confirmation until both products' required export history is ready.
- Perform a bounded operator acceptance with authorized values: a manual cassava bill, export, actual product source navigation and receipt/PDF. Payment confirmation is a real financial action; do not create or pay production fixtures for a technical smoke test.

Actual commodity values are operational input, not inferred development defaults. Without those values, keep the activation checklist open while retaining the completed implementation and test evidence.

## Recovery

Before a committed migration, use transaction rollback on any error. After product transactions exist, keep the expanded schema and command/receipt compatibility; use a reviewed forward fix instead of dropping product columns or replaying a seed. A client rollback must not reinterpret cassava as rubber.

For a data recovery, validate the backup in a separate database first. Compare it with the saved pre-change proof. Restore only the affected, identified data in a controlled transaction, retaining the new schema and migration records. Recheck hashes, foreign keys and cron state before resuming. Ordinary Local's test-harness incident on 2026-12-02 was recovered this way; all 146 legacy table proofs matched afterward. The ignored recovery receipt contains table names and hashes, not a claim of a Cloud restore.

Physical Android/iOS share-sheet behavior and Cloud performance remain separate device/deployment checks. Browser PDF generation/download is verified independently.
