# Purchase queue Local verification — 17–18 December 2026

The subsequent Business Logic/Route review and its regression results are recorded in [the 18 December scrutiny report](purchase-queue-business-route-scrutiny-20261218.md). The timing measurements below describe the original measured candidate; the follow-up only isolates optional post-commit background registration failures.

The accepted scope is ADR 0139–0141 and the checklist in codingDO `10_Daily/2026-12-17 2.md`. Work was developed on the existing checkout while preserving unrelated dashboard/auth changes. Tests use the disposable project `lanflow-queue-1217-local` at API 57461 / database 57462. The ordinary Local project and Cloud business data were not modified.

## Behavior and boundaries

- Up to four independent manual device-numbered weighing creates can upload together. Thai weighing types and valid legacy/normal mode metadata from the actual form are supported. Shared bases, edits/deletes/manager commands, OCR, FSC premium pricing, currency-payment envelopes, stock and debt remain ordered. Commands keep their original immutable identity on retry.
- Overlapping `/api/auth/me` probes share a request for the same owner and background mode. A subsequent probe reads again. The coordinator invokes legacy uploaders only when their own work exists.
- The immediate server worker retains one PostgreSQL connection per instance and one executing transaction, with at most three waiting requests. Each attempt installs its existing two-second statement deadline and 250 ms lock deadline. A queued admission also schedules a bounded post-response drain, preventing the last independent job from waiting for Cron after another command used its immediate attempt.
- Only a protected create admitted before the overdue-lock boundary can bypass that overdue lock. The movement trigger rechecks the same exception. Actual cash counting always blocks movement. Cash pauses use 15-minute recovery. Unlock/count completion/cancellation makes work due and schedules a bounded server drain.
- A visible branch/product subscribes to private Supabase Broadcast. A signal causes authenticated API reads and scoped owner receipt recovery. It never confirms a bill by itself. Hidden views unsubscribe and reread on resume. Recovery is 60 seconds while subscribed and 10 seconds when disconnected.

## Comparable measurements

The control checkout preserves the existing uncommitted queue UI fixes while restoring the prior uploader, immediate helper and authentication probes. Control and candidate use the same isolated database and 30-second fallback schedule. The notification producer is installed for both browser comparisons. The SQL-only before/after matrix separately measures producer overhead.

Ready batches contain frozen proposals derived from a real form submission and valid device registration. They are inserted into native IndexedDB while offline, then measured from reconnect through exact committed receipts, native outbox acknowledgement and visible rows. Form filling and the seed bill are outside that interval. Each size has three rounds. P95 is the maximum of three samples and is descriptive, not a production tail estimate.

| Ready bills | Control median | Candidate median | Improvement | Work-window API requests, control/candidate |
|---|---|---|---|---|
| 1 | 2.040 s | 1.413 s | 30.8% | 62 / 51 |
| 5 | 3.771 s | 2.886 s | 23.5% | 99 / 98 |
| 10 | 6.443 s | 3.139 s | 51.3% | 148 / 141 |

Counts aggregate three rounds. Corresponding account probes fell from 20/45/75 to 9/20/30. The proposed 50% batch target is met for ten bills and is not met for five. No failed sample was removed to improve these numbers.

Real online one-bill form submissions took 3.369 / 1.371 / 1.039 seconds from save click through confirmation. The first dev-start sample remains included. Local feedback took 1.772 / 0.203 / 0.159 seconds respectively. A tablet-sized observer received a committed bill in approximately 0.6–0.8 seconds in the Realtime integration runs. The polling control took approximately five seconds depending on its phase.

Artifacts are ignored `output/purchase-queue-1217-{control-ready,candidate-final,online-final,summary}.json`. Reproduce with `scripts/run-purchase-queue-isolated.mjs`, `RUBBER_READY_BATCH=1` for ready batches, and `scripts/summarize-purchase-queue-1217.mjs`. Local measurements exclude real Internet latency, OCR upload/provider execution, native share sheets and physical printers.

