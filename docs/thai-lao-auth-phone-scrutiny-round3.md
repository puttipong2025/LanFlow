# Thai/Lao Auth scrutiny, round 3 — 2026-12-16

## Intent and smaller alternative

Check account provisioning and its returned-error/rollback contract through
AdminContent → AdminModule → the users Route → Auth creation → profile RPC and
cleanup. Keep the existing provisioning workflow and shared Auth classifier;
classifying known returned errors is smaller than adding another workflow or
changing account storage.

## Trace and ranked hypotheses

1. Known Auth creation errors are thrown into the generic 500 catch. The Route
   therefore hides duplicate-phone conflicts and temporary rate/service failures
   despite their distinct error codes/statuses. The caller can already read
   `errorMessage` and requires no new client contract.
2. Profile RPC or cleanup could overwrite a correctly classified response.
   Disproof: count profile writes/deletes on failed Auth creation; verify returned
   profile errors and thrown RPC failures still roll back the created UUID.
3. Invalid body, branch scope or role checks could fail before Auth. Disproof:
   keep a valid Super Admin body with no requested branches in all differential
   cases; matching requests reach the profile RPC in the rollback controls.
4. Synthetic error codes could differ from real Supabase behavior. Disproof:
   create a temporary Lao account on the isolated local Auth stack, then try a
   duplicate creation and inspect only error code/status; remove fixtures.
5. The password Route might classify failures correctly during verification but
   collapse returned errors at the later Auth password-write stage. Hold
   reauthentication and preflight constant, vary update status 200/422/429/503,
   and check that a failed Auth write never publishes a readable password copy.

## Experiment ledger

| Run | Change / experiment | Result | Conclusion |
| --- | --- | --- | --- |
| R0 | Affected export/call-site review and strict whole-project unused/type check | Exit 0 | No proven unused import, variable or function to delete |
| R1 | `tests/phone-auth-round3.spec.ts` before fixes | 4 failed / 4 passed | Duplicate and retryable creation errors return 500; unknown-error redaction and profile rollback controls pass |
| R2 | Node inspector paused on the real Route's thrown exception | `POST`, `authCode=phone_exists`, response 500 | Traced the known business error into the generic catch |
| R3 | Run unknown-error and returned/thrown profile-failure controls separately | 4 passed | Existing redaction and rollback paths work for the exercised outcomes |
| R4 | Real isolated Supabase Auth duplicate-phone probe | Status 422, code `phone_exists`, no returned user; temporary Auth fixtures deleted | Provider's actual duplicate shape matches the repro; no profile write is involved |
| R5 | Minimal returned-error classification using existing shared helper; focused provisioning/Auth/phone/admin/browser tests | 114 passed | Duplicate creation now returns 409; throttling/outage returns 503 with Retry-After; existing unknown-error redaction and rollback controls still pass |
| R6 | Diff whitespace and source-size checks | Passed | No cleanup/debug probes or oversized source introduced |
| R7 | Add separate password-write-stage regression while initial gate runs | 2 failed / 2 passed: returned 429/503 become 400; successful update and rejected new password behave correctly | Reproduced a second caller that bypasses the shared retryable classifier |
| R8 | Inspector breakpoint at `if (changeError)` in the actual password Route | `status=503`, preflight copy cleared=true, response 400 | Confirmed failure is after verification/preflight and before readable-copy publication |
| R9 | Run password-write 200/422 disproof controls separately | 2 passed | Auth success still publishes the copy; a rejected new password remains a 400 and does not publish a copy |
| R10 | Initial full project gate, before the additional password-write fix | Exit 0 with 2,389 isolated passes / 2 existing skips, build/PWA/bundle passed | Earlier creation fix is verified; final gate must be repeated after the new password-write fix |
| R11 | Classify returned password-write outages with the existing helper; rerun focused tests | 118 passed | 429/503 return retryable 503 with uncertain-outcome guidance; 200/422 and readable-copy controls remain correct |
| R12 | Repeat final `npm run verify` after all fixes | Exit 0; 2,393 isolated passes / 2 existing skips, lint/typecheck/source/import/outage checks, build/PWA/SW/bundle all passed | Complete final code passes the project gate; first load 314.1 / 320 kB |

## Verification and release

Focused tests: 118 passed. Strict unused/type check passed. Final full
`npm run verify`: exit 0, including 2,393 isolated passes / 2 existing skips,
production build, service worker and bundle checks. No application debug probes
were introduced. Native duplicate-phone fixtures on the isolated stack were
removed.

Verdict: ship after the existing pending Thai/Lao migration is installed before
the web release. This round changed no schema and performed no persistent
migration, commit, push, Cloud account change or deployment.

## Findings resolved

- **Account creation response contract.**
  `src/app/api/lanflow/admin/users/route.ts:211` maps `phone_exists` and
  `user_already_exists` to a redacted 409 response. Returned Auth rate/service
  failures use the existing classifier and return 503/Retry-After. Previously all
  of these fell through to the generic 500 catch. Unknown diagnostics remain
  redacted, and no profile or deletion request is made for the exercised failed
  Auth creation results. Existing profile-failure rollback controls still pass.
- **Password-write failure contract.**
  `src/app/api/auth/password/route.ts:129` now uses the same classifier after the
  Auth password update. Returned 429/503 failures produce a 503/Retry-After
  response and guidance to verify the outcome by signing in with the new password
  before trying again. Failed Auth writes do not publish a new readable copy.
  Successful updates and invalid-password 422 responses retain their behavior.
