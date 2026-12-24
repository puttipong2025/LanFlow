# Purchase queue permission rejection — 2026-12-24

Fix ordinary purchase commands that turn a definite permission rejection into HTTP 503 and automatic retry. Keep existing receipt recovery, immutable commands, drafts, UI and manager actions. The implementation changes three production files and requires no migration. Daily `10_Daily/2026-12-24 2.md` owns the implementation and release checklist.

## Reproduction and experiment ledger

Baseline: main `740634a980be76b3cd0b29f1e33f6077dc07d80b`. Started with a clean worktree. The ignored baseline repro at `output/production-log-audit-20261224/cause-queue-mapping-repro.cjs` uses the actual Route with only auth/RPC boundaries replaced. Node Inspector paused at fallback four times: FORBIDDEN → 403, PURCHASE_CORRECTION_FORBIDDEN → 503, REQUEST_CHANGED → 409 and network unavailable → 503. These are local observations, not new production failures.

Ranked hypotheses and disproofs:

1. The ordinary Route misses the correction permission code. Confirmed by the debugger and red Route regressions; manager commands already had a receipt-aware branch.
2. Changing HTTP status alone stops retry. Disproved: the client regression retained pending/attempted and the actual HTTP integration failed until the client recognized the bound rejection.
3. Matching permission text alone proves rejection. Disproved by status/SQLSTATE controls: only P0001/400 plus a successful null receipt can close admission. Network, auth, gateway, invalid status and mismatched receipts retain uncertainty.
4. A new queue or UI is necessary. Disproved by tracing the existing conditional reconciliation, failed-row display and per-record retry. Reuse these paths; no new processing layer.

| Run | Observation and consequence |
| --- | --- |
| Baseline Inspector | Four fallback pauses reproduced the mapping defect. |
| New Route red tests | Missing ordinary receipt lookup; no conclusive rejection contract. One harness omitted the server-only boundary; fixed the harness before evaluating its result. |
| New client red tests | Valid and case-equivalent rejections remained pending; identity mismatches, account changes and accepted work remained pending as required. |
| First targeted run | 228 passed, 4 failed: three matrix fixtures incorrectly gave update/delete revision 0; one cross-realm rejected-Error matcher was incompatible. Corrected fixtures and asserted the observed message. |
| Regression rerun | 18 passed, including 594 Route combinations, status/SQLSTATE controls and actual HTTP Route → uploader → IndexedDB → manual retry. |
| Browser fixture red | The served test HTML lacked UTF-8 metadata, causing Thai bundle text to decode incorrectly. Added charset to the fixture; production text was unchanged. |
| Actual browser rerun | Eight UI tests passed, including real React hook/IndexedDB, released-reader retention, refresh, account mismatch, repeated rejection, permission restoration and accepted receipt reload. |
| Expanded HTTP matrix | The test receipt initially omitted non-rubber product identity and a local HTTP-server variable shadowed a numbering fixture ID. Corrected both test fixtures, then reran the complete focused suites. No production change was needed. |

Local artifacts/logs are ignored under `output/queue-permission*` and `test-results/`. No production debug instrumentation was added.

## End-to-end review

Intent: stop automatic retries only when the same ordinary command is conclusively unaccepted. Smallest alternative selected: extend the existing manager receipt-before-rejection path and existing failed/manual-retry paths.

- `src/app/api/lanflow/rubber-bills/queue/route.ts`: authenticated actor/product/envelope validation → submit RPC → P0001/400 guard → same-command receipt lookup → either validated receipt/normal acknowledgement or scoped 403 only for HTTP 200/null. Empty, errored, wrong-actor/branch/product/action/client/command receipts remain unknown. Existing approve/cancel, price, numbering, payment and FSC branches remain covered.
- `src/lib/rubber-bills/central-sync.ts`: immutable attempted snapshot → HTTP → account verification → scoped rejection validation and current branch verification → `reconcileSyncEventsIfCurrent`. Failed/403 persists with a fixed message and suspended automatic retries. Accepted snapshots cannot downgrade; another tab replacing the event prevents stale reconciliation.
- `src/hooks/usePerRecordSyncRetry.ts`: selected failed record → fresh account/branch validation → conditional pending reset → original uploader. Original command/idempotency key and payload remain unchanged. If business permission still fails, the server rejects again; restoring permission admits the same command.
- `src/lib/rubber-bills/local-feed.ts` and `src/components/rubber-bills/RubberBillsTable.tsx`: existing failed message/retry affordance is sufficient. Permission rejection does not qualify for correction or local discard. No production UI change was needed.

No unresolved blocker found in these paths. Verdict: ship, subject to the release checks and timed monitoring recorded in the Daily note.

## Verification boundaries

- Route matrix: three products × create/update/delete × numbered/unnumbered × exact/detail permission messages × null/matching/mismatched/error/ambiguous receipts. Separate SQLSTATE/status controls preserve unknown work.
- Actual local HTTP fixture runs the production Route and uploader with real IndexedDB transactions (fake-indexeddb in Node); auth/RPC remain controlled boundaries. Browser tests run real React, the real retry hook, auth/session transport and native IndexedDB with network fixtures. These are not production business writes.
- Historical browser fixture uses released source `740634a9` when available. Shallow CI reconstructs only its old rejection dispatcher by omitting the new handler; all other queue guards remain. Local verification used the actual historical Git object.
- Existing lost-response, accepted-work, manager, conflict, payment/FSC/numbering, session and cross-tab regressions run alongside the new cases. No schema/RLS/worker change was made. Database-wide SQL and route-auth CI gates remain mandatory before declaring release healthy.
- `npm run deploy:check` passed: lint/typecheck, size/import rules, auth outage, 2,933 isolated tests / 2 existing skips, production build, 197 offline assets, service worker and bundle budget 318.1/323.0 kB. Later test-only expansion adds five HTTP product/numbering combinations; its final focused and browser results are recorded in the Daily note.
- Final focused suites passed 261 tests, including all six real HTTP product/numbering combinations. The permission browser suite passed 8 tests, scoped lint and strict unused TypeScript passed. All-browser smoke results and release SHA/CI/Vercel evidence are recorded in the Daily and canonical queue note. Never equate no naturally occurring 403 with a tested production denial.

## Release and recovery

Commit/push this change separately from badge/gateway/advisor/infrastructure work. No Supabase migration or schema refresh is needed. Check origin/main, both CI jobs and the exact Vercel deployment, then read-only login/API/service-worker smoke. Monitor ordinary queue 403 and unknown 503 separately for the first 30 minutes and again after 24 hours; do not manufacture production denied commands or copy customer rows into memory.

Refresh old tabs/PWA through normal update handling, preserving IndexedDB and drafts. Once a client persists `PURCHASE_CORRECTION_FORBIDDEN`, retain the compatible reader and per-record retry during recovery. Use a forward fix; rolling back to a client that cannot reopen the new failed state can strand local work. Canonical release evidence and outstanding timed checks live in `10_Daily/2026-12-24 2.md` and `50_Wiki/LanFlow/LanFlow_Rubber_Central_Queue.md` in codingDO.
