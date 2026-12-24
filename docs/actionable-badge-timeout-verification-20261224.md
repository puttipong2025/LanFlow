# Actionable badge timeout verification — 2026-12-24

Goal: reduce badge query work while preserving every existing count, permission, product scope and client refresh behavior.

## Scope and reproduction

Base commit: `26518d18`. The smallest candidate is an index; query rewrites require measured failure of that candidate. No client or UI change is planned.

Production metadata was read in a read-only transaction, with an 8s statement timeout. Latest migration was `20261224020000`, PostgreSQL 17.6/aarch64, authenticated and authenticator timeouts 8s. The queue helper and its correlated current-work exclusion match the repository migration chain. Existing `rubber_queue_due` covers queued/retry_wait/paused, excluding correction_required; no index covers all `state <> 'done'` work. Function definitions, owners, ACLs and settings are retained in ignored `output/actionable-badge-1224/cloud-before.json`.

Dedicated local database: `supabase_db_lanflow-badge-1224`, loopback port 59622. Created from all repository migrations, with an empty seed followed by synthetic fixtures. No cloud credentials are used by the benchmark. Its connection and destructive fixture operations are fixed to that dedicated port. Existing local databases are untouched.

Reproduce from the repository root with `pwsh -File scripts/start-actionable-badge-benchmark.ps1`, `node scripts/measure-actionable-badges.mjs baseline --postgres-cold`, then `node scripts/measure-actionable-badges.mjs index --postgres-cold`. This intentionally replaces synthetic fixtures only in the dedicated container, verified against its port mapping before any write. Each mode measures identical done/pending sizes 30k/0, 100k/100 and 30k/1,000 across six branches and three products, with relational unpriced bills and pending approvals. Each fixture has three warmups, 30 single-reader samples and 32 samples in groups of four readers. Each sample records failure codes as well as successful timing. PostgreSQL is restarted per fixture; OS caches remain. `--cold-only` separately rechecks readiness and first-read timing without repeating warm runs. Run `node scripts/check-actionable-badge-concurrency.mjs` after the index variant. Raw JSON plans, samples, machine, PostgreSQL and planner settings are in ignored `output/actionable-badge-1224/`. A baseline run removes the candidate index locally; rerun the index variant before concurrency tests.

## Debug experiment ledger

| Run | Change / observation | What it establishes |
| --- | --- | --- |
| Setup 1 | Fixture used nonexistent item column `weight`; PostgreSQL 42703 before measurement | Harness error; use actual `net_weight` schema, no application finding |
| Setup 2 | Queue TRUNCATE rejected by execution FK (0A000) before measurement | Disposable fixture must include dependent queue execution table; use CASCADE only in dedicated local database |
| Baseline 30k/0 | RPC p50 452.686 ms, p95 493.832 ms, max 517.414 ms; four-reader p95 612.317 ms, max 616.882 ms, zero failures | Reproducible query work with zero pending jobs; incident timeout itself not reproduced by this observation |
| Baseline 100k/100 | Single p95 583.770 ms; four-reader p95 737.886 ms; zero failures | Queue node discarded 100,000 done rows; current-work helper ran 100 times |
| Baseline 30k/1,000 | Single p95 1,339.642 ms; four-reader p95 1,627.185 ms; zero failures | Queue node discarded 30,100 rows (30k done, 100 duplicates); current-work helper ran 1,000 times |
| Index-only initial | Single p95 616.873 / 654.537 / 1,466.641 ms; four-reader p95 671.739 / 654.254 / 1,597.973 ms; zero failures | Normal/stress gates pass, but no demonstrated reduction in end-to-end latency; do not claim an incident cure |
| Index actual plan | Queue buffers 12,812→1 (30k/0), 48,876→6,084 (100k/100), 74,352→60,143 (30k/1,000); no done-history filtering | Confirms eliminated history work; repeated current-work helper remains, but does not fail the stated gate |
| SQL fixture setup | CASE expression needed explicit app_role enum cast; 42804 before assertions; corrected harness | No application regression; 16 business/authorization assertions subsequently pass |
| Independent sessions | Six snapshot/permission checks pass, with committed job completion and branch-access revocation | Existing inflight snapshot retained; next request sees updated state/permissions |
| Write/lock experiment | 40 admissions × five states: 424.995 ms without index, 400.102 ms with index; two writers 453.323 ms; contested CREATE INDEX stops with 55P03 and leaves no partial index | No measured write regression in this small experiment; bounded lock acquisition verified |
| Cold harness readiness | First post-restart attempts failed before server readiness; three warmups then 30/32 successful warm samples remained recorded | Rejected startup samples as cold evidence; added pg_isready barrier and reran six cold fixture variants successfully |
| SQL runner discovery | First full SQL invocation reported NOTESTS because isolated workdir had no tests junction | No tests counted as passed; linked the repository tests and restarted the complete suite |
| Standard-seed regression fixture | New SQL test attempted a second super_admin and hit profiles_only_one_super_admin | Reuse the existing seeded super_admin with a transactional branch assignment; all 17 assertions pass against the standard seed without altering any existing profile |

