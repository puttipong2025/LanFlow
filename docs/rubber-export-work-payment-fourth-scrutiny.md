# REX business logic and routes: fourth scrutiny

Reviewed locally on 2026-12-02. Goal: check the existing REX/payment route-to-database flow for unused application code, incorrect retries, authorization gaps and error/refresh failures after the third scrutiny.

Simpler alternative: keep the existing implementation when the reviewed paths and runnable controls hold. Another service, retry mechanism or lock layer would add surface without a reproduced problem. This review adds no application or SQL changes.

## Trace and verification ledger

| Path and claim | Evidence from this review | Result |
| --- | --- | --- |
| Queue/detail GET → auth → branch-scoped RPC → response contract | `src/app/api/lanflow/rubber-export-payments/route.ts:8`, `[id]/route.ts:10`, `src/lib/rubber-exports/payment-contract.ts:7` and `:17`; traced active-user/location checks in the current detail/workspace database functions. Focused tests cover cardinality, unique identities, branch mismatch, invalid money/timestamps and malformed success data. | Holds in the checked paths. |
| POST → strict operation/revision → selected payment/cancel/decision RPC → identity-matched result | `src/app/api/lanflow/rubber-export-payments/[id]/route.ts:24`, `src/lib/rubber-exports/payment-contract.ts:28`. Existing focused tests reject operation coercion, invalid revisions and mismatched result identities before reporting success. | Holds; no new dispatch flaw reproduced. |
| Failed database transport → opaque JSON response | `src/lib/server/rubber-export-payment.ts:4`; focused tests execute the new payment handlers and all 12 original REX handlers with throwing database dependencies, and preserve authentication rejection. | Holds; internal database diagnostics are not returned by these fallbacks. |
| Offline action → immediate rejection; committed action → independent refresh | `src/hooks/useRubberExportPayments.ts:34` and `:45`; `src/components/QueryProvider.tsx:24` supplies no mutation retry defaults, and `src/lib/auth-fetch.ts:16` does not retry writes. Existing real MutationObserver test checks offline rejection instead of a reconnect write; refresh-failure test preserves committed success. | Holds; no automatic financial replay introduced. |
| Payment/cancellation/decision → branch fence → current authority/state → one financial outcome | `supabase/migrations/20261201110200_rex_payment_read_and_lock_hardening.sql`, `20261201110700_rex_payment_authority_and_revision_guards.sql`, `20261201110900_rex_payment_decision_retry_after_fence.sql:8`; traced current definitions in `supabase-schema.sql`. Fresh nine-case PostgreSQL suite checks duplicate payment, stale cycles, row-first deadlock control, report races, permission revocation, integer boundary and all identical/opposing decision combinations. | All nine passed; identical decisions replay and opposing decisions conflict. |

The scoped TypeScript reference scan checked 67 exports and unused local/import diagnostics. No unused application declarations were found. Only Next.js HTTP handlers and `dynamic` registration exports lack explicit source consumers; these are framework entry points and must remain.

## Receipts and limits

- `output/rex-round4-export-scan.json`: 67 exports, no unused application declarations.
- `output-rex-round4-route-tests.log`: 16 passed.
- `output-rex-round4-concurrency.log`: nine passed using disposable schema-only databases, removed by the fixture harness. The populated application database was not reset.
- The third review's full pgTAP 2,680 assertions, full concurrency 58 and prior frontend/build receipts remain historical evidence. They were not rerun in full for this unchanged-source review.
- No application code, migration, dependency or test change was needed. No commit, push or Cloud/Production action was performed.

Verdict: **ship the reviewed local implementation**, because the traced contracts and real concurrency controls pass with no new actionable finding. Production release remains a separate action; this verdict is bounded to the REX/payment paths above.
