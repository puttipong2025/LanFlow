# Cassava implementation verification

Latest follow-up (2026-12-03): [round 3 scrutiny](cassava-scrutiny-round3-20261203.md) aligns command-context input validation with PostgreSQL's 512-character contract and removes an approval-count hook with no application callers. No additional database migration or data change is required.

Current follow-up: [round 2 scrutiny](cassava-scrutiny-round2-20261202.md) adds the branch-receipt pagination product boundary, rejected-dependency handling and forward 15 to remove one unused SQL variable. [The first scrutiny](cassava-scrutiny-20261202.md) added forward 14 for queue receipts/corrections/retries. Both preserve the imported Local data (47,479 rubber bills; hashes of all 146 tables unchanged). The earlier acceptance counts and 34,175-row snapshot below describe their original verification points.

## Intent and simpler alternative

Implement the approved two-product purchasing workflow using the existing tables, calculations, numbering, offline queue, financial lifecycle and individual bonus model. Reusing those paths is smaller than duplicating a cassava stack; OCR and weighing queue tools for cassava remain deferred.

## Baseline

- Start: 2026-12-02, HEAD `277a6e5f`; only this session's glossary/design/ADRs were uncommitted.
- No applicable AGENTS.md found in the repository scan. Follow `docs/module-development-rules.md` and the approved design.
- Local application Supabase is available. Feature database work must use a separate disposable database; do not reset the application database.
- Source contracts: `docs/cassava-integration-design.md`, ADR 0118–0120. Progress checklist: codingDO `10_Daily/2026-12-02.md`.

## Trace map

| Behavior | Existing path to extend |
| --- | --- |
| Purchase and offline | RubberBillsModule → useRubberBills → submission/command → numbering-idb + sync_queue → shared coordinator/central queue → sync_numbered_rubber_bill → approval/core → feed/cache/receipt |
| Price and approvals | useRubberBillApprovals/useRubberApprovalGroups → approval-settings/groups routes → price policy/settings/group RPCs → admission and worker price checks |
| Export and receiving | RubberExportsModule/useRubberExports → export routes → candidate/create/replace/verify RPCs → export items + source bills → branch receipt RPCs |
| Money | source bills/export payment → derived income-expense feeds, money transfer sources/bundles, report membership, cash-count locks and dashboard snapshots |
| Bonus | individual API → context/calendar/calculator → original customer purchases + verified export history → employee-day claims/receipts → one result with one count bonus per day |
| Notifications | current-work counts, actionable/Telegram counts, threshold checks and dashboard refresh; existing schedulers remain owners |

## Experiment ledger

Record exact commands, results and disproofs below. A design assertion is not a verification result.

| Run | Change / probe | Result | Conclusion |
| --- | --- | --- | --- |
| B0 | Inspect HEAD, working tree, schema and code paths | Product discriminator absent; price singleton and group uniqueness are not product-scoped | Need schema expansion and explicit product scoping; no feature has been implemented yet |
| B1 | Focused baseline isolated suite | 137 passed; `output/cassava-implementation/baseline-isolated.log` | Existing queue/numbering/controls/individual-route/payment source contracts pass before feature edits |
| B2 | Schema-only clone without privileges | Permission assertions failed; authenticated could not use extensions | Harness dropped ACLs, not a product regression; falsified by preserving source ACLs |
| B3 | Restore schema with ACLs, excluding cron/net extensions only | Restore rejected ACL on excluded cron schema | Exclude cron/net schemas as well; no change to application schema or tests |
| B4 | ACL-preserving clone and repository seed | Controls/history 46 and individual bonus 75 assertions passed; payment test lacked its private control seed row | Schema-only copy needs migration-seeded control data in addition to repository seed |
| B5 | Seed the existing payment control in the isolated DB | Payment suite passed; product foundation migration applied successfully | Baseline reproduction is ready; feature guards and integration acceptance still pending |