Paired 60-second idle windows reduced selected-queue GETs from six to one (83.3%). Whole-database CPU was 913.734 / 902.589 ms and commits were 173 / 171 for control/candidate. These differences are too small to establish a reliable CPU improvement. The first accounting pair (924.332 / 943.989 ms) is retained; it included an intentionally denied channel still retrying. Removing that test channel fixed the measurement setup. Background jobs and Realtime service work are included in these counters. Lower API traffic is verified; a production-wide resource reduction is not certified.

The private channel and authorization policy follow [Supabase Broadcast](https://supabase.com/docs/guides/realtime/broadcast) and [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization). Messages remain hints, and current API access checks determine which data can be read.

## Experiment ledger

| Run | Observation and response |
|---|---|
| Initial inventory | Main Local was 39 migrations behind. Created a separate project through migration 180 instead of replacing its data. |
| SQL baseline | Existing rollback matrix produced 120 exact-outcome samples across eight operations and sizes 1/5/10. |
| Lost acknowledgement | Original sender deferred the branch. New tests fail before the change and pass for independent bases, while shared bases and stock remain ordered. |
| Slow reply | Reproduced serial waiting. Added a measured four-request ceiling, preserving ordering for dependent work. |
| Session probes | Two concurrent checks originally made two requests. The regression now verifies one request and fresh denial after account change. |
| Immediate acceleration | Reproduced a second request falling straight to Cron. Added three bounded waiting slots without parallel database transactions. |
| Last job | An older due command can use the submitted command's attempt. Reproduced missing post-response work against the control Route, then verified bounded branch draining. |
| Real form trace | Synthetic tests used an English type and omitted bill-mode metadata. Actual Thai form proposals stayed serial. Updated the regression to real form data and admitted only valid normal/legacy modes. |
| Realtime payload | Supabase adds an opaque message ID to an empty Broadcast payload. Asserted absence of bill/customer fields instead of byte equality with an empty object. |
| Old browser harness | Old dialog title timed out. Updated the locator to the current product UI. Unsupported native sharing then blocked subsequent forms, so the harness closes that existing dialog. |
| Ready batch harness | Ten prepared jobs plus one seed exceeded the default ten-row page. Database effects were correct. Selecting fifty rows fixed the observation error. |
| Fixture cleanup | Deferred money-event triggers ran after branch deletion. Forced constraints before removing the synthetic branch, matching the existing cleanup convention. |
| Broad SQL | 130 of 131 files passed. The remaining fixture assumed an Auth user for the seeded profile. Added that user inside its rollback transaction. |
| Broad web | Initial run passed 2,537 tests with two existing skips and one stale background-task-count assertion. Updated it to cover the additional post-count drain. |
| Idle accounting | Removed the intentionally denied test channel immediately after its permission assertion so retrying that channel cannot distort idle resource accounting. |
| Contaminated broad SQL | A later run on the browser-test database exposed eight assertions over unrelated retained jobs and three direct-write assertions whose actor now required an SMS session. The same bare SQL actor reports SESSION_REVOKED there and READY on the clean replay project. Replayed the three affected files cleanly (18/21/271 assertions); no production permission guard was relaxed. Full SQL verification uses the clean replay project. |
| Branch-load harness | Its warmup still called the evidence RPC removed by migration 20261122020000. The first run failed with 42883 before measurement and cleaned its fixtures. Removed that retired read and retained the failed artifact. |
| Late sign-out signal | A captured channel callback could schedule a refresh after sign-out while the effect was still mounted. Reproduced it in the lifecycle test, then blocked callbacks once listening stops. API identity checks remained in place. |
| Clean SQL Auth seed | Six legacy SQL files insert sessions for the bootstrap profile. A migration-only database lacked its Auth row. Prepared only that minimal Auth fixture, without browser password/SMS setup, using `scripts/seed-purchase-queue-sql-test-auth.sql`. Restored the temporary edit to the existing cache test. All six affected files pass with this fixture. |
| Midnight SQL matrix | Direct legacy setup in the matrix failed after Thai midnight while its SQL session still used UTC. Pinning the benchmark transaction to Asia/Bangkok matches the fixture bill dates; all 120 samples pass. No production date rule was changed. These timings are not promoted to a kernel-speed claim. |
| HTTP timing probe | A browser callback referenced the imported Node performance alias. Used `window.performance` explicitly, then verified three successful traces. HTTP durations include middleware/network work and are not isolated database-auth timings. |

## Verification outcomes

- `npm run verify` passed with 2,550 isolated tests and two existing skips, lint, TypeScript, source/import checks, auth-outage protection, production build, service worker and bundle budget. Final first load is 318.8 / 320 kB.
- A clean migration replay reaches 20261217019000. The full SQL suite passes 131 files / 3,886 assertions with the minimal SQL Auth fixture. The subsequently expanded lock test passes 17 assertions, including three post-lock creates paused once and resumed immediately after unlock.
- Eleven actual database concurrency/recovery cases pass, including locked branches, timeouts, connection termination, report fences and browser-free Cron processing.
- Forty logical branch clients complete all 80 commands with exact receipts/effects and no errors. The SQL workflow median/P95 is 73.1 / 116.1 ms. This includes synthetic headers and direct SQL calls, and is not forty browser tabs or Cloud capacity certification. Fixture branches/jobs remaining after cleanup are zero.
- Rollback changes the two guarded worker/movement definitions, causes the new behavior tests to fail as expected, then reinstalling the candidate restores all captured function hashes and command/receipt fingerprints. Artifact `output/purchase-queue-1217-rollback.json` records the rehearsal.
- Actual private Broadcast, forbidden membership, product separation, tablet view, reconnect after missing changes, and leaving the originating branch pass. The lifecycle unit test additionally covers hiding/unmounting/sign-out and late callbacks.
- The source manifest in `output/purchase-queue-1217-source-manifest.json` records the comparison and candidate hashes without credentials. HTTP timing spans are in `output/purchase-queue-1217-http-timing.json`.
- codingDO write-back used atomic SHA-checked writes and exact rereads. The Daily checklist is 29 checked / one conditional publication task open, and Obsidian backlinks include the Daily, hub and cash-lock note. The scoped audit scanned 132 project notes and did not flag the updated queue/cash-lock contracts. It still reports unrelated existing metadata, broken-link and source-path issues; the vault as a whole is not claimed clean.

## Review

The smaller alternatives were assessed against the existing implementation. Faster permanent polling increases idle reads. A second business processor would duplicate the existing worker and recovery boundary. This change keeps the worker, locks and API authorization, adds private change signals, and scopes concurrency to demonstrably independent proposals.

The source trace covers form payload construction, local numbering/outbox commits, coordinator, owner sender, admission Route, immediate worker, protected database execution context, movement triggers, authoritative receipt matching, cache invalidation and the visible observer. It also covers unlock, count completion/cancellation and rollback. Browser checks do not certify physical share or printer behavior.

Resolved findings from the trace are evidenced at `src/lib/rubber-bills/independent-admissions.ts:13` (actual form modes), `src/app/api/lanflow/rubber-bills/queue/route.ts:135` (last queued job), `src/lib/server/rubber-queue-immediate.ts:33` (bounded serial server attempts), and `src/hooks/usePurchaseQueueRealtime.ts:18` (late callbacks after sign-out). Their regressions fail on the corresponding control and pass after the fixes.

Cloud dry run reports exactly `20261217019000_purchase_queue_overdue_and_realtime.sql` pending. Rollback uses `scripts/rollback-purchase-queue-1217.sql` after reverting the client and preserves commands, receipts, identity and numbering records. There has been no Cloud write, commit, push or production deployment for this candidate.

Verdict — ship the Local candidate for review. On 18 December the user selected Local acceptance and explicitly deferred Production publication. The Daily plan closes 29 of 30 tasks, leaving only conditional publication unchecked. The five-bill 50% target and a reliable production-wide CPU reduction have not been demonstrated.
