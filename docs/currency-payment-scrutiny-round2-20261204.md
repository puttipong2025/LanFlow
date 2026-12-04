# THB/LAK scrutiny, round 2 — 2026-12-04

## Intent and smaller alternative

Check remaining Business Logic/Route seams in the unified THB/LAK work without replacing its source owners. Keep the existing report presentation and sale-detail parser; two local fixes suffice. The scope includes upstream response validation, sale/PDF handoff, ledger totals, existing queue-state overlays and unused production symbols. Unrelated working-tree edits are preserved.

## Dead code

Strict TypeScript unused-local/parameter checks had no diagnostics. Currency/report exports and their callers were followed; SQL compatibility wrappers remain reachable from the current owners. No proven unused production code was deleted.

## Findings and fixes

### Large valid ledgers lose a satang in the shared THB total

At `src/lib/reports/report-presentation.ts:154`, summing 1,000 valid values of 999,999,999.99 using floating-point THB produced 999,999,999,989.992, displayed as **999,999,999,989.99**. The correct sum is **999,999,999,990.00**. Both native-column and legacy fallback rows reproduce this for income and expense; the same presentation supplies preview, print and PDF.

Income/expense totals now accumulate integer satang, matching the existing sale-calculation convention, and closing balance subtracts those integer totals before conversion to THB. No new shared money abstraction is needed. LAK whole-unit totals, opening-row classification, counts and sorting remain unchanged.

### Sale detail silently drops an invalid payment and permits a THB fallback

`src/lib/income-expense/contracts.ts:410` previously omitted currencyPayment when the database field was present but malformed. The detail Route then returned success and a consumer could use the legacy full-THB receipt path. A valid direct/exchange shape was also admitted on a sale, even though sale sources require bill allocations.

The parser now rejects any non-null malformed allocation or a non-bill kind. `src/app/api/lanflow/income-expense/[id]/route.ts` consequently uses its existing safe contract-error response and does not return usable receipt data. Null/missing historical payments and valid THB/LAK/mixed bill allocations remain supported. No database schema or owner changes are necessary.

## Trace and falsification

- Money path: report RPC native/legacy rows → report Route mapping → buildReportPresentation → totals → preview/print/PDF formatters. Hypotheses: (1) floating-point accumulation; (2) Intl formatting only; (3) incorrect native fallback; (4) duplicate opening rows. A Node Inspector breakpoint captured the incorrect numeric total before formatting. Both native/fallback cases failed identically; the negative-opening/small-cent control passed, disproving the other causes.
- Sale path: selected database header → parseSaleDetail → detail GET → loadSaleBillDetails → sale receipt. Hypotheses: (1) present-but-invalid data is dropped; (2) permission rejection prevents receipt use; (3) legacy null is intentionally equivalent to every falsy value. The real Route function, with only auth/database boundaries replaced, returned success for malformed fields under a valid branch scope. Missing/null controls and valid mixed allocations passed; false/zero/text/object and wrong-kind cases exposed the boundary gap.
- Simplification check: reuse existing error responses and integer-unit conventions. Do not add endpoints, queues, payment entities or a second report implementation.

## Experiment ledger

| Run | Observation | Conclusion |
| --- | --- | --- |
| Strict unused baseline | Exit 0, empty diagnostics | No deletion justified by compiler checks. |
| New deterministic repro on original code | 10 failed / 6 controls passed | Six sale-response boundary cases and four high-value ledger cases reproduced. |
| Node Inspector on production presentation | Before formatting: 1,000 rows total 999999999989.992 | Confirms accumulation, rather than display rounding, is the fail path. |
| Minimal fixes | Focused 52 passed | 16 new cases plus first-round currency checks and report controls pass. Inputs remain unmodified and opening counts remain correct. |
| Same Inspector probe after fix | Total 999999999990 | Confirms the precise sum with unchanged input. |
| Strict unused after fix | Exit 0, no diagnostics | No orphan locals/imports introduced. |
| Full repository verification | npm run verify exit 0; 2,147 passed / 2 existing skips (41.2s), build/SW/bundle passed | Required gates pass; first load remains 312.9/320 kB. |

Repro: `tests/currency-scrutiny-round2.spec.ts`. Logs: `tmp/kip/currency-scrutiny2-before.log`, `currency-scrutiny2-inspector-before.log`, `currency-scrutiny2-inspector-after.log`, `currency-scrutiny2-focused.log`, `currency-scrutiny2-verify.log`.

## Verification boundary

Focused result: **52 passed**. Full `npm run verify` passed: lint, typecheck, source-size, import-direction, auth-outage, **2,147 passed / 2 existing skips**, build, service-worker and bundle checks. Strict unused checks also passed. This scan makes no SQL/migration or main Local/Cloud changes. SQL/browser results from the original delivery are historical baseline, not newly rerun in this round. Report layout is unchanged; the fix changes the shared numeric total.

Verdict: ship within the reviewed scope; both reproduced findings are fixed and the required repository gate passed. No deployment was performed.