| B6 | Foundation guard tests | 25 assertions passed after nesting table-specific trigger fields | PostgreSQL resolves row fields before boolean short-circuit; separate trigger-table branches are required |
| B7 | Clean schema clone `lanflow_cassava_verify_20261202`, migrations 010000–030000 | Applied transactionally; foundation 25, controls/history 46, bonus 75 and export payment 65 passed | Initial replay and old contracts are preserved on an isolated database |
| B8 | Two-product bonus integration | Initial preview failed with BONUS_INVALID; direct canonical inputs were valid | Removed redundant initialization left `jsonb_set` targeting NULL; fix to start from canonical input, not NULL |
| B9 | Product integration after B8 fix | Financial/bonus assertions passed; group creation failed under fixture-imposed immediate constraints | Existing groups require deferred non-empty constraint until membership insert; restore normal deferred mode for that fixture step |
| B10 | Product integration with production constraint timing | 21 assertions passed | Rubber 30 + cassava 100 + once/day count 10 = 140; combined exact replay, pending-cassava block, cash -110000, distinct daily rows and separate groups verified |
| B11 | Metrics migration syntax reproduction | SQL identifiers were used for replacement literals; transaction rolled back | Dollar-quoted literals fixed migration; no partial schema was accepted |
| B12 | Client gates after product wiring | lint passed; types identified alert-label variable outside map scope, fixed to item.kind | Full gates, UI/PWA, concurrency, remaining source paths and final review still pending |

## Final implementation and contract review

The implementation uses the existing purchase/export tables and calculation, numbering, queue, authorization and financial lifecycles. No second offline coordinator, timer, sequence or bonus subsystem was introduced. Product filters precede operational paging; financial membership remains shared. Cassava manual entry, price approval, exports/WEX, receiving, stock metrics, weight alerts, reports, transfer receipts and combined individual bonuses are wired end to end. OCR and weighing/appointment tools remain outside the approved first release.

| Review finding | Minimal correction and evidence |
| --- | --- |
| Live receive/pay used the bounded operational feed and search, beyond the dated feed initially patched | `20261202100000_purchase_product_operational_money.sql:1` separates product source identities before paging. `20261202110000_purchase_product_legacy_feed_keys.sql:1` preserves the legacy `rubber:` sort-key convention with a namespaced cassava source ID. Integration exercises both actual RPC paths; browser API totals remain 1,000 for five original purchases. |
| Shared transfer references and print details still assumed rubber | `20261202120000_purchase_product_transfer_receipts.sql:1` includes persisted product in receipt sources. `src/hooks/useMoneyTransfers.ts:179` maps it, `MoneyTransferSourceDetailsModal.tsx` and `money-transfer-print.ts` label actual products. `src/lib/money-transfer-export-details.ts:6` resolves the authorized persisted source before choosing its route, rather than using the active tab. |
| Retired branch bonus accepts a single rate and could evaluate cassava | `20261202130000_purchase_product_legacy_bonus_fence.sql:1` refuses new assessments selecting cassava or omitting actual cassava purchases in their period, directing the caller to individual bonuses. Existing public receipt replay/read paths remain intact. Both negative product controls and eight legacy batch races pass. |
| A new API talking to a pre-product backend could admit cassava through a legacy write function | `src/lib/server/auth.ts:153` validates capability version/readiness shape for every authenticated cassava request before a handler can write. Unconfigured but versioned backends still allow settings management. The policy handler reuses that result rather than making a duplicate capability RPC. Four actual direct/queue handler regressions failed before the fix and pass afterward; two positive readiness controls preserve management. Rubber requests do not acquire this extra RPC. |
| A second browser Supabase client would introduce another Auth refresh owner | Retained the single existing browser client; product scope is applied to the relevant query or request. Shared header approval counts use one RPC for both products in `usePurchasePendingApprovalCounts.ts`, on the existing cadence. |
| Price configuration through scoped views lost SQL base-table behavior | Explicit group `GROUP BY` fields and composite conflict targets preserve CRUD. Cassava starts unconfigured at zero; settings remain accessible but purchasing requires readiness. Actual browser configuration proves the rubber price is unchanged. |
| Mobile status select overflowed at 320px | The bill status label/select can shrink with `min-w-0` and flex sizing. Browser screenshots at 320/390/1280 and document overflow assertions pass. |
| Replacing product words around interpolated user data could rename branches/customers | Product copy is applied to static labels. Receipt and export title tests preserve names containing ยาง. |

The scope-reduction pass retained the two-product context and existing services. A generic product framework, duplicated queues, per-product permissions and a second bonus store were unnecessary. No additional reproducible product defect remained in the traced paths after the fixes above.

## Verification receipts