SQL execution-plan internals cannot be stepped with the available JavaScript debugger. After the baseline, source and actual nested helper plans will be traced. Candidate axes: done-history cardinality, pending cardinality, partial index, repeated current-work calls, JIT and lock contention. Hold all other settings fixed when comparing each candidate. Ranked hypotheses: (1) done-history scan, (2) per-job current-work calls, (3) expensive upstream helper/JIT, (4) contention. A zero-pending control and the index-only candidate test the first hypothesis before accepting a rewrite.

## Results

Index-only is the smallest change that passes the normal latency and stress timeout gates and removes the history scan. Phase 3 decision: **no query rewrite**. Conditional rewrite implementation/comparison tasks are N/A; current-work helper repetition is intentionally retained. Initial index build took 12.351 ms on 31,000 queue rows and its size was 16,384 bytes. These numbers are local, not a prediction of production lock/build duration.

The migration `20261224030000_actionable_badge_pending_index.sql` only adds `(location_id, product_type) WHERE state <> 'done'`. The DO statement supplies a transaction boundary for `set_config(..., true)` and ordinary CREATE INDEX, compatible with transactional migration runners. A 2s local lock timeout bounds lock acquisition without changing role/global timeouts. No function, grant, table data, worker, API or frontend is changed. Any lock failure must stop release and be retried in a quieter window.

## Repeat, cache protocol and limitations

The first restart experiment exposed a harness error: it sent the first query before PostgreSQL was ready (57P03), so those first samples are retained as failed startup attempts, not cold timings. Warm samples after readiness remain recorded. The harness now explicitly waits for `pg_isready`; `--postgres-cold --cold-only` reran all fixtures successfully before and after the actual migration DDL. PostgreSQL shared buffers were cold; the operating-system cache was retained. A disk-cold claim would be unsupported.

| done / pending | Baseline warm single p95 / max ms | Index warm single p95 / max ms | Baseline four readers p95 / max ms | Index four readers p95 / max ms | PostgreSQL-cold baseline → index ms |
| --- | --- | --- | --- | --- | --- |
| 30k / 0 | 478.411 / 534.109 | 489.233 / 502.554 | 568.241 / 578.363 | 583.521 / 589.113 | 873.699 → 667.294 |
| 100k / 100 | 608.611 / 672.852 | 579.671 / 601.066 | 712.154 / 712.414 | 679.295 / 712.873 | 978.387 → 977.607 |
| 30k / 1,000 | 1377.609 / 1391.527 | 2072.381 / 2473.981 | 1803.220 / 1816.015 | 2854.859 / 2888.863 | 1893.801 → 1865.406 |

Each warm row is 30 single plus 32 concurrent samples, with no failures (186 per variant). All normal fixtures meet p95 ≤1s/max <2s and stress fixtures remain below the 8s timeout. Counts match a separate JavaScript oracle constructed from fixture identities/business rules, rather than merely comparing the old query to itself. Normal and cold differences are small and variable; the stress repeat was slower with the index while still passing its acceptance gate. The supported benefit is avoiding done-history work, **not a demonstrated full-RPC latency improvement**. Index-only is retained per the plan's explicit gate, rather than expanding the task to rewrite a helper that remains within the acceptance limit.

Host: Intel i7-8750H, 12 logical CPUs, 34,163,400,704 bytes RAM; PostgreSQL 17.6/x86_64 in Docker. shared_buffers 16,384 × 8 KiB, work_mem 4096 KiB, JIT on/threshold 100000, parallel workers per gather 2, plan cache auto. Production is aarch64 with different data/load; no synthetic load or EXPLAIN ANALYZE was sent there. Timings are server EXPLAIN execution timings, not HTTP gateway latency. Post-run session snapshots had no lock waits; an independently held writer was separately used to prove bounded index lock failure. These observations do not exclude production contention or explain every incident tail.

The second write/concurrency run passed all six snapshot checks again: 1,031.222 ms without index, 1,030.981 ms with index, two writers 879.127 ms. These are direct queue writes plus the real broadcast trigger; they do not measure the entire HTTP admission/worker pipeline.

