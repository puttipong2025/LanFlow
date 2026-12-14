# Locked purchase correction release — 2026-12-14

User requested a direct push to `main` and `supabase db push`. The database was installed before publishing the matching web code so the new report/review/supplement RPCs exist when the application updates.

## Database

- Target: linked LanFlow project `psxwhhwjmolqperxrlzj`.
- Applied exactly eight migrations: `20261213010000` through `20261213017000`. No reset, seed, migration-history repair, Auth replacement, or production fixture writes.
- CLI pinned to `2.118.0`. The actual push used the production Postgres credential from the ignored environment file; credentials were not included in logs or Git.
- Postflight: latest version `20261213017000`, eight feature versions installed, all eleven reviewed new/wrapped function owners are `postgres`, correction results and settlements both remain empty immediately after migration.
- Anonymous calls to both new review/evidence RPCs return HTTP401 / SQL42501. Final `db push --dry-run` reports `upToDate:true` and no pending migrations.
- `supabase-schema.sql` was exported from the installed Cloud `public,private` schemas.

## Backup and compatibility

Backup files are ignored under `supabase/cloud-backups/20261214-locked-purchase-corrections/`. The schema backup is 2,059,434 bytes, SHA256 `2DC11C5C45B798E1D10CACC09E6BDEEE425A078B2DFEA0848913E75BD98EB2DA`; the data/history backup is 176,721,628 bytes, SHA256 `05548B5FDC62004084E87F991E23819C5A108588AFEAC485D2FB5E16C2A95152`. The data-only dump reports circular-FK ordering warnings; recovery must account for those constraints rather than blindly replaying table inserts into a live database.

The current Cloud schema was restored into a new disposable verification database without copying business rows. Applying the eight migrations as the `postgres` owner passed all206 feature assertions and export/report/approval/supplement/cancellation concurrency checks. An initial attempt applied new helpers as `supabase_admin` against `postgres`-owned legacy functions and reproduced an ownership mismatch in the test setup; matching the deployment owner resolved it. Cloud postflight independently verified the actual owners.

The pre/post inventory is retained in the ignored backup directory. Production users continued creating ordinary bills/entries during release, so raw business-row counts were not asserted to be unchanged. No new correction results/settlements were created by deployment or smoke checks. Auth/profile counts stayed59.

## Application gates

Before the dependency patch, `npm run verify` passed lint/typecheck/source/import/auth-outage,2,297 isolated tests (2existing skips), production build, offline manifest, service-worker and bundle checks. All56 browser UI smoke cases passed. First load was313.4/320KiB.

The release audit then identified direct Next.js advisories affecting15.5.28. Pin `next` and `eslint-config-next` to15.5.29; see `docs/dependency-security-review-2026-12-14.md` for primary references and the remaining build-only audit exceptions. There are still12 audit package records; this is not a clean audit. Cloud installation completed independently of this web-only patch.

The first post-patch UI run passed55 cases and failed one Telegram Escape-close assertion. The test waited only for the request to be observed, so Escape could arrive while the modal intentionally disabled closing during the pending action. Both focused Telegram cases passed on rerun; the test now awaits its action button becoming enabled before Escape. No Telegram production behavior changed. The final full UI run passed all56 cases; the adjusted test also passed its focused ESLint check.

Final `npm run verify` on Next.js15.5.29 passed lint/typecheck/source/import/auth-outage,2,297 isolated cases with2existing skips, production build,177 offline assets, service-worker integrity and bundle budget313.4/320KiB. The known Supabase middleware Edge warning remains non-fatal. No deployment credentials, auth state files, business data backups or temporary logs are staged in Git.

Local main Supabase was not reset because it contains an older migration baseline; database checks ran on disposable schema-only databases instead. An authenticated-role read-only Cloud smoke also confirmed the new review RPC returns null for an absent request without writing business data.

## Recovery boundary

Keep the database forward-compatible if web publication fails. Do not edit these eight migration files after this installation, reset Cloud, or delete individual settlement records. A correction is reversed through a new approved bill correction; a release defect requires a new forward migration. Schema backups and migration history are available before considering a targeted recovery.
