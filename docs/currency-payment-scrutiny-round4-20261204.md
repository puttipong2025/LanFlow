# THB/LAK scrutiny, round 4 — 2026-12-04

## Intent and smaller alternative

Check late asynchronous actions and approval Route input boundaries in the unified payment work. Reuse the existing account/branch context token and bounded UTF-8 reader. No new cancellation framework, synchronization subsystem or database owner is needed.

Scope: general/sale create and edit entry, sale-detail viewing, sale PDF sharing, exchange entry, sale-save completion, account/branch transitions and the income/expense approval-decision Route. Unrelated working-tree changes are preserved.

## Dead code

Strict TypeScript unused-local/parameter checks found no unused production symbols to delete. Existing context references and share/queue helpers were traced to real call sites. No compatibility wrapper or export was removed based solely on a local diff.

## Findings fixed

### Late results reopen old-scope forms/details or start a PDF handoff

`src/components/income-expense/IncomeExpenseModule.tsx` reset some state on account/branch change but did not guard the continuations of `openAdd`, `openEdit`, `openSaleDetails`, `shareSaleReceipt` or the sale-save completion. A request started in branch A could finish after switching to B and reopen A's details/edit/payment UI under B's active screen. An already open sale-detail dialog also survived the scope reset. Returning to A did not invalidate an old continuation through ID comparison alone.

The module now reuses its existing context-object identity to fence those continuations, including A→B→A. Stale successful read/confirmation results do not open forms or start sale sharing; stale read errors do not show a toast in the new scope. PDF sharing passes the existing `canHandoff` guard to `useSharePdf`, which checks it at handoff. Sale/general persistence completion avoids updating the new scope's form/page state, and sale details close with the existing reset. Previously authorized persistence is not cancelled or rolled back merely because navigation changed.

Key paths: existing token at lines 75–79; reset at 146; create at 163; detail/edit guards at 195/210; PDF guard at 345/352; sale persistence/sync guards at 365/376; exchange entry at 493 and general completion at 871. The source-size ratchet remains unchanged.

### Approval-decision Route reads unbounded, lossy JSON

`src/app/api/lanflow/income-expense/approval-requests/[id]/decide/route.ts:21` previously used `request.json()` without a byte bound. Invalid UTF-8 in a valid comment was replaced and could reach the approval RPC; finite oversized chunked bodies were consumed in full.

The Route now reuses `readBoundedUtf8Body` with an 8 KiB budget, sufficient for the existing maximum 1,000-character comment including four-byte Unicode. Declared/chunked oversize returns 413, invalid UTF-8 returns 400, and neither reaches RPC. Exact-byte Thai/emoji input still succeeds. Role guard, matching decision/receipt validation and public error filtering remain the existing owners.

## Reproduction and falsification

`tests/currency-scrutiny-round4.spec.ts` executes the production module's handlers through a deterministic React-state/effect harness. It replaces UI/network/hook boundaries, not the parent action functions. Deferred responses, confirmation and sync results control timing without sleeps. These are component-logic tests, not real-browser results. Approval tests execute the real Route, Request streams and bounded reader with auth/RPC boundaries replaced.

Ranked scope hypotheses:

1. Old continuations mutate the currently mounted module after scope reset. Inspector paused before the edit setter with captured location A and current location B, then observed the old edit reopening.
2. The reset never runs. The harness flushes the real effect at each transition; a response completing after that reset still reopens the old state.
3. ID checks alone suffice. A→B→A controls reproduce, requiring context identity rather than only final IDs.
4. Ordinary async behavior is broken by the harness. Same-scope view/edit/PDF/create/exchange and save controls pass with the same deferred responses.

Route alternatives: authorization or JSON validation might stop the invalid body. Authorized requests containing a valid decision/comment shape reached RPC with replacement UTF-8, while normal/malformed-JSON controls retained their existing behavior. Both declared and finite chunked oversize reproduce independently of Content-Length availability.

## Experiment ledger

| Run | Observation | Conclusion |
| --- | --- | --- |
| Initial component harness | SweetAlert default-import loading failed outside the usual browser build | Replaced that unrelated notification boundary; no production fix based on this failure. Tightened dialog detection to target the actual detail shell. |
| Original code with completed repro | 24 failed / 8 controls passed | 21 late-state/reset cases and three Route boundary cases fail; ordinary same-scope and valid JSON controls pass. |
| Strict unused baseline | Exit 0, empty diagnostics | No deletion justified. |
| Initial Inspector harness | Extensionless TSX resolution failed in standalone Node | Added a process-local transpilation loader for the probe only. |
| Inspector before fix | Captured branch A, current branch B; reopenedOldEdit=true | Confirms stale continuation rather than a missing network response. |
| Minimal fixes | Focused 73 passed | 32 new cases and existing approval acknowledgement/error controls pass. |
| Same Inspector after fix | reopenedOldEdit=false | The stale continuation returns before the edit setter. No production instrumentation added. |
| Strict unused after fix | No diagnostics | No orphan symbols introduced. |
| Full repository verification | npm run verify exit 0; 2,190 passed / 2 existing skips (41.9s), build/SW/bundle passed | Required gates pass; first load remains 313.0/320 kB. |

Logs: `tmp/kip/currency-scrutiny4-before.log`, `currency-scrutiny4-inspector-before.log`, `currency-scrutiny4-inspector-after.log`, `currency-scrutiny4-after.log`, `scrutiny4-unused-after.log`, `currency-scrutiny4-verify.log`.

## Verification boundary

Focused: **73 passed**, including 32 new cases. Full `npm run verify` exit 0: lint/typecheck/source-size/import-direction/auth-outage, **2,190 passed / 2 existing skips**, build/service-worker/bundle passed. Strict unused checks also passed. Source-size checks retain the existing grandfathered baselines. This round changes application logic/Route input handling, with no SQL/migration/main Local/Cloud writes. Original SQL and real-browser results remain historical baseline, not new executions in this round.

Verdict: ship within the reviewed scope; reproduced late-state and Route-boundary failures are fixed and required repository checks passed. No deployment was performed.
