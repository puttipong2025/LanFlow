# Purchase queue Business Logic and Route scrutiny round 2 — 18 December 2026

The subsequent [round-three review](purchase-queue-business-route-scrutiny-round3-20261218.md) found no additional reproducible defect and reran the scoped checks without production source changes.

## Intent and simpler alternative

Review the Local queue candidate after the first Route correction, focusing on asynchronous recovery, admission/receipt boundaries and execution target isolation. The queue remains authoritative on the server and retains current authorization, money/stock rules, idempotency and Cron recovery.

The smaller changes reuse the existing subscription generation and existing database URL guard. A new subscription manager, configuration service or worker is unnecessary. Faster permanent polling would increase the idle reads this feature was intended to remove.

## Findings and fixes

### Major — unsupported Local API ports selected a different database by default

`src/lib/server/rubber-queue-immediate.ts:17` used API port 57461 to select DB 57462 and otherwise defaulted every loopback API to DB 55422. A valid but unsupported Local API, such as port 54321 or the default HTTP port, could consequently connect to another Local project when the database URL pointed at 55422. The branch UUID parameter did not establish which project had admitted the command.

The guard now permits only known API/DB pairs 55421/55422 and 57461/57462. Unsupported and mismatched pairs do not construct a connection; the API's already durable admission remains recoverable through its own database worker. Cloud hostname/project/TLS validation and all worker transaction deadlines remain unchanged.

### Moderate — an obsolete Realtime startup error overwrote a newer successful connection

`src/hooks/usePurchaseQueueRealtime.ts:48` launched startup on visibility/online events. Successful continuations checked their generation, but the rejection handler checked only whether the effect was disposed. An older `getSession()` or `realtime.setAuth()` rejection could set connected=false after a newer channel had subscribed successfully.

`src/components/rubber-bills/RubberCentralQueueStatus.tsx:54` then chose ten-second polling instead of sixty-second fallback despite a live channel. This was a false connection state and unnecessary read traffic, not an actual channel disconnection or an authorization bypass.

The rejection handler now captures the synchronously established startup generation and changes state only if that generation is still current. Current startup failures still enable fallback, while successful or rejected obsolete attempts cannot overwrite the current connection.

## Trace and experiment ledger

| Experiment | Observation and implication |
|---|---|
| Scope trace | Read planner, uploader concurrency/deferred admissions, outbox reconciliation/acknowledgement, private notification lifecycle, bounded immediate worker and queue/cash Routes after the prior fix. Existing SQL product filtering precedes manage mutations. No new SQL or business processor is needed. |
| Initial Realtime reproduction | Two deterministic cases fail: an older session-read rejection and an older Realtime-auth rejection both overwrite a newer subscribed state. |
| Realtime debugger | Node inspector paused in the actual hook rejection path with generation=2, disposed=false, listening=true, connected=true and one subscribed channel. The old rejection then changed connected to false. |
| Realtime disproof controls | Four controls pass before the fix: obsolete successful startup never replaces the newer channel, and a current startup failure stays disconnected. This distinguishes stale rejection from current connection/auth failure or effect cleanup. |
| Realtime fix | Reused the generation check in the rejection handler. The same inspector repro retains connected=true with one subscription and no stale false-state update. Six outcome/boundary regressions pass. |
| Worker target reproduction | A fresh worker with API 54321 and database 55422 returns true and constructs one connection stub; the wrong-project regression fails. This is a configuration fault-injection test, not a real write to either database. |
| Worker debugger | Inspector paused in queueConnection with apiPort=54321, databasePort=55422 and local=true immediately before constructing the wrong connection. No credentials are included in the recorded output. |
| Worker hypotheses and controls | Fresh module instances exclude connection reuse. Valid URLs exclude parsing failure. The existing correct 55421/55422 control works, and the 57461/55422 mismatch is already denied. The unsupported-port default is the difference that permits the bad target. |
| Worker fix | Explicitly matched both supported Local pairs. The same inspector repro now returns false with zero connections; positive controls verify both supported pairs, while unsupported/default/mismatched ports stay disconnected. |
| Focused tests | The six-file queue/Route/cash regression group passes 196 tests after the Realtime correction. The final hook/worker group passes 12 tests after both fixes. |
| Final repository gate | `npm run verify` exits 0 with 2,565 passed / two existing skips, lint, TypeScript, source/import and auth-outage checks, production build, service worker and bundle checks. The build validates the final hook and worker source. First load remains 318.8 / 320 kB and the offline manifest has 184 assets. |
| Dead code | Strict TypeScript unused locals/parameters and production-reference tracing establish no unused function/import/variable to remove in this scope. No dead code was removed in this round. |

## Boundaries

Both discoveries have deterministic regressions and debugger evidence. They were not observed Production incidents. The Realtime tests execute the actual hook against controlled React/SDK boundaries; they do not simulate real Internet timing. The worker target tests replace PostgreSQL construction and do not connect to or change another project's data.

The previous SQL/replay/rollback and performance measurements remain prior evidence from the original candidate. These fixes do not change SQL, migration history, command payloads, business rules or the previous post-commit Route fix. The full prior measurement details remain in `docs/purchase-queue-20261217-verification.md` and the first scan in `docs/purchase-queue-business-route-scrutiny-20261218.md`.

Production publication remains deferred by the user's explicit Local acceptance choice. Preserve unrelated edits in the shared checkout.

Verdict — fix then accept the Local candidate; the execution target and connection status must represent the current configured project and startup generation.
