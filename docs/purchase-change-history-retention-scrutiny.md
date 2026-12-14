# History retention Business Logic / Route scrutiny — 2026-12-14

Scope: purchase-change history compaction and its existing admin retention Route/validator, review RPC consumers and report evidence boundary. Review goal: expired history must not damage business state, acknowledge unsafe responses or mask authorization loss. Keep the existing worker, authorization boundary and response format; no new surface is necessary.

## Finding fixed

Admin retention Route classified PostgreSQL insufficient_privilege (`42501`) as generic HTTP 500 unless its message contained FORBIDDEN. Path: requireSystemManager succeeds → RPC permission denial → retentionError checks only FORBIDDEN text → generic 500. HistoryRetentionSettings only clears a revoked overview on 401/403, so the standard denial was treated as a generic failure instead of lost access.

Fix: recognize 42501 alongside the existing forbidden-message branch. Public Thai message, private/no-store headers and opaque diagnostics remain. No SQL, retention policy, authentication privileges or UI layout changes.

Evidence: `src/app/api/lanflow/admin/history-retention/route.ts`, `src/components/admin/HistoryRetentionSettings.tsx` handleAccessFailure, and five regression cases in `tests/history-retention-route-failures.spec.ts` covering overview/status/preview/save/cleanup.

## Experiment ledger

| Run | Observation | Conclusion |
| --- | --- | --- |
| R1 | New five Route cases fail with 500 instead of 403; all 19 existing cases pass | Deterministic isolated repro; input parsing, thrown-error boundary and normal contracts still work. output/purchase-history-scan2-route-repro.log |
| R2 | Node Inspector breakpoint in the real retentionError: P0001/FORBIDDEN control returns 403; 42501/permission denied reaches same function and returns 500 | Initial debugger loader needed esModuleInterop and normalized VM URL matching; final breakpoint hit twice. No production instrumentation. output/purchase-history-scan2-debug.log |
| R3 | After the one-line classification fix, all five new permission cases and 19 original retention cases pass; 47 report/approval/PDF cases also pass | Focused 71/71 pass. output/purchase-history-scan2-focused.log |
| R4 | Existing retention SQL plus row/branch lock/concurrent replay regression; strict-unused TypeScript and scoped ESLint | SQL 60/60 + concurrency pass; no unused/type/lint diagnostics. No schema/migration change or repeat of the previous full database/build suite |

Final verdict: fixed and verified for local review. The only production-code change is standard 42501 → 403 classification; there is no new authorization grant, endpoint, UI or database behavior. Prior full acceptance (SQL 3735/123 files, web 2322/2 existing skips) remains evidence of the preceding implementation run, not a rerun performed by this scrutiny.

Ranked hypotheses: standard SQLSTATE ignored (confirmed); initial manager guard denied access before RPC (disproved by successful mocked auth plus debugger frame); response validation caused 503 (disproved by error branch and observed 500); all denial handling is broken (disproved by FORBIDDEN control). The control was checked before the failing code path.

## Dead code / unchanged business paths

Strict TypeScript noUnusedLocals/noUnusedParameters scan is clean. Traced all local helper/validator call sites: the Route uses all four exported retention validators plus the shared timestamp validator, and each internal validator/helper has callers. No proven unused function, variable or import was removed. In particular the SQL `transfers` CTE writes snapshots even though its output is not read; deleting it would break compaction and is not dead-code cleanup.

Existing direct-result scan, partial expiry indexes, skip-locked compaction, replay location/result identity, pending protection and report projection were reviewed against their callers and SQL cases. Do not treat this static trace as a new full-database acceptance run; use the current run results below and distinguish previous release verification.

No Cloud, main Local, deployment or Git commit/push action is part of this scrutiny.

## Follow-up scan — 2026-12-14, round 3

No additional reproducible bug or unused function/variable/import was found in the scoped Business Logic / Route paths. A smaller implementation change is unnecessary: keep the existing byte reader, response validators, worker and replay guards. No runtime, migration, policy or UI code changed in this round.

| Run | Observation | Conclusion |
| --- | --- | --- |
| R5 | Ten real Route boundary probes: exact 4096-byte body accepted; 4097 rejected; invalid UTF-8/JSON, null/array/number/empty JSON rejected; false or oversized declared Content-Length bounded | All pass with private/no-store. Invalid requests make zero RPC calls; the exact-boundary valid control makes one. output/purchase-history-scan3-boundaries.log |
| R6 | Existing retention Route/Report/PDF regression and strict-unused/type/scoped lint checks | 71 cases pass; no unused/type/lint diagnostics. output/purchase-history-scan3-focused.log |
| R7 | Disposable DB migration replay, retention SQL and row/branch lock/concurrent replay cases | 60 SQL assertions plus concurrency pass without changing business bills/money. output/purchase-history-scan3-sql.log |

Traced pending exclusion, direct result eligibility without source requests, partial-index/batch bounds, skip-locked updates, report projection and replay identity preservation. Reviewed standard RPC error handling, invalid success payloads, timestamp validation and client cache clearing against their actual callers. The Node debugger/falsification findings R1–R4 remain evidence of the earlier fix; round 3 produced no failure requiring a new debugging hypothesis or patch.

Verdict: ready for local review within the tested scope; no additional defect found. Previous full SQL/build acceptance was not rerun by this follow-up, and unrelated region-migration documents in the shared workspace were untouched.
