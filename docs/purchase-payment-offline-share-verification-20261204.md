# Purchase payment offline share — verification 2026-12-04

Status: locally implemented and verified. ADR 0129 is the accepted product decision; this file records evidence, not deployment status.

## Intent and smaller alternative

Collect a purchase bill and its THB/LAK allocation before one local commit, then share the committed receipt without waiting for synchronization or downloading a fallback. Reuse PaymentFields inside the existing bill form, the existing queue/CAS transaction and PDF renderer. No new payment owner, stock owner, IndexedDB store, migration or background synchronization loop is needed. The former save-then-select flow cannot satisfy cancellation or offline payment requirements.

## Experiment ledger

| Run | Change / experiment | Observation | Conclusion |
| --- | --- | --- | --- |
| E00 | Existing focused isolated baseline | 99 passed: immediate PDF, bill print, central queue, currency payment | Existing primitives are available; keep their contracts. |
| E01 | New disposable browser config | Isolation guard rejected an import initialized before its environment flag | Corrected config to read and validate only the dedicated purchase stack status. No application conclusion. |
| E02 | Hold command-context; try mixed payment before synchronization | Browser fails deterministically: payment button disabled | Existing bill is committed before payment selection and blocked as pending. |
| E03 | Attach Chrome CDP debugger and retry E02 | Debugger attached, but breakpoint did not bind before lazy-loaded dialog; same assertion failed | Used the permitted source-trace fallback; no claim of a successful breakpoint hit. |
| E04 | Controls: dialog block with a valid rate and no native API; offline queue update for all three products | Initial harness mocks needed correction; corrected controls 4/4 passed before product changes | Native share availability is downstream; the existing unsubmitted-create queue path works. |
| E05 | Confirmed allocation correction receipt regression before fix | Immediate receipt incorrectly available for unchanged-value currency correction | Mirror the server's currency-correction eligibility before local automatic sharing. |
| E06 | Product changes plus focused isolated tests | 33 passed, including correction protection and original receipt tests | New local snapshot preserves approval and existing receipt behavior. |
| E07 | First three-product browser check | Two passed; first exhausted timeout after cold issuer preparation, before payment action | Increased overall test budget to include preparation; no relaxed business assertions. |
| E08 | Disposable currency browser suite | 11 passed; three products × THB/LAK/mixed offline, held synchronization, retry/cancel/unsupported share and existing general/sale flows | Real PDF generation and native-API boundary exercised without downloads. |
| E09 | Add two simultaneous local payment confirmations using the same expected snapshot | 5/5 isolated tests passed; one winner, stale/started submissions rejected | Queue CAS preserves command identity and prevents stale replacement. |
| E10 | Extended edit/approval browser scenario | Timed out on an exact navigation selector after a pending-approval badge changed the accessible name; first regex assumed numeric suffix only | Inspected NavigationTabs.tsx's actual aria-label and corrected the selector to include the full actionable-work phrase. Production behavior was not changed to satisfy the test. |
| E11 | Rerun edited receipt, currency correction and excessive-price approval plus cancel/retry | 2/2 browser tests passed | Latest edited allocation shares before held sync; correction/price proposals retain the source and do not prematurely share. |
| E12 | Purchase-only hook retry/cancellation/scope and legacy-policy check | 6/6 new isolated tests passed | Prepared retry calls native handoff in the user click, cancellation retains a quiet retry, stale scope suppresses handoff, other owners keep fallback policy. |
| E13 | Production PWA on the disposable purchase stack | 1/1 passed: warm offline assets, disconnect, reload, choose mixed payment, create actual PDF, reload again, reconnect and synchronize | Offline bootstrap and no-retrospective-share behavior hold with the real service worker. |
| E14 | Cold trace: centralAccepted guard versus correction-required queue recovery | New regression failed; after preserving rejected-draft replacement with a new identity, 51/51 focused recovery tests passed | Ordinary payment replacement stays blocked after admission; explicit rejected-draft recovery remains available. |
| E15 | First full verify | 2,225 passed / 2 existing skips / 1 failed source-pattern assertion | Existing static test expected the attempted guard to end immediately; relaxed only its trailing-syntax match, runtime guards remain exercised. |
| E16 | Second full verify | 2,227 passed / 2 existing skips; build/SW passed; payroll chunk budget failed at 127.9 kB raw | Adding purchase state in shared useSharePdf increased unrelated payroll bundle size. Kept the budget unchanged and isolated delivery in usePurchasePdfShare; restored shared hook byte-for-byte. |
| E17 | Scoped hook plus full verify | Exit 0: 2,227 passed / 2 existing skips, lint/typecheck/source-size/import/auth-outage/build/SW/bundle passed | Initial first load 313.2/320 kB; payroll 122.9/125 kB raw and 28.8/28.8 kB gzip. No relaxed budget. |
| E18 | Final expanded dev browser run | 11 passed / 1 intentional PWA skip / 4 failed test preconditions | Three checks wrongly required Shift+Tab to stay in document rather than allowing native browser chrome; the fourth cash-count test correctly rejected pending approval fixtures from the new scenario (HTTP409 blocker). Updated native-modal assertions and added cleanup of only this suite's pending Edited-* fixtures through the existing delete-approval function on the disposable target. No application focus or cash-count rule was relaxed. |
| E19 | Targeted dev browser rechecks | Three offline-product cases passed; cash-count precondition still rejected one zero-price fixture | Soft-deleted only the owned zero-value Hidden-payment-* fixture on the disposable stack. Cash-count native-history/hide/reveal regression then passed 1/1. Across E18/E19 all 15 dev cases pass after test-precondition fixes; no application code changed for those fixes. |
| E20 | Final production PWA after purchase-hook isolation | 1/1 passed in 10.3 s (production build plus test: 1.4 min) | Current code survives offline reload, commits one mixed allocation, shares the real PDF, preserves queue identity on reload and synchronizes without retrospective sharing. |