- Full SQL: **101 files / 2,759 assertions / zero failures**, dedicated full Supabase test stack; `output/cassava-implementation/fresh-db-summary.json`. Product foundation has 35 assertions, integration has 44, including independent settings/groups, actual stock/financial sources, WEX mismatches, receipt/return preservation, combined bonus readiness/replay, paid work and legacy-client fences.
- Legacy database concurrency: **58 passed** on the explicit disposable target using `scripts/run-purchase-product-concurrency.mjs --seed`; `isolated-legacy-concurrency.log`. After the final legacy bonus fence, its **8 affected batch races** passed again in `legacy-bonus-races.log`. The new product suite adds three real concurrency cases for day claims, exact retry and export-history locking.
- `npm.cmd run verify`: **1,794 isolated passed / 2 existing skips** plus lint, types, source size, import direction, Auth outage, build, service worker and bundle checks. `verify-final-capability.log` includes the final backend compatibility controls; do not add counts from repeated runs.
- Existing UI smoke: **40 passed** (`ui-smoke-final.log`). Route authorization: **114 passed** (`routes-capability-final.log`), plus actual anonymous requests through the cassava aliases in the product browser suite.
- Real product browser/PWA acceptance: **6 cases** combine price readiness/configuration, scoped routes and deferred-tool visibility, 320/390/1280 layouts, mixed-product offline outbox and two-tab contention, offline reload/PDF/download, reconnect without duplicate numbers, shared receive/pay totals, actual two-rate bonus confirmation and cassava export source navigation, plus the three SQL races. See `browser-capability-final.log` for the final run. `cassava-offline.pdf` is a generated PDF with a cassava filename; its rendered 80mm receipt was visually inspected for the product label, number, 100kg and 200-baht total. This is not a claim of a physical mobile share sheet.
- Clean pre-feature schema replay applied the forwards transactionally; focused original queue/bonus/payment and product suites passed. The final two forwards were additionally applied/tested on that same isolated replay database. A final fresh reset of the disposable full stack replayed all thirteen product migrations; its migration history reports 13 and the preparation push reports up to date.
- Offline manifest: **172 assets**. Initial page JavaScript: **308.0 / 320.0 kB**. Existing polling/query contract tests pass; the change does not add another coordinator or weight checker. No production latency improvement is claimed.

## Local data safety and test-harness recovery

The first twelve forwards were applied in one ordinary Local transaction after an archive backup of public/private/Auth/history: **22,697,874 bytes**, SHA-256 `cf83d7e0a522e67c23d1766d1d4245623e1c9d2cb77378aca3d875dcfbca3da2`. Archive indexing and comparison of **146 legacy tables** passed; the new product fields, new settings row and two catalog entries are explicitly excluded from the legacy comparison. All **34,175 original rubber bills** remained; cassava had zero bills and an unconfigured zero price.

A later broad legacy concurrency invocation was mistakenly targeted at ordinary Local. Its maintenance tests changed historical rows and left fixture/state changes. The run was stopped; its failed/incomplete result is **not** acceptance evidence. A second current-state archive was retained, the original backup was validated in a separate staging database, and only the changed legacy table data was recovered in a controlled transaction. `local-recovery-receipt.json` proves all **146 legacy table hashes/counts matched**, with all twelve product migrations retained. Cron job 37 was restored to its original enabled state; other jobs remained disabled. The incident did not involve Cloud. Subsequent broad races ran only against the disposable stack, including a separately redirected direct PostgreSQL port. Generated test copies are excluded from application TypeScript compilation via an explicit output-artifact boundary.

The final legacy bonus fence was then backed up and applied separately on ordinary Local with **146 unchanged table proofs** (`local-legacy-fence-receipt.json`), bringing the total to **13 product migrations**. Its backup is 22,788,935 bytes, SHA-256 `cf0aa62c5c6a4c0496d179846cacc7730eef49b40c5d3a51832225de55783d31`. `supabase-schema.sql` was refreshed from the actual full Local CLI dump after all thirteen forwards, retaining extension/publication metadata and normalizing whitespace only.

## Delivery verdict

**Ready for the operational configuration/release step:** implementation and Local verification cover the approved workflow. Real cassava prices, allowances, groups, weight thresholds and bonus inputs remain user-controlled and unconfigured; do not infer them from rubber. The Daily activation checkbox remains open for that reason. Physical mobile share-sheet behavior, Cloud migration, commit/push and application deployment have not been performed. Follow [the rollout/recovery runbook](cassava-rollout-runbook.md).

At handoff, the final workspace-environment build passed, the owned port-3007 server was stopped, the disposable Supabase stack was stopped with its backup, and five owned temporary database copies (including the data-recovery staging copy) were removed. Ordinary Local remains running with 34,175 rubber bills, zero cassava bills, thirteen recorded product forwards and unconfigured cassava; cron enablement is unchanged. Screenshots/PDF and verification receipts remain in ignored `output/cassava-implementation/`. Four changed vault notes passed scoped audit/readback; the Daily has 54 checked tasks and one open operational-values task.
