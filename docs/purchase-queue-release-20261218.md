# Purchase queue release — 18 December 2026

The user explicitly requested `push main` and `supabase db push` after Local acceptance and three Business Logic/Route reviews. The database was installed before publishing the client.

## Scope and isolated release checks

The release contains the purchase queue sender/receipt recovery, four independent uploads, scoped private Realtime, bounded immediate worker, overdue exception and wake/retry behavior, associated queue UI and cash Route validation, and the reviewed regressions. Queue results/draft lifecycle changes already present in the working checkout are included and tested with this feature.

Dashboard application/Route edits and the Supabase region proposal remain outside this release. Migration files `20261217017000` and `20261217018000`, their SQL tests and the existing database incident report are included to reconcile repository history with the two changes already installed on Cloud; this release does not apply them again.

A separate checkout from `origin/main` was populated with only these files. It passed `npm run verify` with 2,533 tests / two existing skips, lint, TypeScript, source/import and auth-outage checks, production build, service worker and bundle checks. Its UI smoke suite passed all 85 tests. First load is 319.6 / 320 kB and the offline manifest has 183 assets. The earlier combined-checkout count of 2,565 included unreleased Dashboard cases; it is not the count claimed for this isolated release.

## Cloud database

- Linked project `psxwhhwjmolqperxrlzj`; CLI pinned to 2.118.0.
- Initial dry run identified exactly `20261217019000_purchase_queue_overdue_and_realtime.sql`. The authorized `db push` applied only that migration, without reset, seed, Auth replacement or migration-history repair.
- Pre-install Cloud worker and cash movement definitions matched the verified Local upgrade base byte-for-byte after reversing the candidate's guarded edits. Existing owner/ACL metadata also matched.
- After installation, migration 190 is recorded once. All six changed/new function definitions, owners and ACLs match the verified Local candidate exactly. The three expected triggers and the private Broadcast receive policy exist. Realtime message RLS remains enabled; malformed topics are denied. Anonymous callers cannot execute any of the four new helpers, and authenticated callers can execute only the topic authorization helper.
- Existing private queue RLS metadata was preserved. No production business fixtures or manual business mutations were used for release verification.

## Backup and recovery

Ignored directory `output/production-backups/purchase-queue-20261218/` contains the complete pre-install `public,private,realtime` schema export (2,219,740 bytes), selected function definitions/security metadata, upgrade compatibility evidence and postflight comparisons. SHA-256 receipts are in `targeted-backup-manifest.json`.

This is a targeted DDL/security backup. A duplicate schema export exceeded its helper's time limit; the successful CLI export was retained. A bulk data dump was deliberately stopped after selecting the sufficient DDL recovery scope and is partial, excluded from the manifest, and not claimed as a complete data backup. The migration does not rewrite business data.

Rollback was rehearsed on the disposable Local project and restored function/command/receipt fingerprints. Revert the client first, then use `scripts/rollback-purchase-queue-1217.sql` or an equivalent forward recovery migration restoring the saved definitions. Preserve the installed migration history, queue commands, receipts, identity and numbering records. Do not reset or replace production business/Auth data.

## Practical limits and publication receipt

The original three-round measurements remain unchanged: ten ready bills improved 51.3%, five improved 23.5% and did not meet the proposed 50% target. Idle queue GETs decreased 83.3%; a reliable production-wide CPU reduction was not established. Local results do not certify production latency, OCR providers, native share sheets or physical printers.

Exact publication commit, CI/hosting links and final status are recorded in the codingDO Daily release handoff and ignored release artifacts after pushing. Read the detailed evidence in `docs/purchase-queue-20261217-verification.md` and the three scrutiny reports for the measurement and verification boundaries.
