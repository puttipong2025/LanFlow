# Blocking edit scrutiny — 2026-12-20

Goal: respond immediately to edit clicks, block conflicting input while reading, and always release the page on completion or failure.

## Simpler-alternative pass

The native dialog remains justified: central-queue correction and WEX edit can start inside another native modal. A body-level toast or ordinary overlay does not make that parent inert. Keep one shared helper instead of duplicating modal state in six modules.

## Trace

- Income/expense: edit → sale detail loader → GET `/api/lanflow/income-expense/[id]` → authenticated, location-checked active bill and line reads → `parseSaleDetail` → form.
- Money transfer: edit → `loadMoneyTransferDetail` → `get_money_transfer_detail` RPC. Its scoped definition in migration `20261108013000_scope_money_transfer_detail_lookup.sql` checks active user, module access, location access, and non-deleted state.
- Export: edit → parallel detail and available-bill reads → GET `/api/lanflow/rubber-exports/[exportId]` and `/options` → authenticated queries/RPC, product/location constraints and error mapping → form.
- WEX: edit → GET `/api/lanflow/export-vehicle-weigh-bills/[wexId]` → UUID/role guard, scoped detail RPC and response mapper → form, then existing option-loading UI.
- Queue: correct draft → GET `/api/lanflow/rubber-bills/queue?draftCommandId=...` → authenticated draft RPC, identity/product/location validation → client identity check → form.

No new route defect is asserted from these traces. Database-backed authorization was inspected, not exercised against production.

## Hypotheses and experiment ledger

1. Parent-modal layering or Escape handling causes the lock: existing four browser controls pass on main and nested dialogs, ruling this out for the reproduced cases.
2. An unbounded read keeps the blocker alive: deterministic browser clock advances 30 seconds with an unresolved read; the original helper leaves the dialog open. Source trace confirms neither the helper nor generic fetch imposes a deadline.
3. Every bill-edit error is already caught: a runnable extraction of the actual handler makes the local queue precheck reject; the original handler rejects without a toast. Normal checks in the same scope are a passing control.
4. Late data cannot reopen a stale form: defer policy, change the actual navigation-scope ref, then release; the original handler opens the form. The same-scope control opens normally.

Before fixes: three targeted failures and five controls passed. One initial assertion used a cross-realm promise matcher; the harness was corrected to await the real rejection directly, and the failure reproduced with the expected queue-read exception.

## Fixes

- Shared blocker has a 30-second deadline, aborts its read signal and closes in `finally`. The deadline races the operation so an abort-insensitive read cannot leave the page locked.
- Propagate that signal to fetch/RPC and combine it with existing WEX/queue/options cancellation. Export option cache publication respects the combined signal.
- Bill edit catches precheck/deadline errors and rejects late form opening after scope changes or timeout.

Follow-up timeout differential: defer the local queue check until its signal is aborted, then resolve it. The first fix still started one unnecessary policy read. A scope/abort guard before that next phase reduced the count to zero; the guard after policy still prevents late form opening.

The wider first run passed 272/275; three queue tests failed because the loader boundary stub had not been updated to supply its new AbortSignal. After correcting that boundary, all three passed. Final rerun including the extra timeout differential: **276 passed**, including five browser cases and five actual-handler cases. Route tests use controlled server/DB boundaries; they do not establish production-wide correctness.

Strict TypeScript `--noUnusedLocals --noUnusedParameters`, changed-file ESLint, source-size and diff checks passed. All changed production imports/helpers have call sites; no confirmed dead code was found or deleted. No production data mutation, commit, push or deployment was performed.
