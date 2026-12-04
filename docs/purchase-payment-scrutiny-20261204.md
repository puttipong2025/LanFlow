# Purchase payment — Business Logic / Route scrutiny (2026-12-04)

Status: locally fixed and verified; no commit, push, deployment or migration.

## Intent and smaller alternative

Verify purchase payment from draft confirmation through local CAS, PDF delivery and authenticated queue/direct synchronization. Retain the existing source, queue and UUID comparator; a new recovery protocol or input-normalization layer is unnecessary.

## Dead code

- TypeScript `--noEmit --noUnusedLocals --noUnusedParameters` passes across the project.
- Symbol-reference scan checked 126 exported values/functions in `src/lib/rubber-bills` and the purchase mutation/share hooks against repository source/tests: no zero-reference candidates. Reviewed framework-owned GET/POST/PATCH exports as entry points.
- No unused import, variable or function was proven removable in the reviewed surface; none deleted. Unrelated header edits in the workspace are preserved.

## Fixed — UUID casing blocked authorized missing-source recovery

`src/app/api/lanflow/rubber-bills/route.ts:180` used case-sensitive `locationIds.includes()` when a source lookup returned no visible bill. PostgreSQL UUID lookup and the route's identity validator already accept case variants. For an assigned non-manager whose request used an uppercase alphabetic branch UUID, the route returned conflict without its identity-bound `discard_local` instruction. The uncertain local draft therefore remained blocked unnecessarily.

Changed only the scope-membership predicate to `.some(locationId => isSameUuid(locationId, payload.locationId))`, reusing the existing validated UUID comparator. Unassigned branches still do not receive absence confirmation; expected-server identity, product/header validation, RLS, command identity and mutation guards remain intact. No financial RPC is invoked on this recovery branch.

## Debug-mantra experiment ledger

| Run | Experiment | Observation / conclusion |
| --- | --- | --- |
| S00 | Cold trace plus strict-unused/reference scan | No removable dead code. Existing SQL manage_rubber_queue filters product before mutation; rejected the potential cross-product PATCH hypothesis without changing it. |
| S01 | Focused baseline | 149 passed across payment, receipt, queue route, recovery and sync response contracts. Existing tests did not cover uppercase branch membership on an absent-source result. |
| S02 | New failing regression, three products | 3 failed: assigned uppercase UUID returned HTTP409 without resolution/clientTempId/operation. Runnable artifact: tests/purchase-payment-scrutiny.spec.ts. |
| S03 | Node Inspector breakpoint at the actual response branch | One hit: requested AB100000..., assigned ab100000..., sameUuid=true but canVerifyAbsence=false. No production logging or instrumentation added. |
| S04 | Disproof controls before fix | 3 passed, each containing lowercase assigned, uppercase manager and both unassigned casing variants. Rules out malformed UUID, missing manager privilege and broader authorization changes as the required explanation. |
| S05 | Reuse existing UUID comparator | 152 focused tests passed. Inspector hit once again: sameUuid=true and canVerifyAbsence=true; response now binds discard_local to the submitted clientTempId/operation. |
| S06 | Real authenticated HTTP on disposable stack | 1 browser/API integration passed: 12 actual POSTs across three products and assigned/uppercase/foreign branches; absent source remains absent. Test actor is non-manager during requests; fixture flags/branch membership are restored/cleaned afterward. |

Ranked hypotheses after reproduction: case-sensitive scope membership; UUID validation rejecting capitals; role/manager gating; divergent upstream absence/RLS results. S03 narrows the fail path to membership comparison. S04 runs the contrary controls before the fix, and S06 confirms the real auth/PostgREST path has the same semantics.

## Trace coverage

- Form validation → complete currency confirmation → one queue commit/number reservation → immutable receipt eligibility → purchase-only native sharing/retry; cancellation cannot write another command.
- Local payment replacement captures its source event and the existing transaction checks CAS again; submitted commands and rejected-draft identity renewal remain separate paths.
- POST sync identity/product/numbering/body guards → visible-source lookup → authoritative RPC → strict result/identity validation → safe conflict recovery.
- Queue GET/POST/PATCH and command-context GET → requireAuth → forwarded product header → SQL actor/location/product boundary → receipt validation/no-store response. Body size/UTF-8 and transport-error handling remain bounded.
- Reused prepared-file handoff and existing source owner are the smallest implementation; no new polling, schema, stock/cash owner or download fallback was added.

## Validation

- Focused isolated: 152 passed, including six new regression/control tests.
- Real HTTP: `playwright.purchase-payment.config.ts`, grep `HTTP missing-source` — 1 passed, 12 API requests on local disposable Supabase at port 55631/app 3007.
- Lint and strict TypeScript unused checks passed. Prior feature-wide build/PWA evidence remains in `purchase-payment-offline-share-verification-20261204.md`; this follow-up did not rerun the full build or claim deployment.
- Ignored local experiment scripts/logs: output/purchase-payment/{scan-unused-exports.cjs,debug-missing-source.cjs,scrutiny-*.log}.

Verdict: ship — authorized UUID variants now recover identically, with negative authorization controls and no business mutation on the recovery path.

## Second scrutiny pass — 2026-12-04

- Rechecked deferred command-context preparation, immutable command replay, queue admission/terminal acknowledgement, failure retry and prepared-PDF handoff. Reusing the existing CAS, receipt validation and share hook remains smaller than adding another recovery layer.
- No additional reproducible defect or removable dead code found. Strict TypeScript unused checks passed; the reference scan again checked 126 exported values/functions with zero unused candidates.
- Considered whether a canonical lowercase result could falsely reject an uppercase direct-sync command after mutation. The current SQL command contract rejects a noncanonical idempotency key before any mutation (`20261028010000_rubber_command_replacement.sql`); central admission canonicalizes its envelope and has case-variant regressions. No speculative normalization change made.
- Focused verification: **263 passed (16.7s)** across purchase-payment scrutiny/payment, command-context route, central-queue route/client, sync-resume/recovery, background acceptance, immediate PDF and sync-response suites. Log: `output/purchase-payment/scrutiny-round2-focused.log` (ignored).
- No product-code changes in this second pass. No new browser/PWA/full-build run; earlier evidence remains separately documented. Verdict: ship within the reviewed scope — no additional failure reproduced.
