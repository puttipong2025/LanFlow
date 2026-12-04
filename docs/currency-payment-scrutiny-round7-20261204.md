# THB/LAK scrutiny, round 7 — 2026-12-04

## Intent and smaller alternative

Recheck the existing currency Business Logic and its HTTP/document boundaries after six repair rounds. The smaller justified action is to leave working production code unchanged when no new reproducible defect is found. No new parser, abstraction, timer, endpoint or speculative validation was added.

## Reviewed paths

- `src/lib/currency/payment.ts:16`: native precision and safe scaled units → direct/bill/exchange calculation → reference THB/native effects. Traced limits, zero-reference positive LAK, nearest-500 half-up conversion and opposing exchange legs into existing form callers.
- `src/lib/currency/receipt-payment.ts:8`, `src/lib/income-expense/receipt.ts:5` and `src/lib/income-expense/sale-receipt.ts`: receipt eligibility, confirmed amounts, escaped text, existing sale lines and the legacy THB fallback. Purchase receipt allocation use was also followed in `src/components/rubber-bills/bill-display.ts:258`.
- `src/lib/income-expense/contracts.ts:277/297/408`: native feed/history fields and sale detail validation → feed/detail Routes → display/history consumers. Checked that earlier repairs remain at shared boundaries.
- `src/app/api/lanflow/admin/locations/[locationId]/kip-settings/route.ts:24`: manager authorization, current settings parsing, bounded UTF-8 read, revision conflict/error mapping and receipt validation → settings component readback and scoped cache. Inspected existing cash-count session/list handlers and denomination validation as neighboring consumers; no additional issue was established there in this pass.
- Currency exports were searched through their production call sites. TypeScript unused checks cover local variables, parameters and imports; call-site tracing supplements them for the reviewed exports. This does not establish that every export in the repository is reachable.

## Results

**Dead code:** no proven unused production function, local variable or import in the reviewed scope; nothing deleted.

**Bugs:** no new reproducible failure established. No product source or test changes made. Existing tests cover decimal boundaries, native effects, malformed response shapes, receipt modes, amount totals, late scope changes, settings readback/cache, bounded streams and approval acknowledgements. A passing suite is evidence for those cases, not proof that the whole project is defect-free.

## Verification

| Command | Result |
| --- | --- |
| `npx tsc --noEmit --incremental false --noUnusedLocals --noUnusedParameters` | Exit 0, no diagnostics. |
| `npx playwright test --config=playwright.isolated.config.ts tests/currency --reporter=line` | Exit 0, **119 passed (8.4s)**. Existing isolated currency calculation and scrutiny suites only; this does not run currency-browser. |

Logs: `tmp/kip/scrutiny7-unused.log`, `tmp/kip/currency-scrutiny7-focused.log`.

No new failing reproduction exists in this pass, so no speculative debugging fix or instrumentation was introduced. No new SQL/browser/full-build run was needed for a read-only product review. The prior full repository gate (2,220 passed / 2 existing skips, build/SW/bundle passed) remains historical evidence from round 6, not a new run here. Only review documentation/progress records were written; no database changes, migration, deployment, commit or push.

Verdict: ship within the reviewed scope; no additional corrective change is justified by this pass.