Ranked initial hypotheses: (1) premature enqueue plus pending-action guard; (2) missing/invalid offline rate; (3) native sharing support; (4) slow server alone. Disproof controls ran before the fix: valid cached rate still blocked with the pending reason; removing that reason enables the fieldset without synchronization/native APIs; queue replacement already succeeds offline for all products. E02 also mocks native sharing as supported, eliminating API support as its cause. The traced path is RubberBillModal submit → RubberBillsModule onSave → addBill/updateBill → publish local queue → RubberPaymentDialog pending guard; its completion intent then waits for synced.

## Current implementation trace

- RubberBillModal validates the source, retains the form, and collects payment before calling onSave. Going back or closing the payment step commits nothing. A zero-value edit reconciles an existing allocation to zero THB.
- RubberBillsModule saves the complete source once and hands the immutable immediate receipt to the existing tab-local printer. Completion no longer waits for paymentReceiptIntent or replays a share after synchronization.
- useRubberBills passes the original source to receipt eligibility. An expected local event is checked before replacement and the existing transaction compares the full snapshot again at commit. Started or centrally accepted commands remain immutable.
- immediate-receipt checks currency correction against the existing SQL rule in 20261204133000_currency_correction_approval.sql. Price/date/time/pending/unknown policy gates remain effective.
- usePurchasePdfShare exposes sharePdfOnly using createReceiptPdfFile and sharePreparedReceiptPdf. The prepared-file retry invokes the native handoff before any await. Shared useSharePdf is unchanged, so its existing sharePdf/sharePdfFile policy and other owners' bundles are preserved.
- Scope checks suppress obsolete handoffs; the source form and payment/retry UI close when account, location or product changes. Native ModalShell supplies focus/keyboard handling in the payment and retry steps.

## UI and PDF inspection

Inspected output/purchase-payment/mobile-payment.png at 375 px and Poppler-rendered mixed receipts for rubber, cassava and dried cassava. Existing spacing/tokens and controls are retained, payment totals fit, Thai text is readable, and each 80 mm receipt shows 4,000 THB plus 3,600,000 LAK for the 10,000 THB source. Nine actual PDFs were captured from the native-share boundary in disposable browser tests. These are local ignored QA artifacts, not customer records or production writes.

## Scrutinize findings and resolution

