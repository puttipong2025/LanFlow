# Business logic and route scrutiny, round 3 — 2026-12-03

Intent: verify shared rubber/cassava feed, offline-cache, command-preparation and approval paths without changing the common calculation, numbering or queue.

Simpler alternative: retain the current modules and reuse existing text validation; do not add product-specific command-context handlers or a second queue. Previously fixed queue and branch-receipt boundaries remain covered by their regressions.

## Ledger

| Run | Experiment | Result / implication |
| --- | --- | --- |
| 1 | Read feed cursor/product scope, key layout, local merge and pending-request cache removal. | Product keys append after mode, so existing pending-approval prefix invalidation reaches both products. No change justified. |
| 2 | Trace prepare command → command-context Route → RPC → PostgreSQL text identity. | Route uses UTF-16 length and does not validate PostgreSQL text; central queue separately allows 512 Unicode characters. Reproduction required before fixing. |
| 3 | Inspect approval cache clearing references and settings/numbering/coalescing paths. | Candidate exported helpers have real callers; no deletion justified from an isolated name search. |
| 4 | Two deterministic route regressions fail: 512 ASCII characters accepted then 512 astral Unicode characters rejected 400; NUL reaches mocked RPC instead of returning 400. | Reproduction captures the character-limit and pre-query validation seams. |
| 5 | Node Inspector at input validation: ASCII has 512 units/characters → 200; astral string has 1,024 units/512 characters → 400 without RPC; NUL has 3 units/characters → RPC. Read-only PostgreSQL `length(repeat(chr(128203),512))=512` and queue constraint confirm the contract. | UTF-16 unit count, rather than database character count, explains the difference. |
| 6 | Disproof first: original valid context / forbidden-reference controls both pass; SQL character-length proof passes. The same owner/location, mocked data and endpoint are used for the positive and failing cases. | Not an auth/product/backend fault; fix the input guard using existing `isPostgresText` and bounded code-point length. |
| 7 | AST reference scan covers 51 scoped modules / 158 exported runtime declarations. One candidate: `useRubberPendingApprovalCount`; repository search finds only its declaration and one test, while `RubberBillsModule` actually uses `useRubberBillWorkCounts`. | Remove the obsolete hook, its three now-unused imports and the test of that removed behavior. Preserve the live queue loader and its tests. An initial lexical scanner miscounted template/TSX tokens; replaced with AST traversal before judging candidates. |
| 8 | After the input fix, Node Inspector shows both 512-character controls return 200 and NUL returns 400 without another RPC. Context + queue-route + branch-receipt focused suite: 72 pass. | Original failed cases fixed without altering current command context / authorization / response validation. |
| 9 | After the dead hook removal: 51 scoped modules / 157 exports, no remaining single-identifier candidates. Strict TypeScript unused scan and ESLint pass; full isolated suite 1,803 pass / 2 existing skips. | Only proven unused behavior removed. Initial broader run passed 1,804 before deleting the obsolete hook test; final count is 1,803. |
| 10 | Independent production build, Service Worker and bundle gates pass: 172 offline assets, first load 309.0 / 320 kB. Built-server authentication audit: 114 pass. | No build or route authorization regression established. Full checks ran more slowly under concurrent workstation load but completed successfully; no duplicate run was started while a process was still active. |
| 11 | Dedicated browser/PWA/bonus/concurrency suite: 6 pass. Actual authenticated HTTP through rubber and cassava aliases accepts ASCII/astral references of 512 characters; NUL and 513-character references return 400. | Complete request → middleware/auth → shared handler → real command-context RPC path is verified; offline mixed queue and combined bonus controls remain green. |
| 12 | Atomic vault write/readback and scoped metadata/link/source-path audit pass for the two updated notes. Stopped the owned port-3007 server and dedicated test stack; ordinary Local remains running. | Evidence retained; no unrelated processes or databases stopped. |

## Resolved findings

- Dead code: `src/hooks/useRubberApprovalQueue.ts` exported an unused `useRubberPendingApprovalCount` hook. Removed it plus `useQuery`, `createSupabaseBrowserClient`, `requireSupabaseExactCount` imports and its obsolete test. The active application count comes from `useRubberBillWorkCounts`; the actual approval queue loader remains.
- Input validation: `src/app/api/lanflow/rubber-bills/command-context/route.ts` rejected valid supplementary Unicode references within the queue's 512-character limit and passed NUL to the RPC layer. Use the shared PostgreSQL text guard and bounded Unicode code-point count, returning 400 before querying for invalid inputs. Existing error/permission/command context responses are unchanged.

Verdict: ready for Local testing; reproduced input failures are fixed and the dead hook has no application consumers. No new database forward, Cloud change, commit, push or deployment performed. Existing real cassava operating values remain an operator setup step.

Ranked hypotheses: (1) UTF-16 length mismatch, (2) missing PostgreSQL text validation, (3) product header mismatch, (4) malformed response/outage. Debugger and controls support 1–2 and eliminate 3–4 for this reproduction. No database change is required.

All automated tests in this review use source-module isolation or the disposable purchase-product stack. Ordinary Local's 47,479 imported rubber bills and existing Auth are not test fixtures.
