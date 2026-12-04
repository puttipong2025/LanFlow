# THB/LAK scrutiny, round 5 — 2026-12-04

## Intent and smaller alternative

Check branch currency settings across failed reads, ambiguous writes, conflicts and offline reload. The smaller solution follows the existing BranchProductSettings recovery pattern and reuses the revisioned KIP settings cache. Keep the same settings Route, RPC, role checks and optimistic revision owner; do not add automatic write retries or another settings system.

Also traced payment-dialog submit guards, existing approval payload mapping and native-cache consumers. This round's fixes concern proven settings lifecycle failures, not a redesign of approval presentation. Unrelated working-tree changes are preserved.

## Dead code

Strict TypeScript unused-local/parameter checks passed without diagnostics. Settings cache exports, form callbacks, payment fields and receipt helpers remain reachable. No production symbols were proven unused, so none were deleted.

## Findings fixed

### Failed current reads leave a stale bootstrap draft writable

`src/components/admin/BranchKipSettings.tsx:13` previously initialized the writable form from the location prop. A failed GET displayed an error but retained that value and enabled Save, permitting a PATCH with stale settings despite not having loaded current state. The RPC's revision guard prevents stale revision writes, but does not prevent submitting a stale draft if the revision still matches.

The writable value now starts null, is cleared for each current read and becomes available only after a validated response. Save checks both the disabled UI and the null value inside the handler. Rejected permission/missing-branch writes and failed recovery invalidate that draft. GET/PATCH requests use the existing 15-second AbortSignal pattern so an unresolved transport cannot indefinitely hold the form busy.

### Ambiguous writes are not reconciled, and explicit conflicts need separate handling

The old save catch displayed a generic error without reading authoritative settings after a network error or invalid success JSON. A write may already have committed. Retrying blindly with old revision produces a conflict rather than confirming the user's completed change.

Ambiguous network/invalid-ack/5xx outcomes now trigger one GET, never an automatic second PATCH. If current values match the intended switch/rate and revision advanced, the dialog accepts current state. Otherwise it leaves current values open for explicit review. A failed recovery clears the draft. An explicit 409 is known not to acknowledge this write: it follows a separate refresh branch and stays open even when another writer selected matching values. Permission/missing failures do not trigger ambiguous-commit recovery.

### Confirmed settings do not reach the offline bootstrap cache

The former success path invalidated only the locations query. The main application bootstrap snapshot is maintained separately; an offline reload could still use the old switch/rate even after a successful settings change.

`src/components/admin/AdminContent.tsx:99` now supplies the existing profile owner ID. Validated GET settings and successful/reconciled receipts go through `rememberKipSettings(owner, location.id, settings)` at `BranchKipSettings.tsx:21/24`. The existing account/branch/revision cache and readBootstrapCache merge preserve the latest receipt on offline reload, including after an older tab persists its bootstrap. This does not mutate the live app's branch snapshot; the existing reload-to-apply behavior remains.

## Reproduction and falsification

Artifact: `tests/currency-scrutiny-round5.spec.ts`. It executes the production component's handlers with deterministic React state and supplied transport responses, real settings parsers, real revisioned localStorage cache and real bootstrap-cache merging. These are component/logic tests, not real-browser executions or database writes.

Ranked hypotheses:

1. Stale prop data remains writable after GET failure. A Node Inspector breakpoint in the real save handler showed visible=true/rate=600/revision=1 after the failed read, and an actual handler invocation generated PATCH. The same probe after the fix shows value=null and GET only.
2. A lost reply means the write never happened. Simulated transport loss followed by authoritative revision-2 matching values disproves that assumption; exactly one PATCH and one recovery GET are required.
3. Any matching read should close the dialog. An unchanged revision or explicit 409 must stay open; control tests distinguish these from an ambiguous committed write.
4. Locations invalidation already updates offline bootstrap. The real bootstrap cache, seeded before save and reloaded after, retained old settings before the cache handoff fix. Other account/branch controls remain unchanged.

## Experiment ledger

| Run | Observation | Conclusion |
| --- | --- | --- |
| Strict unused baseline | Exit 0, no diagnostics | No deletion justified. |
| Original code, initial repro | 8 failed / 1 normal-save control passed | Failed-read writeability, missing recovery, conflict/permission draft behavior and offline cache handoff reproduced. |
| Inspector baseline | Save enabled and retains bootstrap value after failed read; PATCH emitted | Confirms the live handler fail path before changing product code. Initial probe expression included a nonexistent state-variable name; inspecting value alone gave the exact state. |
| First fix | 39 focused currency checks passed | Core settings recovery and cache handoff fixed. |
| Added differential controls | 54 passed across new cases, currency and existing purchase-visibility checks | Byte/rate validation, revision cache isolation, offline bootstrap and normal settings flow survive. |
| Explicit 409 + failed refresh differential | One failing case on the first fix | A known conflict could enter ambiguous recovery if its refresh threw. Split the conflict refresh catch so it cannot be accepted as this write. |
| Same Inspector after fix | value=null, disabled=true, GET only | No stale draft is submitted. No production instrumentation added. |
| Final focused differential set | 55 passed including 15 new settings cases | Normal saves, ambiguous outcomes, exact conflicts, permission/offline guards and real bootstrap-cache isolation pass. |
| Strict unused and final changed-file lint | Exit 0, no diagnostics | No orphan locals/imports introduced. |
| Full repository verification | npm run verify exit 0; 2,205 passed / 2 existing skips (47.3s), build/SW/bundle passed | Required gates pass; first load 312.9/320 kB. |

Logs: `tmp/kip/currency-scrutiny5-before.log`, `currency-scrutiny5-inspector-before.log`, `currency-scrutiny5-inspector-after.log`, `currency-scrutiny5-conflict-before.log`, `currency-scrutiny5-focused.log`, `scrutiny5-unused-after.log`, `currency-scrutiny5-verify.log`.

## Verification boundary

Final focused checks: **55 passed**, including 15 new cases. Full `npm run verify` exit 0: lint/typecheck/source-size/import-direction/auth-outage, **2,205 passed / 2 existing skips**, build/service-worker/bundle checks passed. Strict unused and final changed-file lint checks also passed. This round changes the currency-settings component and owner handoff only. The settings Route/RPC/schema remain unchanged; no migration, database, production deployment, commit or push was performed. Historical SQL/browser results from delivery are not new runs in this scan.

Verdict: ship within the reviewed scope; reproduced settings lifecycle failures are fixed and required repository checks passed. No deployment was performed.
