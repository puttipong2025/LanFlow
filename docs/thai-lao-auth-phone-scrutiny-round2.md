# Thai/Lao Auth scrutiny, round 2 — 2026-12-16

## Intent and smaller alternative

Check direct Route calls, partial failures and transaction timing while preserving
the account identity and existing phone-change boundary. Reuse the existing Auth
failure classifier and database guard; no new retry service or account workflow
is necessary.

## Trace, controls and ranked hypotheses

1. `src/lib/server/auth-access-failure.ts` classifies a returned Auth API 429 as
   expired authentication. The phone Route then maps this to password rejection,
   missing account or conflict depending on the stage, and the password Route
   reports a wrong password. Compare identical error shapes with statuses 401,
   422, 429 and 503 to distinguish rate limiting from genuine credential failure.
2. A malformed provider error shape could explain the results instead. The
   installed Auth SDK declares `over_request_rate_limit`, and the debugger sees
   the expected numeric `status=429`; the 401/422/503 controls pass with the same
   shape. This alternative is ruled out.
3. Route authorization/Origin checks could reject the repro before Auth. All
   requests use a same-origin header and a fixed authenticated actor, and
   different Auth stages yield 400/404/409 rather than a preflight 403. This
   alternative is ruled out.
4. `private.guard_sms_phone_change` compares expiry to transaction-stable `now()`.
   A transaction that starts before expiry and waits can use expired preparation.
   The existing valid-ticket and already-expired-at-transaction-start controls
   distinguish this from a missing or bypassed guard. The new regression sets
   expiry to wall-clock time inside the transaction and waits 10 ms before update.

The Node inspector can attach to the classifier. No PostgreSQL procedure debugger
is configured, so the database failure is traced through the real trigger, ticket
row and the documented transaction-stable versus wall-clock SQL functions. No
application instrumentation or production fixtures are added.

## Experiment ledger

| Run | Change / experiment | Result | Conclusion |
| --- | --- | --- | --- |
| R0 | Whole-project strict unused/type check and affected-call-site search | Exit 0; affected exports are used | No proven dead symbol/import to remove |
| R1 | `tests/phone-auth-round2.spec.ts` before fix | 5 failed / 3 passed | Reproduced wrong classification and phone/password Route responses for Auth 429 |
| R2 | SQL suite plus wall-clock expiry regression, with migration injected inside a rollback transaction on isolated test DB | 25 passed / 1 failed: expired update threw no exception | Confirmed live trigger accepts preparation that expired after transaction start |
| R3 | Inspector function-call breakpoint at `classifyAuthClaimsFailure` | Numeric 429 reaches classifier; result 401 | Narrowed the Auth fail path to the shared classifier |
| R4 | Run status 401/422/503 disproof controls separately | 3 passed | Genuine credential failures and outages are already distinguished; 429 is the missing retryable case |
| R5 | Treat Auth 429 as retryable in the existing classifier; use wall-clock ticket creation/expiry in the pending migration; focused Auth/phone/admin tests | 102 passed | Throttling is retryable across verification/lookup/update and all previous identity/error controls still pass |
| R6 | Re-run SQL rehearsal with TAP failure detection after expiry fix | 26 passed | Tickets expire by actual time even if the transaction started earlier; valid, duplicate, authorization and revocation controls still pass |
| R7 | Check PostgreSQL procedure debugger, then repeat post-rehearsal reads sequentially | Procedure debugger not configured; fixture UUID count 0; original function restored | Source tracing was necessary for SQL; rehearsal left no persistent migration or fixture |
| R8 | Include existing Auth classifier tests in the isolated gate; run full isolated suite | 2,381 passed / 2 existing skips | Shared classifier behavior remains consistent across application callers and the full suite |
| R9 | Complete `npm run verify` | Exit 0: lint, typecheck, source/import checks, Auth-outage check, isolated suite, production build, service worker and bundle checks passed | Final verification gate passed; first load 314.1 / 320 kB |

## Verification and release

Focused tests: 102 passed. PostgreSQL: 26 passed with TAP failure detection.
Strict unused/type check passed. Full `npm run verify`: exit 0, including 2,381
isolated tests passed / 2 existing skips, build, service worker and bundle checks.
SQL tests rolled back the migration and all fixtures; postflight confirmed the
original function restored and no fixture UUID rows.

Verdict: ship after applying the latest pending Thai/Lao migration before the web
release. No persistent local/Cloud migration, commit, push or deployment was
performed in this scan.

## Findings resolved

- **Guard expiry uses actual time.** In
  `supabase/migrations/20261216010000_thai_lao_auth_phone.sql:18`, the guard now
  compares expiry to `clock_timestamp()`, after acquiring the preparation lock.
  Ticket creation also uses the wall clock. Previously transaction-stable `now()`
  allowed an expired ticket to authorize a phone update when the transaction
  began before expiry. The new SQL regression failed before the fix and passes
  alongside all 25 prior authorization/identity controls.
- **Rate limiting is not credential failure.** In
  `src/lib/server/auth-access-failure.ts:66`, upstream Auth 429 joins the existing
  retryable cases. Callers return their established 503/Retry-After response,
  preserving authentication state rather than reporting a wrong password,
  missing user or duplicate phone. Four Route paths plus direct classifier
  regressions reproduce the previous failure. Genuine 401/422 and 503 controls
  remain intact. The existing classifier tests are now included in the isolated
  CI suite as well.

Subsequent [round 3](thai-lao-auth-phone-scrutiny-round3.md) covers Auth account
creation responses, profile rollback and returned password-write failures.
