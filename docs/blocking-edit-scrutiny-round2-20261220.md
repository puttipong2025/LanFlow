# Blocking edit scrutiny, round 2 — 2026-12-20

Intent: verify that read cancellation, timeout reporting, modal cleanup and route-to-form boundaries preserve the edit contract after the first audit.

## Simpler-alternative pass

Keep the single native-dialog helper. Its deadline race is necessary for reads that ignore cancellation; replacing it with only AbortController would restore the indefinite-lock case. The correction is the order of two statements, rather than another state machine or per-module timeout implementation.

## Repro and trace

`tests/blocking-edit-ui.spec.ts` executes the actual transpiled helper in Chromium. Freeze browser time, start an edit read whose abort listener resolves immediately, then advance 30,001 ms. Before the fix the result is `success`, not the timeout error. A second listener rejecting with `cancelled` replaces the intended timeout message as well.

Trace: timer → `controller.abort(error)` → abort listener synchronously settles read → `reject(error)` settles timeout → Promise.race selects the read's earlier settlement. The dialog closes in both cases; the bug is the result sent to the caller, which can proceed to a form after its deadline.

## Hypotheses and ledger

1. Native-modal cleanup or Escape handling corrupts the result: all four normal/nested success/failure controls pass, ruling this out for these cases.
2. A generic timeout bug or fake-clock artifact prevents timer execution: the abort-insensitive stalled-read control times out correctly, ruling this out.
3. Read settlement during abort outruns the timeout promise: both resolve-on-abort and reject-on-abort fail deterministically while the five controls pass. Source tracing confirms synchronous abort dispatch and Promise.race ordering.

Fix: reject the timeout promise before dispatching abort. The same AbortSignal still cancels the underlying request, and existing finally cleanup remains unchanged.

## Route and dead-code scope

Rechecked the sale-detail parser and auth/location checks, WEX identifier/role/detail mapping, queue draft identity/product/location checks, export-option permission guard, and the money-transfer detail RPC seam. No new route change is justified by this round's reproduced failure; it occurs in the shared client helper before route results are handed to the form.

Before the fix: both abort-settlement cases failed and all five browser controls passed. After the two-statement ordering correction: **278 tests passed**, including both new regressions, the existing modal/timeout cases, bill-handler cases and related route/business checks. Strict TypeScript unused checks, changed-file ESLint, source-size and diff checks passed. No additional confirmed dead code was found or removed.

Verdict: ship the corrected deadline ordering; timeout now wins even when cancellation settles a read synchronously. This is scoped verification, not a claim that every application route is defect-free. No production data, unrelated region-migration documents, push or deployment were performed by this audit.
