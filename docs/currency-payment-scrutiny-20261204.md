# THB/LAK Business Logic and Route scrutiny — 2026-12-04

## Intent and scope

Preserve the approved unified payment behavior while removing proven unused code and fixing reproducible failures at the payment/Route/database boundary. Entry points are the THB/LAK implementation delivered in the preceding task, not every unrelated change in the existing dirty working tree.

The smaller approach is to retain the source owners, RPCs, queues and existing bounded UTF-8 reader. No replacement synchronization layer, payment owner or migration is needed for the findings below.

Traced paths:

- `PaymentFields` → `directPayment` / `billPayment` → `buildIncomeExpensePayload` → `isIncomeExpenseSubmission` → sync/background/approval Route → authoritative RPC and `private.validate_currency_payment`.
- Purchase/sale payment actions → existing source revision, approval and stock ownership → native cash effects → report/receipt rendering. Existing database validation already rejects the invalid native precision found in this review.
- `BranchKipSettings` → settings GET/PATCH → role guard, bounded body, settings parser → `save_kip_settings` → revision history and returned receipt.
- Settings cache exports, currency calculations/flags, receipt helpers and native display call sites were searched for actual use. TypeScript's unused checks were run across the project.

## Dead code

`npx tsc --noEmit --noUnusedLocals --noUnusedParameters` passed with no diagnostics before and after the fixes. Currency exports were followed to their actual callers. No proven unused production function, local variable or import was found in the reviewed surface; none was deleted merely because it was absent from a local diff.

## Findings fixed

### Unbounded and lossy request reads in three money routes

`src/app/api/lanflow/income-expense/route.ts:19`, `background/route.ts:37` and `approval-requests/route.ts:27` previously used unbounded `text()`/`json()` reads. A finite chunked stream was read to completion even after exceeding the intended budget, and invalid UTF-8 inside an otherwise valid title was silently replaced before reaching the RPC. This risks excessive request memory and changes submitted financial metadata.

All three now reuse `readBoundedUtf8Body` with the same 1 MiB budget as the existing purchase sync Route. Oversized declared/chunked bodies return 413 before parsing/RPC; a chunked stream is cancelled at the limit. Invalid UTF-8 returns 400. Valid multi-byte Thai requests at exactly the byte limit still reach their existing RPC. Auth and ordinary validation remain in the same order.

### Native precision accepted locally but rejected by the money owner

`src/lib/currency/payment.ts:20` accepted a fractional native LAK value such as `1.00001`, because its scaled difference was smaller than 0.0001. The returned object retained the fraction; `isCurrencyPayment` accepted it too. Similar near-boundary sub-cent THB and over-precision rates could be sent to a server that correctly rejects them. Payment confirm is a button action, so HTML number-input step validation does not prevent this path.

The decimal helper now verifies a round trip at the declared decimal precision. `src/lib/currency/settings.ts:6` uses the same rule for four-decimal rates and limits revisions to the database integer range. Legitimate values such as 0.29 THB, 600.1234 rates and the maximum allowed THB amount remain valid. Computed LAK metadata tolerance and rounding rules are unchanged.

### Settings Route returned success for unusable settings and misclassified upstream errors

`src/app/api/lanflow/admin/locations/[locationId]/kip-settings/route.ts:20` previously returned 200 for an enabled branch with a null/zero rate. GET now validates the mapped settings and returns a safe 503 for unusable data, while preserving the legitimate disabled/unconfigured default. At line 32, a missing branch now maps to 404 and unknown/connection errors to 503; revision conflicts, permission failures and invalid values retain 409/403/400. Private database error details are not exposed.

## Reproduction, differential and experiment ledger

The deterministic artifact is `tests/currency-scrutiny.spec.ts`. It loads production modules, replaces auth/RPC boundaries only, and uses real Request streams and the production validators/reader. No network, customer data or database mutations are needed.

Ranked hypotheses before fixing:

1. Precision tolerance accepts unsupported native input. Alternative: normal binary representation causes false rejection; controls with real cents, maximum THB and four-decimal rates remained valid. Alternative: browser input steps prevent the path; source trace disproves this because payment confirm is not a form submit.
2. Route readers themselves allow excessive/lossy bodies. Alternative: submission validation stops the altered input; malformed UTF-8 inside a valid title still reached RPC. Alternative: request metadata alone enforces a cap; both declared and finite chunked cases disproved it.
3. Settings failure mapping conflates client and upstream errors. Alternatives: all settings reads are unusable or role denial is misclassified; disabled defaults and existing 409/403/400 controls passed while 200-for-invalid, missing-branch and connection failures failed.

| Run | Observation | Conclusion |
| --- | --- | --- |
| Strict unused baseline | Exit 0, no diagnostics | No local/import deletion justified. |
| Original implementation, new repro | 13 failed / 7 passed | Reproduced native precision, three reader boundaries and settings failure semantics; normal request/permission-code controls survived. |
| Node Inspector breakpoint in production decimal helper | Native 600250 had delta 0; 1.00001 had delta 0.000010000000000065512 and was returned unchanged | Confirmed the fail path before changing validation knobs. No production instrumentation added. |
| Initial fix | 27 passed / 3 failed including existing currency tests | Remaining failures were byte-boundary fixture padding, not product rejection: string length undercounted Thai UTF-8 bytes. |
| Corrected fixture to use Buffer.byteLength | Focused 79 passed | Exact-byte normal requests pass; declared/chunked overflow and invalid UTF-8 stop before RPC. |
| Inspector after fix | Native integer unchanged; fractional input throws precision error | Same probe confirms the fix and control behavior. |
| Strict unused after fix | Exit 0, no diagnostics | No orphan imports/locals introduced. |
| Initial repository verification | Lint rejected the temporary inspector artifact's variable named module | Renamed that test artifact variable to probeModule; no product behavior change. |
| Final repository verification | npm run verify exit 0; 2,131 passed / 2 existing skips (39.0s), production build, service-worker and bundle checks passed | Existing suites and release checks pass after the fixes. First load remains 312.9/320 kB. |

Logs: `tmp/kip/currency-scrutiny-before.log`, `currency-inspector-before.log`, `currency-inspector-after.log`, `currency-scrutiny-focused.log`, `scrutiny-unused-after.log`, and `currency-scrutiny-verify.log`.

## Verification boundary

Focused checks: **79 passed** including 20 new scrutiny cases, currency calculations/receipts, existing income sync/background cases and the existing settings-reader controls. Full `npm run verify` passed with **2,131 passed / 2 existing skips**, lint/typecheck/source-size/import-direction/auth-outage/build/SW/bundle checks. This review changes no SQL/migration or deployed database. The seven real-browser workflows and 259 SQL assertions from the delivery remain historical baseline evidence, not newly rerun results in this scan.

Verdict: ship within the reviewed scope; the reproduced failures are fixed and required repository checks pass without replacing the money owners. No deployment was performed.
