# THB/LAK scrutiny, round 6 — 2026-12-04

## Intent and smaller alternative

Check the native cash response boundary used by the unified income/expense feed and its offline copy. Reuse the existing row validator instead of adding a second parser, changing source owners or silently coercing invalid financial values. Also inspected settings/approval payload handoff, native dashboard fields and the prior cache fixes; no unrelated working-tree edits were reverted.

## Dead code

Strict unused-local/parameter checks passed without diagnostics. Reviewed currency cache/receipt exports, approval callbacks and source mapper callers remain reachable. No proven unused production symbols were deleted.

## Finding fixed

`src/lib/income-expense/contracts.ts` validated optional currencyPayment but ignored optional cashEffects. The feed Route therefore returned HTTP 200 for cashEffects objects with missing legs, strings, negative numbers or fractional native units. `IncomeCurrencyAmount` prioritizes cashEffects over the confirmed allocation; an empty object produces no amount rows, and string values can format as text or concatenate during arithmetic. The same validator guards offline history, so the malformed feed could replace a valid cached history page.

Path: `get_income_expense_operational_feed` response → `src/app/api/lanflow/income-expense/feed/route.ts` → `isIncomeExpenseFeedPayload` / `isFeedRow` → native display and `saveIncomeExpenseHistoryPage`. The pre-fix deterministic Route test returned success and the offline test replaced its existing valid copy.

A local `hasValidCashEffects` guard now requires an object with four numeric finite nonnegative legs, THB at two decimal places and LAK integer amounts. Missing cashEffects remains valid for legacy rows. Present null, incomplete objects, arrays, strings, invalid precision and nonfinite values fail the shared row contract. Invalid RPC pages use the Route's existing safe contract-error response and cannot replace the offline copy.

Aggregate native effects deliberately do not inherit the individual-payment maximum: daily grouped rows can legitimately exceed it. Tests retain a two-billion THB/two-trillion LAK aggregate and normal zero/mixed/legacy controls. No native amount is rounded or coerced to make invalid data look valid.

## Reproduction, fail path and falsification

Artifact: `tests/currency-scrutiny-round6.spec.ts`. It exercises production contracts, the actual feed Route with only auth/RPC boundaries replaced, and real history-IDB logic with fake-indexeddb. It does not write an actual database or claim a browser run.

Ranked hypotheses:

1. The row validator ignores cashEffects. Node Inspector paused inside the real isFeedRow with cashEffects={} and cost=2000.42; the overall page was accepted.
2. currencyPayment validation implicitly checks derived effects. The repro omits allocation just like a valid legacy/aggregate row and still supplies malformed derived amounts, disproving that assumption.
3. Route permission or later history validation stops propagation. Authorized Route tests returned 200, and the history test overwrote its valid copy before the fix.
4. Adding per-payment caps is necessary. A valid larger aggregate control passes both before and after; unit/shape validation is the smaller correct boundary.

## Experiment ledger

| Run | Observation | Conclusion |
| --- | --- | --- |
| Strict unused baseline | Exit 0, no diagnostics | No deletion justified. |
| Original code, new repro | 11 failed / 4 controls passed | Ten malformed native-effect shapes and offline overwrite reproduced; legacy/zero/mixed/large aggregate controls passed. |
| Inspector before fix | cashEffects={}, cost=2000.42, page accepted=true | Confirms omitted native-effect validation at the actual row boundary. |
| Minimal shared guard | Focused 41 passed | New 15 cases plus existing confirmed cache/history tests pass. |
| Same Inspector after fix | Same input, page accepted=false | Existing Route/history failure paths now stop propagation. No production instrumentation added. |
| Strict unused after fix | Exit 0, no diagnostics | No orphan symbols introduced. |
| Full repository verification | npm run verify exit 0; 2,220 passed / 2 existing skips (43.3s), build/SW/bundle passed | Required gates pass; first load 313.0/320 kB. |

Logs: `tmp/kip/currency-scrutiny6-before.log`, `currency-scrutiny6-inspector-before.log`, `currency-scrutiny6-inspector-after.log`, `currency-scrutiny6-focused.log`, `scrutiny6-unused-after.log`, `currency-scrutiny6-verify.log`.

## Verification boundary

Focused **41 passed**, including 15 new cases. Full `npm run verify` exit 0: lint/typecheck/source-size/import-direction/auth-outage, **2,220 passed / 2 existing skips**, build/service-worker/bundle checks passed. Strict unused checks also passed. This round changes only the shared response/history contract, with no SQL/migration/main Local/Cloud writes. SQL/browser results from delivery remain historical baseline, not new executions in this round.

Verdict: ship within the reviewed scope; the reproduced native-response boundary gap is fixed and required repository checks passed. No deployment was performed.
