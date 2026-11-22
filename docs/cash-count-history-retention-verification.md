# Abandoned cash-count retention — verification, 2026-11-22

Implements ADR-0110 through the existing app history-retention worker. Only old
abandoned preparation rounds without any document or evidence may be deleted.
Real documents, submitted sessions, evidence and money/report state are protected.
This change does not promise Scheduler backlog or general database I/O recovery.

## Implementation and trace

- Migration: `20261122010000_abandoned_cash_count_retention.sql`.
- `HistoryRetentionSettings` → existing manager-only history-retention Route →
  existing overview/preview/request RPCs → existing every-minute app worker → new
  private maintenance/deletion helpers. Generic Route/types need no changes.
- The private view centralizes the deletion predicate used by preview, work
  discovery and the final DELETE. Cancellation ages from `ended_at`; expiry ages
  from `expires_at`, with the shared Bangkok calendar cutoff and latest policy.
- Maintenance separately discovers elapsed active sessions, even inside retention
  or with evidence. Closing a session is not counted as a deletion.
- Existing worker advisory lock → settings row → try branch advisory lock →
  session `FOR UPDATE SKIP LOCKED`. Dependencies are rechecked under the parent
  row lock. Real submission and evidence FK inserts serialize with deletion.
- A private singleton cursor visits at most the requested batch, skips contested
  branches/rows, wraps and retries. Each of the two selection windows is limited;
  final selection has explicit traversal ordering and a batch limit. Evidence
  blocked terminal sessions do not consume that window or keep `hasMore` true.
  No exact full count is added to the worker. Selecting candidates can still
  examine filtered rows; this is not a constant-cost claim for every data shape.
- Migration guards require both the preview row union and group-key insertion.
  A rollback-only probe changed the old row anchor while keeping the key anchor:
  installation correctly failed instead of showing a silent zero preview. The
  normal patch reproduced the already-tested runtime function hashes exactly.
- One expression index supports old/no-work cutoff lookups. A separate expiry
  index was removed after plans used the existing active-location index instead.
- One Thai group label/detail reuses existing preview, AlertDialog, confirmation
  and metadata polling. No setting, endpoint, upload service or cron is added.

## Local verification

The original local database was not reset or migrated. Its scoped before/after
counts and ordered row hashes matched: 336 sessions, 278 documents, 10 evidence
rows; ledger stayed at `20261112020000`. Tests use disposable project
`lanflow-retention-test`, API 56421 / database 56422.

- Reproduced the missing behavior before implementation: 8 of 14 initial SQL
  assertions failed. The final new SQL regression has 27 passing assertions.
- Matrix: Bangkok cutoff before/equal, actual expiry despite delayed discovery,
  1/15/365-day policies, recent/future active rounds, evidence-blocked closure,
  submitted sessions without documents, actual active/deleted documents, evidence
  cleanup then rediscovery, permissions, rollback/retry, one-row batches and a
  deletable row beyond 1,001 evidence-blocked rows.
- Four real multi-connection retention cases passed: contested branch with
  traversal progress, in-flight evidence FK insert, late OCR FK failure after
  deletion without orphan evidence, and a concurrent real submission surviving.
- Focused API/browser: 16 passed, including real cron after the initiating browser
  closes, nullable Scheduler counts, confirmation/focus, mobile, policy conflict,
  permission loss, retry identity, response errors and metadata-only polling.
  Desktop/mobile screenshots were visually checked.
- Fresh migration replay reached all 427 migrations and the final catalog. The
  Windows CLI exited without a completion receipt while restarting containers;
  catalog/health and subsequent tests verified the replayed database directly.
- Migration checker passed with 13 historical warnings; none belongs to the new
  migration. Public/private database function lint returned no issues. Linting
  pgTAP's extension schema separately reports session-dependent extension errors;
  these are not application function errors.
- Query-plan fixture: 20,003 sessions, rolled back. An empty old-round lookup used
  the new index: 0.046 ms / 1 shared block versus 6.125 ms / 385 blocks without
  it. Maintenance used the existing active-location index with or without the
  proposed expiry index. These are local measurements, not production forecasts.

Final combined gate and release receipts are recorded below.

## Experiment ledger and test environment limits

The first full SQL run found one stale assertion expecting 12 groups; the new
group makes 13. Updating that expectation produced 94 files / 2,429 assertions
passing. The first focused browser run had one 30-second timeout while the home
page was still loading; the unchanged case passed on the complete 16-test rerun.
No product timeout was increased to hide it.

Docker returned 502 during an additional disposable replay and its containers
restarted externally. Recovery was limited to the disposable test project; no
global Docker restart was issued. After recovery, Windows Supabase CLI 2.118.0
exited silently on `test db` despite a healthy database. The verification copy
invokes the same official `pg_prove:3.36` image directly, then runs the normal
database concurrency suite. Its ports/container allowlist are adapted solely
to the disposable project. Repository package scripts remain unchanged. CI
checks the committed scripts on Linux separately.

