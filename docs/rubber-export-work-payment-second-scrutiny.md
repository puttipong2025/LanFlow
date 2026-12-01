# REX business logic and routes: second scrutiny

Goal: reject offline financial actions immediately and keep every existing REX HTTP boundary safe when its database call fails, while preserving known business errors.

Scope is the REX/payment call graph, including existing create/read/edit/verify/revert/delete/options/preview/sale/weight paths and the central payment-cancellation confirmation. The earlier scrutiny receipt remains historical evidence.

Simpler alternative: reuse the existing response mapper and TanStack mutation configuration. No new route framework, payment service or retry queue is needed.

## Reproduction ledger

| Experiment | Failure before fix | Narrowed cause |
| --- | --- | --- |
| Existing REX mapper with `CASH_COUNT_ACTIVE` | HTTP500 instead of409 | Active-count mapping was added only to the new payment routes. |
| Existing mapper with a private relation error | Raw database diagnostics in response | Its unknown-error fallback returns the original message. |
| Real existing create handler with a throwing RPC | Promise rejects instead of JSON500 | Existing REX routes have no outer error boundary. The new payment routes already passed the same contract. |
| Real TanStack MutationObserver, online=false | Financial mutation becomes `paused`; the offline guard does not run | Default network mode pauses before invoking mutationFn, where the guard resides. |
| Real central approval dialog opened online, then device goes offline | Confirmation remains enabled | The opening buttons react to connectivity, but the already-open confirmation does not. |

The ranked hypotheses for the offline case were browser fetch behavior, a stale connectivity prop and TanStack scheduling before mutationFn. The independent query-core test removes browser/network variables, fixes the prop to false and observes the actual mutation state. A valid online payment remains a control; no retries or artificial successful payment responses are used to hide the offline failure.

No production debugger was attached: these failures are reproduced deterministically in the local module harness and the actual query library. Database-derived accounting changes are outside this round; the first review's PostgreSQL tests cover them.

## Fixes

- `src/hooks/useRubberExportPayments.ts:34`: `networkMode: "always"` lets the existing offline guard execute immediately, preventing a paused reconnect mutation. Normal online payments and committed-result refresh handling retain their existing behavior.
- `src/components/income-expense/RubberExportPaymentApprovals.tsx:33` and `src/components/income-expense/RubberExportPaymentQueue.tsx:87`: disable the open confirmation when offline; the central action also checks connectivity before sending. Cancellation remains enabled.
- `src/lib/server/rubber-export-response.ts:28` and `:66`: reuse the active-count conflict mapper and replace the unknown-error fallback with an opaque message. Known branch/report/precision/conflict errors keep their existing statuses and messages.
- All12 existing REX HTTP handlers under `src/app/api/lanflow/rubber-exports/`: use the existing response mapper as an outer exception boundary. No new route framework or replacement business logic was introduced.

The control for the offline tests is the existing online payment/cancellation workflow. Browser tests use actual navigator offline events, real confirmation components and the actual payment hook. The query-core test observes an actual MutationObserver, not a copy of its implementation.

The suspected cross-login query-cache leak was ruled out by the existing full-document login/logout redirects in `src/hooks/use-auth.ts` and `src/app/login/page.tsx`. The suspected direct-RPC SMS bypass was ruled out by `public.check_sms_access` configured as the PostgREST pre-request hook; no redundant security mechanism was added.

## Dead code

All67 scanned REX/payment exports have application references or are Next.js registration exports. TypeScript unused-local/import scanning found no production candidates. No application function, variable or import was deleted in this round.

## Verification receipt

- Focused route/result/hook tests:16 passed; the transport case executes all12 original REX HTTP handlers.
- Focused real browser:8 passed; includes both open confirmation dialogs going offline and a normal online payment cycle.
- Full isolated tests:1,773 passed /2 existing skips.
- Full UI smoke:40 passed.
- Real HTTP authentication route audit:114 passed, preserving the framework route registrations and unauthorized-response behavior.
- `npm run verify`: lint, TypeScript, source-size, import direction, auth-outage, isolated tests, optimized build, Service Worker and bundle gates passed. First load309.8 kB against320 kB budget.
- Language-service export/reference scan and scoped unused-local/import diagnostics:67 exports checked; zero application dead-code candidates. The first unrestricted semantic scan was unnecessarily broad; only that owned scan process was stopped, then the scoped scan completed. No app/test server was stopped by that adjustment.
- Tracked and untracked whitespace checks passed.

No SQL or migration changed in this round. Database/concurrency receipts remain those of the first scrutiny, rather than being reported as newly rerun. No commit, push, Cloud business mutation or deployment was performed.

Verdict: ship locally after the fixes — offline commands now fail immediately and original REX routes preserve the JSON error boundary.
