# Thai and Lao account phone support — 2026-12-16

## Behavior

Login, employee creation and phone changes offer Thai (+66) and Lao (+856)
selection. Selecting Laos turns local `02023123456` into `+8562023123456`.
Explicit international prefixes take precedence over the selection. Invalid
characters, an extra trunk zero after a country code and excessive lengths are
rejected rather than silently creating a different identity.

The shared phone normalizer is also used when verifying a current password.
New and changed Thai profile phones retain their local representation; Lao
profiles retain `+856`. Existing account rows are not rewritten. Explicit
international input previously accepted by provisioning remains compatible.

The database change extends the existing guarded mobile-phone update. UUID,
password and role remain intact. The existing generation/revocation and audit
updates run in the same transaction as the Auth phone change.

## Verification

- Focused isolated tests: 67 passed, including account provisioning, login country
  normalization, guarded phone changes, outage handling and browser approval.
- Chromium UI: `npx playwright test --config=playwright.ui-smoke.config.ts tests/phone-auth-ui.spec.ts`
  — 5 passed. Uses production login/hook and admin components with network
  boundaries replaced; covers Thai/Lao login, Lao local account creation,
  changing to a Lao phone and preselecting Laos on an existing account.
- PostgreSQL: `supabase/tests/thai_lao_auth_phone_test.sql` — 25 passed. Executed
  on `supabase_db_lanflow-rex-retention-test`, injecting the new migration after
  `begin;` and rolling back functions, fixtures and extension at the end.
  Covers ACL, Super Admin authorization, invalid/duplicate numbers, synchronized
  profiles, unchanged credentials, audit, generation, revoked old sessions,
  return to Thai and expiration of preparation.
- Real native Supabase Auth on the isolated local stack: created a temporary Lao
  mobile account, authenticated phone/password with the same UUID, signed out
  and deleted the temporary account. No SMS was sent.
- Complete `npm run verify`: exit 0. Lint, typecheck, source-size and import checks,
  Auth outage check, isolated tests (2,359 passed / 2 existing skips), production
  build, offline readiness manifest, service worker and bundle checks all passed.
  Initial first load: 314.1 kB / 320.0 kB budget.
- Post-test database check: phone-test UUIDs absent and original preparation
  function restored, confirming the SQL rehearsal was rolled back.

## Release boundary

Migration: `20261216010000_thai_lao_auth_phone.sql`. Apply it before releasing the
web change so the existing database phone guard accepts Lao mobile numbers.
This session did not apply it persistently to either the shared local database
or Cloud. No commit, push, production account change or deployment was performed.

Decision and vocabulary: [ADR 0138](adr/0138-preserve-country-in-thai-lao-auth-phone.md)
and the account-phone glossary in `CONTEXT.md`.

## Subsequent scrutiny

[Auth scrutiny ledger](thai-lao-auth-phone-scrutiny.md) records four reproduced and
fixed edge cases: ambiguous local-country inference, missing returned-UUID check
on self password change, collapsed phone-change failure statuses and an escaped
admin-client construction exception. Latest verification: focused 77 passed,
Chromium UI 6 passed, full verify exit 0 with 2,369 isolated passes / 2 existing
skips. The release boundary above is unchanged.

## Second scrutiny

[Round 2 ledger](thai-lao-auth-phone-scrutiny-round2.md) records two additional
fixes: Auth 429 is retryable rather than a credential failure, and phone-change
preparation expires by wall clock even within a transaction that started before
expiry. The pending migration now uses `clock_timestamp()` for its one-minute
TTL and expiry guard. Latest checks: focused 102 passed, SQL 26 passed with
rollback, full verify exit 0 with 2,381 isolated passes / 2 existing skips. No
persistent migration or deployment was performed.

## Third scrutiny

[Round 3 ledger](thai-lao-auth-phone-scrutiny-round3.md) records fixes to returned
Auth creation errors (duplicate phone 409; throttling/outage 503/Retry-After) and
returned Auth password-write outages (503 with outcome-verification guidance).
Rollback, diagnostic redaction and readable-copy controls pass. Latest focused
tests: 118 passed; full verify exit 0 with 2,393 isolated passes / 2 existing
skips, build/PWA/SW/bundle passed. No schema, persistent migration or deployment
change was performed in this round.

## Fourth scrutiny and repeat review

[Round 4 / repeat review](thai-lao-auth-phone-scrutiny-round4.md) records privileged
lookup errors no longer appearing as target-not-found, and cleanup of successful
temporary verification sessions before UUID rejection. Real isolated Auth
confirmed session cleanup. Latest full gate completed with exit 0: 2,403 isolated
passes / 2 existing skips, build/PWA/SW/bundle passed. The subsequent review reran
128 focused regressions with no new reproducible defect or production source
change. The pending migration/deployment boundary remains unchanged.

## Cloud migration release — 2026-12-16

The user authorized `push main` and `supabase db push`. The linked Production
project is `psxwhhwjmolqperxrlzj`. Supabase CLI 2.118.0 dry-run identified only
`20261216010000_thai_lao_auth_phone.sql`; apply completed successfully and the
independent post-apply dry-run returned up to date with no pending migrations.

Postflight confirmed both function bodies match the locally rehearsed migration,
owners are preserved, the existing Auth trigger is enabled, anon/authenticated
cannot call preparation and service_role retains access. Before/after hashes of
Auth identifiers/credentials, identity ownership, profiles, locations and
user-location assignments matched. Counts: 59 Auth users, 59 identities,
59 profiles, 35 locations and 256 assignments. No test user or SMS was created
on Cloud.

Function definitions/ACL restore SQL and comparison snapshots are stored in the
ignored backup directory `supabase/cloud-backups/phone-auth-2026-12-16T09-12-38-053Z`.
SHA-256 of `manifest.json`:
`1a882195649376422e56f304aaf043037237d58230bb4b44facf08ff66b2fb1c`.
This supersedes earlier local-only/migration-pending statements above. The web
commit and remote CI/deployment status are verified separately after push.