The actual forward migration has now been applied by a fresh Supabase CLI reset from all migrations plus the standard repository seed. Release gates are in progress. No production performance improvement or incident resolution is claimed.

## Pre-release observations and recovery

Read-only production gateway window `2026-12-24T08:12:10.976Z`–`08:42:10.976Z`: 128 badge requests, all HTTP 200, upstream p50 206 ms/p95 621 ms/max 2,648 ms; no SQLSTATE 57014 records in the queried database window. This is before installing this migration and does not prove an improvement. Log queries return only badge timing/status and aggregate SQLSTATE counts, no customer rows. The monitor uses the [Management API logs endpoint](https://supabase.com/docs/reference/api/v1-get-project-logs) and [documented source/attribute syntax](https://supabase.com/docs/guides/observability/advanced-log-filtering); historical pg_stat_statements averages are not substituted for a time window.

Cloud preflight confirmed project `psxwhhwjmolqperxrlzj` and dry-run listed only `20261224030000_actionable_badge_pending_index.sql`. Read-back-verified backups in ignored `output/actionable-badge-1224/release/`: schema-before.sql 2,489,765 bytes/SHA-256 `73c9576da0586de7204cb1882df7f238050a431ebc612f9a085e65aa87b997a6`, all eight function/security fingerprints, and a scoped recovery script. Recovery requires inspecting dependencies, then a forward migration dropping only `private.rubber_queue_actionable` with bounded lock acquisition. Do not restore a whole schema, rewrite migration history, remove queue data or raise the global timeout. No business data backup is needed for this index-only DDL; the schema backup is not a backup of business rows.

## Scrutinize trace

The smaller alternative is the existing query plus one partial index; it meets the plan's gate, so retain it. Migration → queue predicate (`state <> 'done'`) → the existing product/branch/permission and duplicate exclusions in `20261029013000_rubber_queue_branch_badges.sql`, amended by product and scoped-approver migrations → unchanged `get_actionable_badge_counts_before_rex_payment()` → public RPC wrapper in `20261201110200_rex_payment_read_and_lock_hardening.sql`. An index changes the access path and adds index-maintenance cost; it does not replace SECURITY DEFINER semantics or filter rows itself. All five persisted states are exercised, including transitions into/out of correction_required and done.

Client trace: `src/components/LanFlowApp.tsx:410` → `src/hooks/useActionableBadges.ts:18` owner-scoped query/session assertion/abort signals → unchanged RPC and payroll settings → `src/lib/actionable-badge-counts.ts:10` strict parse → branch totals and `src/components/lanflow/NavigationTabs.tsx:37`. Focus/reconnect always refresh, cutoff calculation in `src/lib/time-tracking/payroll-cutoff-refresh.ts:36` and stale/error hiding in `useActionableBadges.ts:56` are unchanged. The 50 targeted tests exercise actual production query options/parser and boundaries; 13 real component browser tests include mutation refresh, hidden-tab return and error display. These UI tests stub transport and do not prove production networking; actual SQL tests and the read-only gateway window cover the other layers.

Harness review found and corrected the readiness barrier, missing tests discovery, seeded super-admin reuse and pre-write container identity verification. No production-code finding remains in this index-only change. The biggest unresolved limitation is production tail latency, not counts or UI design.

## Release gates

- `npm run deploy:check`: passed, isolated 2,938 passed/2 existing skips, lint/typecheck/source-size/import checks/auth-outage/build/offline manifest/service worker/bundle. First load 318.1/323.0 kB, 197 offline assets. TypeScript ran before the production build, never concurrently with it.
- Targeted owner cache/parser/poll/cutoff tests: 50 passed. Real payroll/badge UI component browser tests: 13 passed.
- Fresh CLI migration reset: passed. Focused SQL command: five files/185 assertions passed, including all 17 new regression assertions against the standard seed. The broad command completed all 143 existing files/4,276 assertions successfully, but its initial copy of the new test had aborted after its first assertion on the duplicate-super-admin fixture and therefore the command returned FAIL/No plan. After correcting only that fixture, the five-file rerun passed. This is 4,293 verified assertions across the old suite plus the corrected new file, not a claim that the original broad invocation returned PASS. The clean CI run must still be checked.
- Independent snapshot/permission/writer/lock checks: passed twice. Scoped ESLint and syntax checks for the new JavaScript harnesses: passed.
- Vault atomic writes have SHA-256 receipts and the new note has a Core Brain backlink. Read-only memory audit scans 140 notes with no finding referring to the new note; unrelated pre-existing metadata/link warnings were left unchanged.

Verdict: **ship**, with the smallest measured access-path change and unchanged SQL/client semantics. Production latency and the scheduled observation windows remain separate acceptance evidence.
