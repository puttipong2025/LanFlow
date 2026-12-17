# Purchase queue Business Logic and Route scrutiny — 18 December 2026

The subsequent [round-two review](purchase-queue-business-route-scrutiny-round2-20261218.md) covers stale Realtime startup failures and Local worker target validation. This report retains the first scan's evidence.

## Intent and simpler alternative

Verify that the Local queue candidate preserves command identity, business ordering, current authorization and truthful responses under failure. Scope follows the queue work in ADR 0139–0141 and the associated cash-unlock/count-completion/cancellation Routes. It does not audit every business module in the repository.

The smaller correction is to preserve the successful RPC result when optional background registration fails. Running the drain synchronously would add latency; another worker would duplicate the existing durable Cron recovery. No new worker, data model or retry policy is needed.

## Trace and finding

**Major — background registration could replace a successful cash mutation with HTTP 503.** `cash-counts/lock/route.ts`, `cash-counts/route.ts` and `cash-counts/session/route.ts` await the unlock, submit or cancel RPC before calling `after()`. When registration throws, the outer catch returned an unavailable response even though the write had succeeded. A user could consequently retry an operation whose first response incorrectly implied failure.

The installed Next implementation explicitly throws synchronously in `AfterContext.addCallback` when `waitUntil` is unavailable. This is a conditional host/context failure, reproduced by fault injection, not an observed Production outage. The existing purchase queue POST already isolates this same optional operation.

The fix catches only registration errors after a successful RPC. An actual RPC failure still returns its previous error, and normal hosts still register the existing work. Persistent due dates and Cron recover queued jobs when immediate draining cannot be registered. Cleanup remains optional. No successful result is inferred after a failed RPC.

The wider source trace covers local proposals and numbering, immutable outbox reconciliation, independent-admission classification, uploader concurrency barriers, admission GET/POST/PATCH, immediate transactions, worker protected context, cash movement checks, private topic authorization, authenticated reads and receipt acknowledgement. It also checks hidden/unmounted/signed-out Realtime cleanup. Product headers flow through `requireAuth` and `createSupabaseRequestClient` into the RPC; `manage_rubber_queue` filters the product before mutation, so the apparent Route-only post-write product check is not an authorization bypass.

## Reproduction and experiment ledger

Permanent regression lives in `tests/cash-counts/cash-count-route-failures.spec.ts` under “preserves the committed result”. It executes actual Route code, replacing only the RPC/Next background boundaries. It covers unlock, submit and cancel with normal scheduling, unavailable scheduling and an actual RPC failure.

| Experiment | Observation and implication |
|---|---|
| Strict unused check | TypeScript with `--noUnusedLocals --noUnusedParameters` passed. Production references for the candidate's exported functions were checked; no unused production function/import/variable was established. No dead code was removed. |
| Initial focused suite | 181 tests passed. Existing tests covered normal scheduling but did not exercise registration failure after a successful write. |
| New regression before fix | Six normal/RPC-failure controls passed; the three registration-failure cases returned 503 instead of 200/201. |
| Debugger | A Node inspector session paused on the injected exception inside the actual unlock Route. At the POST frame the prepared response status was 200 and the successful RPC stub had run once; the outgoing response was 503. |
| Hypotheses and disproofs | Ranked candidates were RPC rejection, invalid result parsing, synchronous registration failure and an asynchronous drain rejection. Normal and actual-RPC-failure controls distinguish the first two. The debugger locates a synchronous throw before the drain can execute; Next handles asynchronous callback errors separately. |
| Minimal fix | Isolated optional registration at `src/app/api/lanflow/cash-counts/lock/route.ts:56`, `src/app/api/lanflow/cash-counts/route.ts:141` and `src/app/api/lanflow/cash-counts/session/route.ts:53`. No business write or RPC signature changed. |
| Debugger after fix | The same injected exception occurs with the same prepared 200 and one successful RPC invocation; the outgoing response stays 200. |
| Focused suite after fix | All 190 tests pass, including all nine new controls. Logs remain under the disposable Local project's temporary directory. |
| Final repository gate | `npm run verify` exits 0 with 2,559 passed / two existing skips, lint, TypeScript, source/import checks, auth-outage protection, production build, service worker and bundle checks. First load remains 318.8 / 320 kB; offline manifest has 184 assets. |

## Release boundary

This follow-up modifies three Route files and adds nine regression cases. SQL/migrations and business rules are unchanged, so the previous database/replay/rollback results in `purchase-queue-20261217-verification.md` remain prior evidence rather than newly rerun tests. Production publication remains deferred by the user's explicit choice. Unrelated changes already in the shared checkout are preserved.

Verdict — fix then accept the Local candidate; optional background scheduling must not disguise a successful committed operation as a failed write.
