# Thai/Lao Auth scrutiny, round 4 — 2026-12-16

## Intent and smaller alternative

Check malformed inputs, repeated phone changes and the existing Route side
effects. Reuse the current guard and isolated password verifier; distinguish the
privileged lookup from user-credential verification and close successful verifier
sessions before rejecting a mismatched identity. A new auth abstraction is not
needed for these two control-flow changes.

## Trace and ranked hypotheses

1. The phone Route uses the actor-credential error classifier for a privileged
   `getUserById` call. Returned service credential 401/403 errors then fall into
   target-not-found 404, though the actor already passed authorization. Distinguish
   actual target 404 from privileged dependency failures using fixed error shapes.
2. A synthetic lookup error could differ from the SDK/provider. A read-only call
   against isolated local Auth with a valid anon token returns 403/`not_admin`
   and no user, confirming the privileged-authentication failure shape.
3. Self phone verification returns PASSWORD_REQUIRED on a successful login for
   another UUID before signing out its isolated temporary session. This fails
   closed for writes, but leaves the successful verifier session unclosed.
4. Malformed input or duplicate submissions could bypass early validation or
   mutate generation/trust unnecessarily. Controls verify no admin construction
   for malformed bodies and no prepare/update for unchanged Thai/Lao phones.
5. A failed sign-in must not trigger logout as though a temporary authenticated
   session existed. Compare successful matching/mismatched UUIDs with rejected
   credentials; successful cleanup must remain local to the verifier session.

## Experiment ledger

| Run | Change / experiment | Result | Conclusion |
| --- | --- | --- | --- |
| R0 | Call-site review and strict whole-project unused/type check | Exit 0 | No proven unused import, variable or function to remove |
| R1 | `tests/phone-auth-round4.spec.ts` before fixes | 3 failed / 7 passed | Lookup 401/403 incorrectly return 404; successful mismatched verification does not sign out |
| R2 | First inspector harness | Harness syntax error before application execution | No application evidence from that run; correct harness and repeat |
| R3 | Negative controls and isolated native Auth read | 7 controls passed; native Auth returns 403/`not_admin`, no user | Malformed/unchanged/actual-404 paths are sound; provider error is real |
| R4 | Corrected Node inspector breakpoints at the actual lookup and UUID-check branches | Lookup status 403 → Route 404; mismatched UUID with error=null → Route 400 and signOut=0 | Both failure paths are directly observed in production source |
| R5 | Repeat all seven disproof controls after source tracing | 7 passed | Matching verification cleans up, rejected credentials create no cleanup, malformed/repeated requests do not write |
| R6 | Close every successful isolated verifier session before UUID rejection; separate privileged lookup failure from target absence | 128 focused tests passed | Actual target 404 remains 404; service credential failure is retryable; rejected mismatched identity leaves no business writes and requests local-session cleanup |
| R7 | Real isolated Auth sign-in for mismatched UUID through production Route, followed by Auth session table read | Route 400, zero business admin clients, temporary session count 0; fixture deleted | Verified actual cleanup rather than only a mocked signOut call |
| R8 | Final full gate isolated suite | 2,403 passed / 2 existing skips; production compilation succeeded | Tests pass; final build/type/tracing/PWA completion has not yet been collected |
| R9 | Collect completed full gate on next review | Exit 0; final build/type/tracing, offline manifest, service worker and bundle checks passed | Full verification is complete; first load 314.1 / 320 kB |

## Verification and release

Focused tests: 128 passed. Strict unused/type check passed. Native privileged
lookup probe was read-only; the separate temporary-session probe created one
isolated Auth fixture and removed it after verifying cleanup. No schema,
persistent migration, Cloud write or deployment was performed. Full project
verification completed with exit 0, including 2,403 isolated passes / 2 existing
skips, final build, PWA/service-worker and bundle checks.
Verdict: ship after applying the pending Thai/Lao migration before web release.
Verification log: `%TEMP%/lanflow-phone-round4-verify.log`.

## Findings resolved

- `src/app/api/lanflow/admin/users/[id]/phone/route.ts:33`: actual lookup 404 stays
  target-not-found; other privileged lookup errors now return 503/Retry-After.
  Invalid service credentials no longer masquerade as a missing employee.
- `src/app/api/lanflow/admin/users/[id]/phone/route.ts:28`: successful isolated
  verification is signed out locally before UUID mismatch rejection, closing
  its temporary session without changing the actor's browser session or allowing
  any business admin write.

## Round 5 — repeat review

Goal: verify the changed Thai/Lao Auth paths without expanding the implementation.
The smaller-alternative pass retains the shared phone normalizer and existing
Route/database guard; no new abstraction or schema is needed.

Traced `src/lib/phone.ts`, `src/hooks/use-auth.ts`, `src/app/api/lanflow/admin/users/route.ts`,
`src/app/api/lanflow/admin/users/[id]/phone/route.ts`,
`src/app/api/auth/password/route.ts` and the shared authorization/error boundaries.
Checked malformed inputs, unchanged-phone retries, matching/mismatched UUIDs,
temporary-session cleanup, duplicate provisioning, returned/thrown failures,
profile rollback and password-copy publication through the existing focused suite.

Focused regression rerun: 128 passed. Current whole-project strict unused/type
check (`tsc --noEmit --noUnusedLocals --noUnusedParameters`) passed with exit 0;
all affected phone exports have production callers. No new reproducible defect was found and
no production source changed in this review. The previous complete gate is
collected and passed; no full build rerun is needed for unchanged source.
