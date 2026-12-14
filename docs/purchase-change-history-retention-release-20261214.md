# Purchase change history retention release — 2026-12-14

The user requested `main` publication and `supabase db push`. The database was installed before publishing the corresponding UI labels and Route authorization fix. This receipt covers the verified database installation and local web gates; the exact publication commit and terminal CI/deployment results belong to the GitHub commit checks and codingDO release entry.

## Cloud installation

- Target: linked LanFlow project `psxwhhwjmolqperxrlzj`.
- Supabase CLI `2.118.0` applied exactly `20261214020000_purchase_change_history_retention.sql`. Its SHA-256 is `e3bfd0575fcf7eddadf255f3bf909882fb315aa37ba72d1b8960a0f5bf0bc3ec`.
- Postflight latest version is `20261214020000`. A subsequent linked dry run returns `upToDate:true`, with no pending migrations, seeds or roles.
- Retention remains **10 days**. All six existing cron definitions and schedules are unchanged; no new job or setting was created.
- Eight reviewed function definitions and their `postgres` owners exactly match the restored-database rehearsal. The helper is inaccessible directly to anon, authenticated and service_role; authenticated cannot select the private view. Location backfill is valid.
- The preview has 15 groups, including `purchase_change_history`. An authenticated-role read-only transaction successfully read overview/status and returned null for an absent correction review. It rolled back without writing business rows.
- Fingerprints and counts of all 12 protected business tables, stable Auth identities, and pending purchase approvals match the consistent pre-release snapshot. The tables cover bills/items, income/expense, transfers/items/slips, report batches/items, exports/items, profiles and locations.
- There were zero correction/cancellation result rows in the snapshot. This release does not claim a live-data expiry/replay exercise; those paths are verified by the isolated SQL, concurrency and report tests in the [implementation ledger](purchase-change-history-retention-verification.md).

## Backup and recovery rehearsal

Ignored operational artifacts are under `output/release-purchase-history-20261214/`; they are excluded from Git and vault content. Both backups use the same exported repeatable-read snapshot:

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `pre-schema.sql` | 2744865 | `90ab600ac22f501643f39e7b223ae2c288bf23e8406b137443a8a161c1837eb7` |
| `pre-data.dump` | 40777843 | `3a8c15ce22ffdca7a23934cccd3cd7cb2104c993904b1003d8e1289d88d4bbaf` |

Restored schema and the custom data-only archive into a uniquely named disposable database. Restoration used disabled triggers for circular foreign keys; it did not write to an existing Local or Cloud business database. Business/Auth/pending fingerprints matched before migration and remained unchanged after it. The migration ran as `postgres`, and the private ACL and all eight function bodies were checked. Empty cron metadata tables provided the test preview interface without a scheduler or jobs. The disposable database was dropped in the runner's finally block.

The first rehearsal restored successfully but could not replace a public function as `postgres`: the disposable database was owned by `supabase_admin`, so the implicit `pg_database_owner` public schema did not permit creation by postgres. Recreated only that disposable database with owner `postgres`; the identical migration and restored data then passed. No production grant or migration change was needed.

Compaction can run through the existing cron immediately after installation. Increasing retention or reverting the client does not recover removed details. Use a forward fix preserving replay/location/business fields. If recovery is needed, restore to an isolated database and recover only the required expired details after reconciling concurrent changes; never roll back live financial tables wholesale. These backups are a release recovery artifact, not an application history archive.

## Application verification and publication scope

Immediately before installation, `npm run verify` passed lint, typecheck, source/import guards, auth-outage checks, **2327 isolated cases** with two existing skips, production build, offline manifest/service-worker integrity and bundle budget **313.4/320 KiB**. All **68 browser UI smoke cases** passed. The full fresh-database acceptance earlier passed **3735 SQL assertions across 123 files**, with additional focused retention/business concurrency and Route/PDF coverage documented in the ledger.

Only the purchase-change retention implementation, related tests, ADR 0136 and its documentation are included in this release. The paused Singapore region-migration plan and ADR 0137 are excluded. Local main Supabase was not reset, seeded, repaired or upgraded by this release.
