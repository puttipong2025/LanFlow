# Cassava business logic / route scrutiny, round 2 — 2026-12-02

Intent: verify remaining shared settings, approvals, exports, branch receipts and combined bonus seams, preserving one calculation, numbering and financial workflow.

Smaller alternative: reuse the existing scoped helpers and cursor structure. Do not add a second receipt route implementation or refactor unaffected business modules.

## Experiment ledger

| Run | Experiment | Observation / conclusion |
| --- | --- | --- |
| 1 | Read settings save → shared wrapper → propagation triggers → effective policy / response. | Apparent cassava edit-window drift is disproved: existing `propagate_purchase_global_controls` synchronizes both products and revisions. No change justified. |
| 2 | Trace exports list/detail/mutators, approvals and individual input / persisted intent. | Existing SQL filters, immutable source products, scoped detail query and two-product bonus validation remain authoritative. No new reproducible defect here. |
| 3 | Trace branch receipt GET → cursor decode / owner / destination / search → scoped SQL page. | Cursor omits product, unlike the export feed. Candidate pagination boundary; reproduction pending. GET/POST also have no exception boundary. |
| 4 | Four runnable production-module regressions fail: opposite-product cursor accepted; emitted cassava cursor lacks product; rejected RPC escapes both GET and POST. Same-product cursor succeeds first. | Deterministic reproduction; no real rows or browser cache involved. |
| 5 | Node Inspector pauses at the cursor binding conditional: request cassava, cursor defaults rubber, owner/destination/search all match, handler returns 200 and calls RPC once (`debugger-before.log`). | The failure is the missing product condition, not another cursor field. |
| 6 | Disproof controls: five existing branch receipt tests pass, including canonical UUIDs, valid search, returned database diagnostics and stale conflicts. Read-only SQL definition already filters `e.product_type=private.purchase_product()`. | No cross-product row disclosure established; defect is reuse of the other product's page position. Returned errors are handled; thrown dependencies need an exception boundary. |
| 7 | Strict TypeScript unused scan passes. Read-only full SQL definition of `save_rubber_approval_control` has `result jsonb` declared but no assignment/read. | Remove that single unused local through forward 15; do not rewrite the already-applied original migration. |
| 8 | Four new regressions pass; full branch-receipt module suite 18 pass. Final isolated suite 1,802 pass / 2 existing skips; lint, strict unused TypeScript and source/import gates pass. | Legacy receipt responses, canonical UUIDs and ordering remain intact; both product pagination controls work. |
| 9 | Dedicated SQL suite after forward 15: 102 files / 2,782 assertions pass. Production build, Service Worker and bundle checks pass (172 offline assets; 309.0 / 320 kB). Actual anonymous/invalid-session route audit 114 pass. | No new SQL behavior, build or auth regression established. |
| 10 | Applied only forward 15 on Local after validated archive: 36,924,346 bytes, SHA-256 `7e265f560531a1a709b7e80e5f6cd6a8598f185ac72523079b5f298462505fe5`. Same-transaction hash proof matches all 146 public/private/Auth tables; 47,479 rubber / 0 cassava bills. Full CLI schema dump differs by the one removed declaration after whitespace normalization. | Existing test data and cron settings preserved; no reset/seed or Cloud write. |
| 11 | Built-server browser/PWA/bonus/concurrency suite: 6 pass. Actual authenticated requests through both aliases accept their own cursor and return 400 for the other product's cursor; anonymous aliases remain denied. Mixed offline upload, reload, shared numbering and combined bonus controls remain green. | Cursor fix verified through middleware, auth, handler and real scoped SQL, beyond the module test boundary. |
| 12 | Four updated vault notes pass scoped audit and exact readback; Daily checkboxes unchanged. Stopped only the owned port-3007 server and disposable test stack. Application Local login 200 / anonymous auth 401; only queue/dashboard cron active, fifteen product forwards and 47,479 rubber / 0 cassava bills. Diff check clean. | Review evidence saved; ordinary Local remains available for manual testing. |

## Resolved findings

- `src/app/api/lanflow/rubber-bills/branch-receipts/route.ts`: a product-unbound cursor could skip to another product's page position. Serialize optional cassava product and compare it before querying; missing metadata retains legacy rubber behavior.
- Same route: a rejected dependency escaped GET/POST. Preserve existing validation and returned-error mappings, add a small private 503 JSON exception boundary, and avoid leaking diagnostics.
- `public.save_rubber_approval_control`: remove the unused `result jsonb` declaration with append-only forward 15. Strict TypeScript found no additional unused locals, parameters or imports.

Verdict: ready for Local testing; both bugs reproduced and fixed with passing regression / real-route evidence. Actual operating values and Cloud rollout remain separate release steps.

Ranked hypotheses: (1) absent product binding; (2) absent cursor product serialization; (3) unscoped SQL data read; (4) malformed owner/branch/search; (5) uncontained dependency rejection. Controls/disproofs eliminate 3 and 4; debugger and failing tests confirm 1, 2 and 5.

Mutating tests must use the disposable purchase-product stack; application Local with imported business data is not a test fixture. Database forwards are limited to reproduced database defects or proven dead SQL declarations.