The first combined logic run also exposed two verification-copy differences:
remapping a mocked Rubber URL made its project guard reject it, and CRLF in an
archived hook broke an LF-based source assertion. Restoring the mocked fixture
from HEAD and normalizing that hook only in the disposable copy made all 13
focused cases pass. Product Rubber code and assertions were not changed.

## Release safety and recovery

Read-only Cloud inspection confirmed project `psxwhhwjmolqperxrlzj`, migration
`20261113050000`, policy 10 days, 67 deletable candidates and one elapsed active
round. There were 385 protected documents and 26 evidence rows. These are
snapshot observations, not hardcoded cleanup inputs. Dry-run listed only the new
migration. Both installed history cron jobs remain every minute and independent.

Before activation, a repeatable-read exported snapshot captured the candidate
list, protected row fingerprints, public/private/migration schema and the data
needed to recover the changed retention scope. Private archives remain ignored
under `output/production-backups/cash-retention-20261122`; no row data or credentials
are committed. Schema archive: 2,339,357 bytes, SHA-256
`98e71266468cae2ea4838680a8ddf0dde3cb014ff55f3f44302e5747f3ba9b4d`.
Data archive: 655,773 bytes, SHA-256
`9b93136a218aa756396be6a9f40c1696fe70e61d61eb1bda086872d23f04088d`.

A rollback-only restore rehearsal into temporary tables recovered 460 sessions,
385 documents, 26 evidence rows, one setting, 598 cleanup runs and 426 migration
rows. Restored document/evidence fingerprints matched the Cloud snapshot. One
initial rehearsal exposed extra Cloud migration-ledger metadata columns; the
rehearsal derives those staging columns from the archive before restoring them.
No persistent local or Cloud rows were restored during verification.

Compatibility/order: old generic clients accept the new group, but show its key
until the new label is deployed. The new client is also compatible with the old
12-group database. Deploy UI and verify its exact SHA first, then apply the sole
new migration. Existing cron can act immediately afterward; it does not wait for
the manual button. A rollback needs a forward SQL fix plus scoped archive
restoration where required; reverting web code cannot recover erased rows.

## Final gate and release receipts

The final combined `npm run verify:full` completed with exit 0 in the isolated
verification copy described above: 94 SQL files / 2,429 assertions, 44 database
concurrency tests, 110 Route tests, 1,563 isolated logic tests passed / 2 skipped,
then lint, typecheck, source-size/import/auth-outage checks, production build,
service-worker and bundle checks. Separate strict unused-symbol checking passed.
Initial route: 124.7 kB; first load: 310.4 kB against a 320.0 kB budget.

Scrutinize verdict: ship within ADR-0110 scope. Entry/RPC/worker, maintenance-only,
deletion, dependency races, policy, retry and permission boundaries were traced
and verified. Review fixes included explicit cursor-window ordering, rejecting a
partially patched preview and removing an unnecessary index. No new unused
TypeScript symbols remain.

Implementation commit `1b22b06017d3e31a1c3b890e7d4ffa1bf9a49983` was pushed to
main. GitHub Quality gates run `44981610737` passed both jobs using the committed
Linux scripts. Production Vercel deployment
`dpl_9iuwrN9fVgv8LpAabfarZaHzDiap` reached Ready; the public alias
`https://lan-flow-alpha.vercel.app` matched that deployment. HTTP smoke returned
login 200 and anonymous manager API 401.

The release worktree contained only these 12 owned files and the single new
migration, excluding concurrent Rubber evidence-review work in the shared
workspace. Cloud dry-run and apply both listed only
`20261122010000_abandoned_cash_count_retention.sql`. The migration was applied
after the implementation CI and web deployment checks.

At 10:47 Bangkok, the installed app cron completed in 272.508 ms. Scoped
verification found all original 67 eligible candidates deleted and the one
elapsed-active round closed with `ended_at = expires_at`. Remaining deletion
candidates and maintenance work were both zero. The cleanup receipt reported
`succeeded`, `deletedCounts.abandoned_cash_count_rounds = 67`, `hasMore = false`,
and no error. At 10:48, the next app cron succeeded in 49.267 ms; Scheduler cron
independently succeeded in 41.828 ms. No schedules were changed or workers
manually invoked to obtain these results.

All original 385 protected session fingerprints, 385 document fingerprints and
26 evidence fingerprints matched the consistent pre-rollout snapshot. The five
affected function definitions, view, index, RLS and denied browser privileges
matched the tested catalog. A read-only authenticated manager-role overview
returned 13 groups with policy 10 and zero eligible abandoned rounds. The first
post-migration transaction began before the cron tick and still saw the old
candidates; a later consistent observation verified completion. Recent cron
inspection uses a bounded primary-key runid window rather than a full timestamp
sort of scheduler history.

These receipts certify this retention scope. They do not certify zero global
database I/O pressure, an empty Scheduler backlog or physical disk reclamation.
