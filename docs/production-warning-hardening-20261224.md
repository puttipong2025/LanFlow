# Production warning hardening — 2026-12-24

The HIBP enablement below is historical. On 2026-12-26 the user approved simple passwords for all Thai/Lao employee accounts; [ADR 0152](adr/0152-allow-simple-passwords-for-thai-and-lao-accounts.md) records the applied replacement policy of eight-character minimum, no required character classes and HIBP disabled.

This release addresses Daily `2026-12-24 4`. It keeps the receipt/queue changes and the badge index from the earlier releases. UI layout, refresh frequency, business mutations and the global statement timeout are unchanged.

## Changes and contract

- Migration `20261224040000_harden_report_rpc_and_function_paths.sql` revokes PUBLIC/anon execute only on `get_purchase_report_transfer_evidence(uuid)`, retaining authenticated/service callers and its existing report-management guard. Three existing invoker functions receive an empty search path; table references in their bodies are qualified and built-ins resolve through pg_catalog. Signatures, owners and security modes are retained.
- Migration `20261224050000_remove_duplicate_primary_bank_index.sql` keeps `idx_customer_bank_accounts_primary` and removes its duplicate. It checks uniqueness, validity, keys, classes, collation, ordering, predicate and constraint dependency first. DDL uses a three-second lock timeout.
- Migration `20261224060000_preserve_rls_with_single_read_policies.sql` combines permissive SELECT conditions with their original OR on 13 tables. Existing ALL policies are split into INSERT/UPDATE/DELETE with the original predicates before creating the combined SELECT policy; restrictive SMS gates are retained. Twelve SELECT policies use `(select auth.uid())` instead of reevaluating the stable identity for each row. Per-row permission functions remain per-row.
- The reviewed `unrs-resolver@1.12.2` postinstall delegates to napi-postinstall to locate/install the exact platform binding. Only this version receives an allowScripts approval. There is no dependency upgrade or allow-all.
- Vercel install/build commands remove only `npm_config_cache_dir` / `NPM_CONFIG_CACHE_DIR`, then run the existing npm ci and deploy:check gates. The unsupported setting is absent from repository and project-level env listings; a provider report documents the same injected setting. No other runtime/cache environment variable is removed.
- Weak-password responses use an actionable Thai message in the existing errorMessage field. Employee creation maps the explicit `weak_password` code to 422 instead of generic 500. Self/admin password changes retain their existing 400 response and audit/copy-clearing behavior. Unexpected errors and uncertain writes keep their previous handling.

## Reproduction and verification

- Before metadata changes the new pgTAP file failed 19 of its initial 24 checks. After local changes the file passed; expanded behavior coverage verifies same/different location trigger updates, Bangkok partial-day calculations, report reads by an assigned administrator, denial for another branch/inactive user/missing report and anonymous execute denial.
- Full seeded SQL suite in the dedicated `supabase_db_lanflow-warnings-1224` / port59522 passed **145 files / 4,324 assertions**. This includes 31 new assertions. Cloud credentials are never passed to these fixtures.
- Local policy predicate comparison checked **780 cases** across 13 tables, all commands including UPDATE checks, four active/role/manager personas and three row scopes. These are synthetic expression checks, not an exhaustive proof over all possible data; the full SQL suite separately exercises real RLS.
- Independent bank inserts against the retained unique index produced one commit and one 23505 rejection. A transaction-only recovery rehearsal restored the prior function configurations, policies and duplicate index and then rolled back, leaving the candidate installed.
- The local user-location predicate benchmark used 2,000 synthetic rows, five measured runs following warmup. It confirms an InitPlan after the change. Timings are a small predicate experiment rather than a production/full-RLS performance guarantee.
- Local GoTrue v2.197.0 and **v2.200.0 (matching Cloud)** with HIBP enabled rejected a known breached password with 422/weak_password, allowed a strong phone account and a successful phone login, and rejected a weak password change. Admin reset tests on the first version rejected a weak reset and accepted a strong reset followed by login. No production account is created or password changed for these tests.
- The employee-create regression initially reproduced 500 instead of 422. After the targeted fix 44 related auth/response tests passed; the later 36-test run also verifies self-change weak-password messaging and preserves the clear-readable-copy behavior on a rejected update.
- Ten relevant browser UI cases passed. Full deploy:check and Cloud release status must be read from their final results; earlier in-progress logs are not acceptance evidence.