1. Confirmed allocation corrections could use the ordinary local PDF gate. `src/lib/rubber-bills/immediate-receipt.ts:14` now compares the previous allocation using the server's same-value/mode/native-amount rule and rejects missing comparison bases. Regression fails before the fix; browser evidence confirms a currency_correction request without sharing or changing the original cash allocation.
2. A blanket centralAccepted block would remove rejected-draft recovery. `src/hooks/useRubberBills.ts:198` permits the existing explicit HTTP400 correction path to create a fresh command identity, while ordinary attempted/admitted commands remain immutable. The targeted failing case and 51 recovery regressions passed after correction.
3. Shared hook expansion changed the unrelated payroll bundle. Purchase delivery now lives in `src/hooks/usePurchasePdfShare.ts:20`; shared useSharePdf has no diff. E17 confirms the existing budget is respected.
4. Closing a native share sheet must not require saving an edited bill again. `src/hooks/usePurchasePdfShare.ts:40` retains the prepared file as a quiet retry; its run path reaches the prepared handoff before any await. The module renders that action without presenting a cancellation as an error.

Cold trace: validated source draft (`RubberBillModal.tsx:377`) → final payment confirmation (`:439`) → one local mutation/numbering transaction → immutable eligibility-gated snapshot → tab-local receipt coordinator → purchase-only file generation/native handoff. Separate row payment (`RubberBillsModule.tsx:212`) captures the queue snapshot and commit rechecks it (`useRubberBills.ts:190` plus the unchanged IndexedDB CAS transaction). Scope changes close source/payment UI and cancel handoffs (`RubberBillsModule.tsx:158`). Central completion only acknowledges/refetches, with no share trigger. New controls use existing ModalShell/PaymentFields primitives, keep errors at the action, and add no animation or design system.

## Environment and limits

Browser tests validate the disposable stack at 127.0.0.1:55631 with app port 3007. OS share sheets are represented by controlled navigator.share/canShare boundaries and actual generated files; no physical-device success is claimed. Unsupported devices receive a retry/explanation and no forced download. Local acceptance remains distinct from authoritative server validation, as in ADR 0129.

The full production verification command is `npm run verify`, logged in ignored output/purchase-payment/verify-final-scoped.log. Browser runs use `npx playwright test --config=playwright.purchase-payment.config.ts tests/currency-browser.spec.ts`; `PURCHASE_PAYMENT_PWA=1` selects the real service-worker test and its disposable-target production build. The config rejects any Supabase endpoint other than its dedicated local stack. No commit, push or deployment is part of this implementation run.

Workspace boundary: an independent edit to HeaderApprovalActions.tsx and docs/approval-header-button-design.md appeared during verification. This task preserves those edits and does not claim ownership of them. No database migration, SQL schema, API route or secret configuration was changed for purchase payment sharing.

## Final result

- `npm run verify`: exit 0, 2,227 passed / 2 existing skips, lint/typecheck/source/import/auth-outage/build/service-worker/bundle checks passed.
- Dev browser: all 15 distinct cases passed across the expanded run and targeted test-precondition rechecks. Native API boundaries use actual generated PDF files. Includes three products × three modes, held network, edits/approvals, hidden/zero compatibility, transaction failure, same-tick duplicate confirmation and a real second tab changing shared IndexedDB at submission.
- Production PWA: current scoped implementation passed the full offline reload → create/share → reload → reconnect scenario. SW assets and command identity survive as required.
- `git diff --check` passed; shared useSharePdf/print-receipt have no changes; purchase uses the existing renderer and source ownership. All final checks and the Phase checklist are linked from codingDO 10_Daily/2026-12-04 2.md.

Verdict: ship — the complete payment is committed before any automatic share, while existing approval and immutable-command boundaries remain enforced. Deployment is a separate action; physical-device share-sheet/printer compatibility is not claimed by these local tests.

## Release preflight — 2026-12-05

The user authorized pushing all pending workspace changes to `main`, including the independent header-button update, and running Supabase DB push.

- `npm run verify`: exit 0; **2,236 passed / 2 existing skips**, including the subsequent scrutiny regressions. Lint, typecheck, source/import guards, auth-outage, production build, service-worker and bundle checks passed (first load 313.1/320 kB).
- `npm run test:ui-smoke`: **44 passed**. Deployment environment validation passed without printing values.
- Verified linked hosted project `LanFlow` (`psxwhhwjmolqperxrlzj`). Supabase CLI 2.118.0 `db push --linked --dry-run` and `db push --linked` both reported the remote database up to date with no pending migrations, seeds or roles.
- Release logs are ignored files under `output/purchase-payment/release-20261205-*`. These checks do not claim a completed Vercel deployment or physical-device printing test.
