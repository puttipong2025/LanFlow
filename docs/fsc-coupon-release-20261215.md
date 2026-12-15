# FSC coupon release — 2026-12-15

User authorized publication to main. Includes the reviewed FSC footer for all three purchase products, branch settings, startup propagation, cache handling, and regressions. The separate Singapore region-migration plan and ADR 0137 are excluded.

## Database installation

Before the web push, Supabase CLI 2.118.0 dry run identified only `20261215010000_fsc_coupon_settings.sql`, with no seeds or role changes. The linked target is `psxwhhwjmolqperxrlzj`. Installation completed for this migration only. Existing/new branches start with coupons disabled; business prices and paid amounts remain unchanged.

Preflight artifacts are ignored under `output/release-fsc-20261215/`: schema backup 2,456,803 bytes, SHA-256 `7c9423b10235961f8d56cb6b92cc994440d9b597f4432cff50d74bac0ddab550`; locations data backup 9,124 bytes, SHA-256 `b487a5db88a5b5ebe902cb65eceb8205589e9054ef8600e1bcef321361a3dae8`. No backup contents or credentials are included in Git.

Postflight passed: latest migration is `20261215010000`, all branch flags remain false at revision zero, location count is unchanged, RPC owner is postgres, anonymous cannot execute the RPC, authenticated can execute only the public save entry point, and the column guard trigger is enabled. A subsequent linked dry run found no pending migrations, seeds or roles. The repository schema snapshot includes the verified DDL addition.

The migration adds two locations columns, a guarded settings RPC and trigger. If the footer must be disabled after release, turn it off using the settings UI; no financial rollback is needed. Applied migration files must not be edited after installation.

## Verification

- Full `npm run verify` passed: 2,335 tests, two existing skips, lint/typecheck/build/SW/bundle checks. Initial bundle 313.8/320 kB.
- Second scan: 52 targeted tests passed including bootstrap, route fault injection, corrupt/stale cache and production PDF rendering. Strict unused-local/parameter scan and lint passed with no diagnostics.
- Disposable database reset and 11 SQL assertions passed before release. Local main was not reset or seeded.
- Three production-rendered example PDFs were inspected after the final recipient-name/phone changes.

GitHub Actions and hosting deployment results must be read from the final publication commit checks; local verification alone does not establish their success.

## Hosting build correction

The first publication `fbf733bb` passed GitHub Actions but failed Vercel's `deploy:check`: two new PDF/layout tests in the isolated suite tried to launch Chromium, which is not installed in the hosting build image. The previous website therefore remained live and lacked the new settings button.

Reproduced locally by setting `PLAYWRIGHT_BROWSERS_PATH` to an empty directory: both tests fail with the same missing-browser message. The failure precedes application/PDF execution, ruling out the branch permission guard and PDF calculation as the cause of this deployment failure.

Moved the two tests into `fsc-coupon-browser.spec.ts`, registered in the existing UI smoke suite. GitHub Actions installs Chromium before this suite. The isolated build gate retains the business/route/cache tests and requires no browser installation; browser coverage is retained rather than skipped. No runtime code or Cloud schema changes are needed for this correction.

Correction checks: the full `npm run verify` passed with an empty `PLAYWRIGHT_BROWSERS_PATH` (2,336 passed, two existing skips, build/SW/bundle passed); both moved browser tests passed separately through the UI smoke configuration. Evidence is under `output/fsc-coupon/browserless-verify.log` and `vercel-browser-repro.log`.