## Gateway diagnosis

A new 24-hour read-only window still contains only the previously captured gateway incidents. The old plain-text 502s have origin_time 3–14ms and no captured upstream failure body. The old JSON 500 has `PostgREST; error=57014` and an eight-second SQL timeout. Request IDs/trace IDs are retained in ignored evidence, not customer payloads. Their shared timing does not prove connection reset or keep-alive as the root cause.

The app transport only retries the explicit refresh-token conflict; it does not retry all RPC writes. No generic gateway retry is introduced. Provider packet `output/warnings-1224/gateway-5xx.json` is prepared for investigation and is not sent externally. If no new failures occur, that does not prove the issue permanently fixed.

Warp messages remain a separate upstream logging issue under normal successful HTTP behavior. Do not suppress SQLSTATE or HTTP failures while filtering noise.

## Infrastructure decision

The read-only upgrade eligibility endpoint reports current `supabase-postgres-17.6.1.127`, eligible target `17.12.0.012`, no validation blockers and estimated duration **one hour**. Health was ACTIVE_HEALTHY for all six services. Upgrade is **deferred maintenance**, not part of the hardening hotfix: no present request outage is proven, the gateway transport cause remains unconfirmed, and a one-hour production interruption is not justified solely to quiet Warp logs. No restart, downgrade, compute/plan change or upgrade is executed.

Before a future upgrade, rehearse compatibility and restoration on staging, verify extensions/cron/realtime/pooler/Auth/RPC and PWA recovery, agree the downtime window, preserve accepted commands/receipts and use the provider-supported recovery path. A version downgrade is not assumed to exist. The conditional upgrade tasks remain deferred in the Daily checklist.

## Auth configuration and release order

The organization is Pro and currently supports leaked-password protection. Back up the selected configuration value. Deploy compatible weak-password responses before enabling `password_hibp_enabled`. Patch only this setting and reread it; do not rotate accounts or change subscription. The local enabled/disabled comparison and existing account flows are acceptance evidence, not a reason to test real users' passwords on Cloud.

Cloud migrations are additive metadata changes, compatible with the currently deployed web; apply only after local gates, migration dry run, verified schema/target metadata backup and dependency checks. Keep commits for database hardening separate from web/config behavior. Postflight must inspect grants, policies, index validity, warning categories and service health. Retain the legitimate authenticated SECURITY DEFINER RPC permissions.

## Backup and recovery

Ignored `output/warnings-1224/` contains preflight JSON, targeted metadata, a schema-only dump, hash manifest and a recovery rehearsal. There is no business-data export in this change. Rehearsal statements end in ROLLBACK by design. Review the deployed state before creating a forward recovery migration. Restoring anonymous execute merely to restore a warning count is not an appropriate rollback. Keep at least one valid equivalent unique index at every step. Do not clear browser storage or business queues.

## References

- [Supabase password protection](https://supabase.com/docs/guides/auth/password-security)
- [Supabase upgrade process](https://supabase.com/docs/guides/platform/upgrading)
- [Warp logging issue](https://supabase.com/kb/troubleshooting/postgrest-error-warp-server-error-thread-killed-by-timeout-manager-e6e9b1)
- [npm script policy](https://docs.npmjs.com/cli/commands/npm-install-scripts/)
- [Provider cache-dir report](https://community.vercel.com/t/npm-warn-unknown-env-config-cache-dir-caused-by-vercel-build-environment/51678)

Local predicate median: before 2738.1ms, after 1846.8ms. Database/machine load was shared with local verification; no claim of production throughput follows.
