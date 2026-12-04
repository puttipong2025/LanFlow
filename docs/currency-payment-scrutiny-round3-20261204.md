# THB/LAK scrutiny, round 3 — 2026-12-04

## Intent and simpler approach

Check confirmed-command/approval state propagation in the unified payment work, retaining existing RPCs, queues, caches and source ownership. Clearing an obsolete derived field and invalidating existing query roots is smaller than introducing another payment/read-model subsystem.

Traced paths: update command → background/sync acknowledgement → confirmed receipt → scoped feed cache → native amount display; approval Route acknowledgement → approval hook success callback → dashboard queries. Owner/branch queue partitions and existing account/branch reset guards were also inspected. Unrelated working-tree changes are preserved.

## Dead code

Strict unused-local/parameter checks found no production symbols to remove. Currency cache helpers, approval callbacks and compatibility owners remain reachable. No deletion is justified solely by an export not appearing in a local diff.

## Findings fixed

### A confirmed allocation retains native effects from the previous feed revision

`src/lib/income-expense/feed-cache.ts:29` merged existing row data with the newly acknowledged command. The command replaces currencyPayment but contains no cashEffects, leaving the previous derived cashEffects intact. `src/components/income-expense/IncomeCurrencyActions.tsx:49` prioritizes that derived field over recalculating from the confirmed allocation.

Example: previous actual payment 1,000 THB + 600,250 LAK; confirmed correction 2,000.42 THB + 0 LAK, revision 2. The cached row carried the new allocation but still displayed the previous native amounts, until a successful feed refresh. Confirmed exchange-rate changes had the same defect.

The confirmed-row projection now clears the old derived cashEffects. The existing native display computes both legs from this revision's confirmed allocation and cost. The exact same receipt/cache owner remains in use. Other owners' cache entries are untouched; pending commands do not become confirmed through this change.

### Successful income and cash-delete approvals do not invalidate native money views

`src/hooks/useIncomeExpenseApprovals.ts:311` and `:335` refreshed approval/feed/stock or transfer queries, but omitted dashboardSnapshot, dashboardMoneyHistory and dashboardBranchSummaries. The branch-summary query explicitly has infinite staleTime (`src/hooks/useDashboardOverview.ts:33`), so a previously loaded summary can remain stale after money is approved.

Both matching-success callbacks now invalidate those three existing query roots. Active consumers refetch through React Query; inactive consumers are marked stale for their next read. Existing matching-decision validation remains the gate: malformed or unconfirmed acknowledgements refresh the approval queue only and do not mark money views as changed. No additional polling/timers/endpoints were added.

## Reproduction and falsification

Artifact: `tests/currency-scrutiny-round3.spec.ts`, exercising real QueryClient entries and production cache/approval functions. RPC/auth transport is replaced only at the external boundary. No database writes are required.

Ranked hypotheses for stale native row amounts:

1. Existing derived cashEffects survives the object merge. Inspector captured the old effects and new allocation together, and the returned object retained both.
2. The server/receipt is still old. Controls assert the new allocation and revision 2 in the same confirmed row, disproving this.
3. The wrong account/branch cache is patched. The actual scoped query contains the confirmed row; another owner's query is unchanged.
4. The display formatter is stale. The wrong derived field already exists before rendering; the display's documented precedence explains the symptom.

Approval alternatives: wrong query-key names or an unconfirmed decision. Tests seed the actual dashboard prefixes, including the owner suffix on branch summaries, and run both matching and malformed acknowledgements. Only the matching controls expose the missing invalidation; malformed acknowledgements correctly leave financial queries unchanged.

## Experiment ledger

| Run | Observation | Conclusion |
| --- | --- | --- |
| Strict unused baseline | Exit 0, no diagnostics | No proven unused local/import to delete. |
| Original implementation, new repro | 9 failed / 2 controls passed | Six direct native allocation cases, one exchange correction and two successful-approval cases reproduce. Invalid acknowledgement controls pass. |
| Initial Inspector harness attempts | Standalone helper default-import and extensionless TypeScript resolution failed | Harness environment failures; product code unchanged. Used a process-local TypeScript loader with the same compiled production source. |
| Inspector before fix | Old effects 1000 THB/600250 LAK coexist with new allocation 2000.42 THB/0 LAK and survive return | Confirms the merge fail path before editing production. |
| Minimal fixes | Focused 67 passed | New cases plus existing cache/history/approval acknowledgement tests pass. |
| Same Inspector after fix | Old derived effects are absent; confirmed allocation remains | Existing native fallback can use the correct revision. No production instrumentation added. |
| Strict unused after fix | Exit 0, no diagnostics | No orphan imports/locals introduced. |
| Full repository verification | npm run verify exit 0; 2,158 passed / 2 existing skips (45.3s), build/SW/bundle passed | Required gates pass; first load 313.0/320 kB. |

Logs: `tmp/kip/currency-scrutiny3-before.log`, `currency-scrutiny3-inspector-before.log`, `currency-scrutiny3-inspector-after.log`, `currency-scrutiny3-focused.log`, `currency-scrutiny3-verify.log`.

## Verification boundary

Focused: **67 passed** including 11 new cases. Full `npm run verify` exit 0: lint/typecheck/source-size/import-direction/auth-outage, **2,158 passed / 2 existing skips**, build/service-worker/bundle checks passed. Strict unused checks also passed. This round changes application cache behavior only, with no SQL/migration/main Local/Cloud writes. The original browser/SQL results remain historical baseline and are not new runs in this round.

Verdict: ship within the reviewed scope; the reproduced state-propagation defects are fixed and the required repository gate passed. No deployment was performed.
