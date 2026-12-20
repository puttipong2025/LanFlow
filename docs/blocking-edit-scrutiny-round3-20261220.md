# Blocking edit scrutiny, round 3 — 2026-12-20

Intent: verify route responses before opening a business edit form, and check independent cleanup when native loading dialogs overlap.

## Simpler alternative

Reuse the existing route's `parseSaleDetail` for the client response through a small field-name adapter. A separate client schema would duplicate rules for quantities, line totals, bill totals, revisions and payment shape. The shared native blocker remains unchanged in this round.

## Repro, trace and hypotheses

Runnable tests extract the actual `loadSaleBillDetails` handler from `IncomeExpenseModule.tsx`; only the HTTP boundary is replaced. Before the fix a valid response passed, while five malformed responses returned successfully: empty JSON, HTTP 200 HTML, missing lines, inconsistent total, and zero quantity.

Trace: GET sale detail → `response.json().catch(() => ({}))` → status check → fallback merge with old summary → return to `openEdit` → set modal open. The route validates database rows using `parseSaleDetail`, but the client did not validate the received payload.

Hypotheses and differentials:

1. The loader rejects all responses or the harness is wrong: valid canonical lines/total/revision pass as the control, ruling this out.
2. JSON syntax is the only problem: valid JSON with invalid quantity or total also passes incorrectly, ruling out a syntax-only cause.
3. Missing response-boundary validation allows partial forms: all five bad payloads pass the old fallback merge, confirmed by the actual handler.

Fix: `sale-detail-response.ts` maps wire fields to the shared parser; mismatched count, malformed fields, impossible lines or inconsistent totals are rejected before opening. The loader no longer fills missing authoritative fields from the stale summary. Non-OK null bodies now use the existing public load-error message.

No server API or database schema changes are required. Route authentication, location checks and server row validation remain in place. The bug is at the HTTP response-to-client boundary. No speculative dead-code deletion is performed.

## Final verification

- Before the fix: five malformed-response cases failed with no error raised; the valid control passed. After the response adapter, all six passed.
- Added null/array bodies, count mismatch, zero revision, invalid payment and null 503 body cases. Added two Chromium overlap cases to confirm finishing either loader cannot close the other.
- The first wider run passed 318/324. Six old scope tests used a sale-line fixture missing required item/product identifiers, and its edit boundary needed the new signal-aware loader stub. Corrected those test boundaries to the route's actual contract; the 78 affected client/route checks then passed.
- Shared parser typing now narrows non-null lines with `every` instead of leaving null in the inferred return type. Its runtime rejection criteria are unchanged; two redundant non-null assertions were removed.
- Final full scoped rerun: **324 passed**. Strict TypeScript unused checks, changed-file ESLint, source-size and diff checks passed. No confirmed unused function, variable or import was found or removed.

Verdict: ship after this fix; an invalid HTTP success response can no longer open an incomplete sale edit form. These tests use controlled HTTP/DB boundaries and do not prove every production route is defect-free. No push or deployment was performed.
