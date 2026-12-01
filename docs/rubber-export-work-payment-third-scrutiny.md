# REX business logic and routes: third scrutiny

Goal: distinguish identical retries from competing cancellation decisions under a real branch-lock wait, while retaining current authorization, financial revision and HTTP contracts.

Simpler alternative: reload the existing request record after acquiring the existing branch fence. A new idempotency table, request identifier or mutation service is unnecessary for this case.

## Trace and reproduction ledger

`RubberExportPaymentQueue`/central approval → payment POST route → `decide_rubber_export_payment_cancel` → initial request read → branch lock → permission recheck → request-state branch → payment lock/update → response validator.

| Experiment | Observed before fix | Implication |
| --- | --- | --- |
| Two identical approve commands, second starts while first holds the fence | First commits; second raises `REX_CONFLICT` | The second command uses the pending request record captured before waiting. |
| Two identical reject commands with the same barrier | Same false conflict, payment remains paid | The problem is request freshness, not the approved-payment state transition alone. |
| Opposite decisions | Must retain one winner and reject the competitor | Refreshing state must not turn an opposing command into a successful replay. |

Ranked hypotheses: stale request state before the fence; a payment-revision mismatch; generic branch authorization failure; or a JSON/route mapping error. Real PostgreSQL sessions and an observed lock wait isolate the stale-record path. Both same-decision cases fail even though sequential same-decision retries already have a successful-return branch. Opposing decisions are the disproof/control cases.

The local harness uses actual branch locks and `pg_stat_activity` barriers rather than timing-only sleeps. No debugger was attached to a Production session. Every case verifies the final request status and exact payment revision; successful replay must not increment it again.

## Fix and controls

`supabase/migrations/20261201110900_rex_payment_decision_retry_after_fence.sql:8` reloads the request immediately before the existing decided-state branch, after the branch fence and current-permission check. It also returns not-found if the request disappeared while waiting. Existing mutation row-lock order is unchanged.

The first read is still necessary to select the branch fence and reject an absent request. The second read is necessary to inspect the latest committed status after a possible wait; it is not dead or redundant code.

Before the fix, both identical-decision cases failed and both opposing-decision controls passed. After the fix, the focused nine-case PostgreSQL suite passed. The four races also check the final financial amount and exact revision in the final full suite. The opposing command still returns `REX_CONFLICT`; a same-command replay cannot apply a second payment-state change.

## Dead code

Current reference and scoped unused-local/import checks cover 67 REX/payment exports. No application unused function, variable or import was found. Next.js handlers and registration exports remain, as they are framework entry points.

## Final verification receipt

- Full PostgreSQL regression: 99 files / 2,680 assertions passed against the isolated test project.
- Full database concurrency: 58 cases passed, including the nine focused REX races and all four identical/opposing decision combinations. The focused nine-case run also passed independently.
- Focused payment route/result tests: 16 passed. TypeScript and targeted ESLint passed.
- Database lint: no errors in public/private schemas. Generated schema snapshot matches the local schema. Tracked diff and untracked source whitespace checks passed.
- Dead-code scan: 67 exports checked, no unused application declarations found. Framework route exports are retained.

Verdict: the reproduced stale-decision bug is fixed locally. Identical decisions replay the committed result without another financial/revision change; opposing decisions still conflict. Migration109 is applied locally only. This round changes one database function through a forward migration; HTTP/client behavior is retained from the verified second scrutiny. UI/build gates from that review were not rerun for this SQL-only fix. No commit, push or Cloud/Production release was performed.
