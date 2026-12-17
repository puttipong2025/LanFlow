# Purchase queue Business Logic and Route scrutiny round 3 — 18 December 2026

## Goal and smaller alternative

Check the existing Local queue candidate for unused code, authorization defects, ordering/recovery errors and Route failures after the two preceding reviews. Preserve the existing worker, identity/receipt checks and recovery design. No new abstraction or refactor is justified by the findings in this round.

## Verified scope

| Path | Trace checked |
|---|---|
| `src/lib/rubber-bills/central-sync.ts:89` | Owner single-flight, requested rounds and scoped receipt checks. Followed planner/deferred admissions through upload and snapshot-conditional reconciliation. |
| `src/lib/rubber-bills/independent-admissions.ts:8` | Only proven independent manual creates bypass uncertain admissions. Related command and stock/approval/OCR cases retain existing barriers. |
| `src/lib/idb-queue.ts:228` and `src/lib/rubber-bills/complete-command.ts:20` | Compared current snapshots before changing or acknowledging persisted work; deletion acknowledgement and tombstones share the transaction. |
| `src/app/api/lanflow/rubber-bills/queue/route.ts:29` | GET/POST/PATCH validation, bounded UTF-8 input, command/actor/location/product correlation, opaque failures and optional post-admission drain. |
| `src/lib/server/auth.ts:68`, `src/lib/supabase/server.ts:54` and `supabase/migrations/20261202140000_purchase_product_queue_receipts.sql:39` | Product validation/header forwarding and product filtering before queue management writes. Route exports are framework entry points, not unused functions. |
| `src/lib/server/rubber-queue-immediate.ts:9` | Known Local target pairs, Cloud target/TLS guard, bounded serial attempts and durable fallback after failures. |
| `src/hooks/usePurchaseQueueRealtime.ts:18` | Current-generation subscription state, hidden/unmounted/signed-out cleanup, coalesced refresh and stale startup rejection protection. |
| `supabase/migrations/20261217019000_purchase_queue_overdue_and_realtime.sql:1` | Protected pre-lock create exception, active-count boundary, cash-only wake/retry and private notification policy. Source review only in this round. |
| Cash unlock/submit/cancel Routes | Preserved the prior post-commit registration fix and actual RPC failure responses. |

## Evidence and outcome

- Fresh strict TypeScript check with `--noUnusedLocals --noUnusedParameters` exits 0. Production reference searches cover the scoped queue/worker/Realtime exports; no unused function, variable or import was established. Nothing was deleted.
- Fresh six-file queue/Route/cash regression run passes 196 tests. This includes immutable retry, lost replies, concurrent uploads, account changes, product/receipt matching, malformed input, Realtime lifecycle/current-generation failures, Local target rejection and post-commit scheduling failures.
- Both source files and both regression files captured by the round-two manifest still match its hashes. No production source, test or migration was changed in this round. `git diff --check` passes.
- No new reproducible bug or blocker was found in the reviewed scope. No speculative fix was applied. This is a bounded review, not a guarantee that every path in the repository is defect-free.
- The full 2,565-test/build/SW/bundle gate remains evidence from the preceding round. It was not rerun here because runtime source is unchanged. SQL, browser integration and original performance measurements are also prior evidence, not new executions in this round.

Related evidence is in `docs/purchase-queue-business-route-scrutiny-round2-20261218.md` and `docs/purchase-queue-20261217-verification.md`. Production publication remains deferred by the user's explicit Local acceptance choice. Existing unrelated checkout edits are preserved.

Verdict — accept for Local review; scoped regressions and unused checks pass without a new defect requiring a change.
