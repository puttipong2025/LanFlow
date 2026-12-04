# Cassava business logic and route scrutiny — 2026-12-02

Goal: keep rubber and cassava operations isolated by product while retaining one numbering, calculation, offline queue and financial workflow.

Simpler alternative: retain the current shared modules; delete only demonstrably unused runtime values and close existing product checks at their missing seams. No second queue, generic routing framework or speculative refactor.

## Experiments

| Run | Change / observation | Conclusion |
| --- | --- | --- |
| 1 | Strict TypeScript unused locals/parameters scan, exit 0 (`output/cassava-scrutiny-20261202/unused-before.log`). Search found `PURCHASE_PRODUCTS` referenced only by its own type declaration. | No compiler-detected unused imports/parameters; runtime constant can become a direct union type. |
| 2 | Read-only inspection of live Local SQL definitions and uploader/route call paths. POST and list scope products; get/draft/manage do not. Accepted receipt polling omits product headers; event receipt matching omits product. | Candidate seam; reproduction required before changes. Local business data remains untouched. |
| 3 | Three deterministic production-module tests fail: wrong-product GET returns 200; accepted cassava GET header is null; opposite-product terminal receipt removes the pending intent. Initial test harness omitted a queue partition; corrected the harness and reran, same three behavioral failures. | Reproduced without browser routing or cache. |
| 4 | Node Inspector breakpoint at the real GET row validation: request product null (legacy rubber), returned product cassava, command UUID matched; handler returns 200. Log `debugger-before.log`. | Debugger reaches the missing boundary; no production instrumentation required. A preliminary standalone debugger harness needed its unused numbering dependency supplied. |
| 5 | Disproof first: existing canonical legacy PATCH control passes. Dedicated SQL own-product rubber GET passes, opposite-product GET/list/count/retry assertions fail; retry changes the other product version, causing later expected-version control to abort. Transaction rolls back. | Actor/branch permission and UUID correctness do not enforce product; persisted SQL guard is necessary, API checks alone cannot prevent mutations. |
| 6 | Small forward migration 14 scopes get/draft/manage; API checks response product, uploader carries product on polling and binds terminal receipt to the intent product. | Verification pending; no extra queue or wire receipt rewrite. |
| 7 | Queue production-module tests: 105 pass, including both directions of product mismatch, list/notices, admission and refresh acknowledgements, retained pending intents and accepted cassava polling. | All deterministic failures are green; legacy queue controls remain green. |
| 8 | Dedicated SQL full suite: 102 files / 2,782 assertions pass, including 23 new queue scope assertions. Branch-denial control initially used a manager allowed all branches; removed that privilege in the fixture before checking denial. | Same-product retry/draft/retirement and compacted receipt controls pass; cross-product commands cannot mutate the other product. |
| 9 | Initial Auth-outage / route attempt shared ordinary dev `.next` artifacts and produced false 404/500s. Repeated on independent source copies: login renders with zero upstream requests, all 114 route authorization tests pass. An initial build copy omitted shared Edge types and PostCSS; complete copy builds successfully. | Test environment collisions, not a business-code regression. Ordinary Local `/login` 200 and anonymous `/api/auth/me` 401 rechecked. |
| 10 | Isolated production build, SW and bundle checks pass: 172 offline assets, first-load JS 309.0 / 320 kB. Real dedicated browser/PWA and bonus/concurrency suite: 6 pass, including mixed-product offline/reload/reconnect. | Header and receipt guards work end-to-end; no new queue or numbering series. |
| 11 | Applied only forward 14 to ordinary Local after validated 36,923,152-byte backup (SHA-256 `2be5434d7919c74338a927effaefc3380974a0923b1a133df99490b4579893e7`). Same-transaction proof: all 146 public/private/Auth table hashes unchanged; 47,479 rubber / 0 cassava bills. Cron settings restored. CLI schema dump normalized; only three function definitions differ from the prior snapshot. | No seed/reset or automatic test mutations touched application Local; Cloud unchanged. |
| 12 | Final strict unused TypeScript, ESLint, source-size/import-direction and diff checks pass. Full isolated suite: 1,798 pass / 2 existing skips. Five updated vault notes pass scoped metadata/link/source-path audit and exact readback; Daily checkboxes remain unchanged (activation values still open). | The fix is verified; no further unused imports/parameters or reproducible scoped defects established. |

## Findings resolved

- Dead runtime `PURCHASE_PRODUCTS` constant: no runtime consumers; replace its type-only use with the exact two-member union in `src/lib/purchase-product.ts`.
- Cross-product queue read/correction/retry/retirement: `get_rubber_queue`, `get_rubber_queue_draft`, `manage_rubber_queue` now check persisted `product_type`; route response validation also binds product on GET/list/draft/POST/refresh/PATCH. Existing actor/branch checks and optimistic versions remain in place.
- Accepted cassava polling lost its header, and opposite-product receipts could acknowledge a pending IndexedDB intent. `src/lib/rubber-bills/central-sync.ts` retains the product header and validates outer receipt identity before reconciliation. Legacy rubber with absent product metadata still works; historical result/fingerprint bytes are unchanged.

Trace coverage includes middleware rewrite → authenticated product capability → shared queue handlers/RPCs → persisted job → worker → browser outbox acknowledgement. Reviewed the shared policy/export/financial/bonus seams against the existing product integration tests; no additional reproducible defect was established. This is scoped verification, not a claim that every repository path is defect-free.

Verdict: ready for Local testing. Cloud rollout still needs all fourteen reviewed forwards and the normal release step; actual cassava operating values remain unset.

## Ranked hypotheses and falsifiers

1. Missing persisted product predicates let a valid same-branch command be read or retried from the other product. Disproof: SQL already denies the identical command with the opposite request header.
2. A receipt with the opposite product can acknowledge an IndexedDB command. Disproof: existing identity validation rejects it even when every UUID matches.
3. Accepted cassava polling loses product identity. Disproof: capture the outgoing GET and find the cassava header supplied by another layer.
4. The issue is a route alias/cache artifact. Disproof: reproduce against the real handler/module with a fixed header, no router or cache.

Mutating database verification must target `supabase_db_lanflow-purchase-product-test`, never ordinary Local or Cloud. Legacy rubber without product metadata is a mandatory control.
