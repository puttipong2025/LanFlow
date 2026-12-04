# REX history retention and payment routes — scrutiny 2026-12-05

## Scope and intent

Keep completed REX cancellation history temporary while preserving pending work, authorization, financial state and decision replay. Reviewed the existing retention Route, REX payment collection/detail Routes, response validators, error mapping, auth boundary, payment hook/settings callers and the forward migration `20261204150000_rex_payment_cancel_history_retention.sql`.

Trace: manager settings/preview → work detection → existing worker → branch/row locks → eligibility recheck → minimal result/detail deletion → counts/status. Decision replay: payment Route → authorization → live request or private result → branch fence → authority/state reread → matching replay or conflicting decision. Pending decisions retain the payment revision and cash-count guards. Database review used dedicated Local `supabase_db_lanflow-rex-retention-test`, not the ordinary Local database or Cloud.

Simpler alternative: keep the existing three-field replay result and worker; direct history deletion loses replay. The demonstrated Route gap needs only the existing `readBoundedUtf8Body` helper, without a new middleware, API or schema change.

## Fixed finding — unbounded payment command body

`src/app/api/lanflow/rubber-export-payments/[id]/route.ts:30` previously called `request.json()` without an application byte limit. An authenticated valid command padded to 6,189 UTF-8 bytes was parsed and reached the payment RPC, both without Content-Length and with declared lengths 1 or 100000. This exposes unnecessary parsing/memory work; no production outage or unauthenticated exploit is claimed.

POST now uses the shared streaming reader with a 4,096-byte budget before JSON parsing and RPC dispatch. Oversized input returns 413, including streamed input with an understated length. Exactly 4,096 bytes still succeeds. Malformed UTF-8, JSON or failed reads return opaque 400 without invoking RPC. Authentication still runs before reading the body. Ordinary operation/revision validation and RPC behavior are preserved.

Regression cases in `tests/rubber-export-payment.spec.ts:84` cover absent/incorrect length, multibyte input, exact/over-limit boundaries, malformed UTF-8 and failing streams.

## Experiment ledger and rejected hypotheses

| Experiment | Observation | Conclusion |
| --- | --- | --- |
| Original Route, padded valid command, three length variants | 200 rather than expected 413; three RPC calls rather than zero | Deterministic failing regression |
| Node Inspector breakpoint at actual POST handler | Paused in POST; 6,189 bytes → 200/RPC once | Failure reaches the actual production handler code |
| Normal command / invalid fields / existing bounded retention Route | 200 / 400 / 413 | Field validation works; the Request harness can exercise a working bound |
| Source trace of real requireAuth | Upstream client/claims/profile failures are caught and returned | A mocked rejected requireAuth alone would not prove a real auth exception gap; no redundant wrapper added |
| Corrected Route, focused suites | 38 passed | Body bound and existing Route/error behavior verified |
| TypeScript language-service references | All 12 exported symbols across six scoped modules have production references | No proven unused exports to delete; framework Route exports and SQL runtime entry points retained |
| Strict unused TypeScript | Passed | No unused locals, parameters or imports reported |
| Rollback-only helper performance probe with 10,000 terminal fixtures, warmed cursor | Normal auto planning: 43 shared blocks / 0.741 ms for one-row batch | No demonstrated default-runtime candidate bottleneck in this fixture |
| Nondefault force_generic_plan diagnostic | 295 shared blocks / 2.569 ms | Diagnostic only; insufficient evidence to change the applied SQL |
| Dedicated Local SQL regression suites | 32 retention + 12 split-worker + 4 no-count assertions passed | Retention/replay and worker behavior preserved |

Probe artifacts/logs are ignored under `output/retention-plan-20261204/scrutiny-*`. Initial harness errors (Response.status used as a method; missing compiler esModuleInterop) were corrected before accepted evidence and are not product defects.

## Verification and release boundary

Focused command: `npx playwright test --config=playwright.isolated.config.ts tests/rubber-export-payment.spec.ts tests/history-retention-route-failures.spec.ts` — 38 passed.

Dedicated SQL: `rex_payment_cancel_history_retention_test.sql`, `history_retention_split_test.sql`, `history_retention_no_count_test.sql` — 3 files / 48 assertions, transactionally rolled back.

Final `npm run verify` exited 0: lint, TypeScript, source-size/import checks, auth-outage checks, isolated tests (2,236 passed / 2 existing skips), production build, Service Worker and bundle checks all passed. The first-load bundle is 313.1/320.0 kB. Strict unused TypeScript also exited 0. Existing unrelated purchase-payment/PDF/header changes remain in the working tree; this combined gate verifies that tree rather than an isolated release commit.

Durable contract and hub were updated with an explicit Local-only boundary through the atomic memory helper, verified by reread/SHA-256 receipts and Obsidian backlinks. The 126-note before/after audit is identical, including its pre-existing unrelated warnings. The released Daily plan was not modified.

No proven dead code was deleted. No SQL migration, Cloud write, commit, push or deployment was performed for this audit. The earlier retention feature is released; this new POST body-limit correction remains Local only.

Verdict: ship the reviewed correction after normal release gates; the demonstrated body-limit gap is fixed and final Local verification passed. Deployment has not been performed.

## Second scrutiny pass — 2026-12-05

No additional demonstrated product defect or unused code was found. Rechecked payment/workspace/detail/decision dispatch, revision validation, opaque errors, bounded bodies and post-commit refresh handling; traced the settings preview/save/enqueue paths, worker/replay lock order, authorization reread, rollback and contention traversal against the current source. Reusing the existing reader, worker and replay contract remains the smallest supported implementation; no additional abstraction or SQL change is justified by these checks.

Fresh acceptance: payment/retention failure suites 38 passed (4.6s), strict unused TypeScript exited 0, and language-service reference scanning found production references for all **12** exports in six modules. The earlier prose said 13; the actual enumerated artifact contains 12 and that documentation count is corrected. Dedicated Local SQL again passed 3 files / 48 assertions, followed sequentially by all 6 retention concurrency cases (10.3s): cleanup/replay contention, authority revocation while waiting, row/branch skip and retry, pending decision commit and failed deletion rollback/retry.

The attempted isolated invocation also named `history-retention-contract.spec.ts`; that browser-backed suite is excluded by the isolated configuration and is **not** included in the 38 passing cases. No fresh browser/HTTP or full-web gate is claimed for this second pass; the earlier full gate remains the prior round's evidence. A PowerShell glob was initially passed as a literal path to rg; the search was corrected to use rg's own glob filter, with no source mutation.

This pass changes only the verification record and its durable count correction. No additional application/test source change, migration, commit, push or deployment. Verdict: ship the previously reviewed Local fix through normal release gates; this pass found no additional blocker in the traced scope.
