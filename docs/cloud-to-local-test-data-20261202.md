# Production business data refreshed into Local — 2026-12-02

The user requested current Production data in the application Local database for manual testing. Source project `psxwhhwjmolqperxrlzj` was read only. Target was explicitly `supabase_db_webapp` / database `postgres`; the application uses `http://127.0.0.1:55421`. No Cloud write, migration, reset, login, commit, push or deployment was performed.

## Scope and proof

- Read-only exporter: `scripts/pull-cloud-business-test-snapshot.mjs`, one repeatable-read exported snapshot shared by dump, sanitized profiles, Auth-ID extraction, counts and migration inventory. Source latest migration: `20261201110900`. Inventory: 123 public/private tables / 376,464 rows; this source inventory includes security tables deliberately excluded from copying.
- All export SHA-256/byte receipts passed. Source `business.dump`: 35,760,710 bytes, SHA-256 `f219f2bac9f453ab355d4c81a12f965b8c77078efb502495c5da19ea99a8a844`.
- Before Local mutation, saved a custom backup of public/private/Auth/Storage metadata/migration schemas and checked its archive index. Backup: `output/local-data-refresh-20261202/local-before-refresh.dump`, 22,863,587 bytes, SHA-256 `7e6acac3bdd45ccb1977077966d3019eea3913d177c4f50756067d36b95ff1e4`. Cron and migration ledgers were captured separately. Archives and raw data remain ignored/private.
- Restored into a separate database with the current Local schema first. Compared source table counts and canonical row hashes over the original COPY columns; generated/new product columns retain their Local definitions/defaults. All 219 current public/private FK relationships had zero violations.
- Replaced public/private business data in one transaction, without resetting or replacing schema. Preserved the seven Local browser/SMS security tables and existing Local Auth users, identities, sessions and passwords. Profile password fields came only from the saved Local values; Production profile password fields, passwords and sessions were not copied. Missing referenced Auth IDs received inert placeholders, not usable Production credentials.
- Inside the replacement transaction, all 116 copied business-table fingerprints matched the validated staging source before notification safety overrides. Afterward, 115 remain identical; the notification settings row is deliberately disabled and remote integration secret references cleared. Cassava's unconfigured settings row and two catalog entries were restored as explicit Local-only metadata.
- The first main transaction encountered a removed `evidence_enabled` notification column from an obsolete restore recipe and rolled back completely. Corrected the script for the current notification schema; the successful transaction and postchecks are in `output/local-data-refresh-20261202/import-receipt.json`.
- Local migration history remained byte-for-byte equal to its pre-import JSON proof, including all 13 cassava forwards. No repository seed was run against application Local.

## Data available for manual testing

| Data | Local rows |
| --- | ---: |
| Original purchase bills | 47,479 |
| Exports | 594 |
| Income/expense | 3,173 |
| Cash counts | 460 |
| Profiles | 59 |
| Locations | 34 |

Cassava remains unconfigured with zero bills; actual commodity values are still an operator setup step. At the time of the business refresh, preserving Auth did not create usable login credentials for newly copied profiles. The authorized credential synchronization below supersedes that login state.

## Local login passwords synchronized — 2026-12-03

At the user's explicit request, Local now accepts the same phone numbers and passwords as Production for all **59 matching profiles**. This is a point-in-time copy; later Production password changes do not automatically propagate. Production was queried inside read-only transactions and was not modified.

Before the change, a Local Auth/profile/browser-security custom archive was created and validated with `pg_restore --list`. The archive and checksum receipt are in ignored `output/local-auth-production-passwords-20261203/`; they contain sensitive Local Auth data and must remain private.

Only matching Local Auth password hashes, confirmed phones, phone identities and required login metadata were synchronized. Production plaintext password copies, sessions and refresh tokens were not imported. Extra Local Auth test users were retained. The Local transaction used the table owner-capable `supabase_admin` connection; it disabled only `guard_lanflow_phone_change` while initializing existing placeholders, then restored that trigger before commit. Password-change browser revocation remained enabled.

Verification compared all **59 password hashes, phones and identities** against a fresh read-only source query. Local password login, authenticated user lookup and the web app's `/api/auth/me` each returned **HTTP 200**. Both Auth triggers are enabled. Hashes and counts of **121 public/private business tables** matched before and after; the two browser/account-security tables affected by normal password revocation were intentionally excluded. No application source change or database migration was required.

The application is available at `http://127.0.0.1:3000/login`, using the Local Supabase API on port 55421. Verification receipts are `credential-receipt.json`, `sync-receipt.json`, `business-before.json` and `business-after.json` in the ignored output directory above. Automated tests that replace Auth fixtures must continue to use disposable databases.

## Local runtime

Rebuilt the 34 active branch Dashboard snapshots using the current calculation, so the cassava metrics are present. This intentionally changes derived snapshots after source verification. All 17,631 imported queue jobs were already `done`; no unfinished Production commands were replayed during preparation.

Enabled only the existing Local `rubber-central-queue` and `dashboard-read-model-refresh` jobs to support manual sync/dashboard testing. Retention, price auto-reset, scheduler-history cleanup and Telegram delivery remain disabled. These are Local testing settings, not a change to Cloud or the original backup's cron state.

Read-only authenticated-role smoke passed for product capabilities and both product group scopes. Capability version is 1; rubber has 13 price groups, cassava has none and is not ready until configured. Local login HTTP200 and anonymous `/api/auth/me` HTTP401 passed. The development server runs at `http://127.0.0.1:3000`.

Storage object bytes were not downloaded; this refresh covers database business data. Original backup and validated source snapshot are the recovery sources. Broad mutation/maintenance tests were not run against the imported real data. Use disposable databases for automated acceptance.

Subsequent business/route scrutiny applied forward `20261202140000_purchase_product_queue_receipts` on Local only. Round 2 additionally applied `20261202150000_purchase_product_unused_control_variable`, removing one unused declaration without changing behavior. Fresh archives were validated, and all 146 public/private/Auth table hashes matched before and after each function-only migration. All 47,479 rubber bills remain; cassava is still empty/unconfigured. Current history therefore has fifteen product forwards; the import-time thirteen-migration proof above remains historical evidence. See [the first scrutiny ledger](cassava-scrutiny-20261202.md) and [round 2](cassava-scrutiny-round2-20261202.md).
