# Lao PDF Business Logic / Route scrutiny — 2026-12-16

## Intent and scope

Ensure purchase/queue PDF language, money, cancellation and font delivery work through the existing call graph. Keep the existing renderers, sharing policies, branch settings and authorization; no new API or database changes are needed. This is smaller than introducing a second PDF pipeline.

## Experiment ledger

### S1 — Cancelling while the optional font module loads

- Repro: `tests/lao-receipt-scrutiny.spec.ts` holds the dynamic module boundary, confirms the loader is reached, aborts the job, and races settlement against 200 ms. Before the fix it returns `still waiting for chunk` instead of `AbortError` (`output/lao-scrutiny-cancel-red.log`). The held module is released in cleanup to avoid an orphaned promise.
- Trace: `usePurchasePdfShare` / `useSharePdf` sets a controller and retains its busy lock until PDF generation settles → `receiptCanvas` waits on a bare dynamic import → user abort does not settle that import → the sharing hook cannot release busy yet. This occurs before an iframe or font request exists.
- Ranked hypotheses: (1) the import boundary ignores abort; (2) a font HTTP request ignores abort; (3) iframe/font readiness cleanup is blocked. Disproof first: use fake DOM objects with no iframe and do not resolve the loader, so neither HTTP nor iframe work can begin. The failure persists, eliminating (2) and (3). The source await is the narrowed fail path; a DOM debugger cannot reach a DOM stage that never begins in this deterministic boundary repro.
- Minimal fix: reuse the existing `abortable` helper around the dynamic import. The browser can finish downloading its shared code independently while the cancelled PDF job settles immediately.

### S2 — A damaged TTF poisons later attempts

- Repro: first font response has a 12-byte TTF-like header but no usable font; the next response is a valid local Noto face. Before the fix the first attempt rejects but the next also produces no PDF (`output/lao-scrutiny-font-red.log`).
- Debugger first: pause Chromium at the `cache.get(file)` line. First read: zero cached characters; second read: 16 base64 characters from the damaged font. There was only one Lao HTTP request across two failed attempts.
- Ranked hypotheses: (1) unvalidated decoded content is cached; (2) the server repeatedly serves damaged data; (3) the old iframe retains failed FontFace state. Disproof first: request capture shows no second fetch, and each failed render removes its iframe. This eliminates (2) and (3), confirming the cache boundary is wrong.
- Minimal fix: decode the fetched bytes with `FontFace.load()` before adding them to the reusable base64 cache, preserving cancellation and the existing error message. Header checks remain a cheap early rejection of login HTML and unrelated responses.

## Dead code and Route trace

- Strict `tsc --noEmit --noUnusedLocals --noUnusedParameters --incremental false` produces no unused diagnostics (`output/lao-scrutiny-unused.log`). All new exports were cross-referenced against their production callers, including the dynamic font loader. No unused functions, variables or imports were deleted merely to create a cleanup diff.
- Route scope is the existing branch kip-settings endpoint and middleware/static font paths used by this feature. PDF generation remains client-side. `requireSystemManager` delegates authentication to the existing guarded auth path and rejects insufficient capability; `kip-settings/route.ts` validates UUID, bounds/decodes JSON before RPC, validates rate/revision, uses no-store, and maps database conflicts/permissions/not-found/unavailable into 409/403/404/503. No additional issue was found in this traced route path.
- Middleware keeps exact font/license exceptions, not a public `/fonts/` prefix. The production PWA test verifies allowed files and protected near-miss paths. No Route changes are required for the two fixes.

## Validation

- Focused isolated passed 15/15, including the held-import cancellation regression (`output/lao-scrutiny-isolated.log`).
- Focused actual browser/component/font tests passed 9/9, including recovery from the damaged TTF and the earlier sharing/cross-branch regressions (`output/lao-scrutiny-browser.log`).
- Full `npm run verify` passed: 2,439 isolated tests/two existing skips, lint/types/source-size/import/auth-outage/production build/SW/bundle (`output/lao-scrutiny-verify.log`). Bundle limits remained unchanged: initial 315.8/320 KiB; Payroll 122.9 KiB raw/28.8 KiB gzip.
- Whole UI smoke passed 85/85 (`output/lao-scrutiny-ui-smoke.log`); production PWA/anonymous font routes/real offline PDF passed 1/1 (`output/lao-scrutiny-pwa.log`).
- Post-fix strict unused check exited 0 with no diagnostics (`output/lao-scrutiny-unused-final.log`). `git diff --check` passed.

Verdict: ship — both reproduced failures are fixed, regression and offline gates pass, and no additional Route or unused-code issue remains in this feature's traced scope. Local only; no commit/push/deploy or database changes.

## Round 2 — follow-up scan (2026-12-16)

- Intent/smaller alternative: retain the existing PDF/render/share/settings paths. No second pipeline, additional configuration, refactor or source change is justified by this review.
- Trace: `RubberBillsModule.tsx:272` selects language once before reading a snapshot; `bill-display.ts:149` retains revision/offline snapshot gates; `bill-display.ts:205` keeps interbranch receipts Thai and escapes user fields. Currency payment and amount text stay presentation-only.
- Trace: `WeighingQueueModal.tsx:118` rejects a previous-day queue at commit; `WeighingAppointmentModal.tsx:106` retains draft-day checks, Web Locks, reservation and rollback/commit; keyed queue modals and sharing-hook aborts retain branch/owner scope.
- Trace: `print-receipt.ts:99` still aborts a held optional import; `receipt-fonts.ts:22` still verifies font decoding before cache. Prior cancellation and damaged-font regressions were exercised again.
- Route: the kip-settings handler validates authorization/UUID, bounded input, rate/revision and database error mapping; `src/middleware.ts:37` still makes only the exact public font paths anonymous. Protected near-miss paths were checked against a real production server.
- Dead code: strict `tsc --noEmit --noUnusedLocals --noUnusedParameters --incremental false` exited 0 with no diagnostics; exports were checked against production callers. No dead code to delete (`output/lao-scrutiny-round2-unused.log`).
- Verification this round: domain/queue/settings-route tests 56/56 (`output/lao-scrutiny-round2-isolated.log`), actual renderer/component/FSC browser tests 11/11 (`output/lao-scrutiny-round2-browser.log`), production middleware/font/offline PWA 1/1 (`output/lao-scrutiny-round2-pwa.log`). `git diff --check` passed. Full verify was not repeated because production source did not change; the previous 2,439-test gate remains the preceding round's evidence.
- Findings: no additional reproducible business-logic, Route, unused-code or performance defect in the traced feature scope. No implementation changes or new tests were needed.

Round 2 verdict: ship — the traced boundaries and existing edge-case regressions pass; no new fix is required.
