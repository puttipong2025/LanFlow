# Thai/Lao Auth scrutiny — 2026-12-16

## Intent and smaller alternative

Ensure Thai/Lao account phones preserve identity through login, provisioning,
phone change and password verification. Keep the existing normalizer and guarded
Auth update: another provider, another country service or a profile migration
would add complexity without fixing the seams found here.

## Trace and ranked hypotheses

1. `src/app/api/auth/password/route.ts`: verified credentials flow into the
   actor's service-role password update without comparing returned Auth UUID.
   A wrong/missing user with no Auth error must not authorize a write. Disproof:
   matching UUID must still succeed with the same test dependencies.
2. `src/lib/phone.ts` → `AccountSecurityControls`: country inference accepts a
   local `0302123456` as Lao, while the existing default normalizer treats it as
   Thai. Reopening and saving can reinterpret the identifier. Disproof: explicit
   `+856302123456` must continue to select Laos.
3. `users/[id]/phone/route.ts`: preparation and update failures all return 409,
   losing the distinction between database/Auth outages, lost authorization and
   duplicate phones. Disproof: real `INVALID_PHONE` / `phone_exists` conflicts
   must remain 409, with no update after failed preparation.
4. `auth/password/route.ts`: admin client construction is outside its error
   boundary, so a dependency/configuration failure escapes the JSON contract.
   Disproof: successful construction/matching reauthentication must still work.

No production instrumentation is needed. Inputs, returned UUID/error, and
dependency construction are the independent controls; requests use fixed UUIDs
and synthetic responses. Database/SMS state is not involved in these reproductions.

## Experiment ledger

| Run | Change / experiment | Result | Conclusion |
| --- | --- | --- | --- |
| R0 | Whole-project `tsc --noEmit --noUnusedLocals --noUnusedParameters`, plus call-site search for all phone exports | Exit 0; every new export has production callers | No proven unused symbol/import to remove |
| R1 | New regression artifact `tests/phone-auth-scrutiny.spec.ts`, before fixes | 6 failed / 3 passed | Reproduced country inference, missing UUID check, outage/authorization status collapse |
| R2 | Inspector source-line breakpoint on transpiled normalizer | Reached wrapper rather than function scope | Probe location insufficient; no application code changed |
| R3 | Inspector function-call breakpoint on `getPhoneCountry` | `input=0302123456`, international=false, localPattern=true, result=LA | Confirmed the country-inference branch directly |
| R4 | Run disproof controls only: matching UUID, `INVALID_PHONE`, `phone_exists` | 3 passed | Failures depend on identity/error branch rather than general mock or route setup |
| R5 | Admin-client constructor throws after matching reauthentication, before fix | 1 failed with escaped exception | Confirmed construction occurs outside JSON error handling; matching-user control in R4 still passes |
| R6 | Apply minimal fixes, run focused phone/password/admin/browser tests | 77 passed | All reproduced failures and disproof controls pass; no new provider, schema or profile rewrite |
| R7 | Production UI/hook in Chromium; repeat strict whole-project unused check | 6 UI tests passed; unused/typecheck exit 0 | Existing Thai country stays Thai when reopening; explicit Lao account stays Lao; no dead symbols identified |
| R8 | Full verification isolated suite, diff whitespace and debugger-probe cleanup checks | 2,369 passed / 2 existing skips; diff clean; no application debug probes | Regression fixes remain consistent with the entire isolated suite |
| R9 | Finish `npm run verify` | Exit 0: lint, typecheck, source/import checks, Auth-outage check, isolated suite, build, PWA/service-worker and bundle budget all passed | Final code passes the project verification gate; first load 314.1 / 320 kB |

## Findings resolved

- **Major — verify the same account before a self password change.**
  `src/app/api/auth/password/route.ts:80` now compares the returned Auth user UUID
  to the acting user's UUID. Before the fix, a successful verification for a
  different UUID, or no user with no error, proceeded to the actor's password
  update. Regression verifies rejection before any admin client/write, with a
  matching-account success control.
- **Major — preserve the original country on legacy local profiles.**
  `src/lib/phone.ts:3` now infers Laos only from an explicit country prefix.
  `0302123456` overlaps the two local formats: guessing from its local digits
  selected Laos on edit and could change the identity on save. UI regression
  confirms the existing local profile stays Thai and explicit Lao stays Lao.
- **Route correctness — distinguish outages, conflicts and lost authorization.**
  `src/app/api/lanflow/admin/users/[id]/phone/route.ts:37` maps preparation
  `FORBIDDEN` to 403, `INVALID_PHONE` to 409, and infrastructure failures to 503
  with Retry-After. Auth update outages now also return 503; phone conflicts stay
  409. Before the fix all returned preparation/update errors collapsed to 409.
- **Route resilience — contain admin client construction errors.**
  `src/app/api/auth/password/route.ts:90` constructs the client inside its existing
  preflight try/catch. Before the fix a constructor/configuration exception
  escaped instead of returning the stable JSON/no-store error response.

## Verification and release

Focused tests: 77 passed. Chromium UI tests: 6 passed. Strict unused/type checking:
passed. Complete `npm run verify`: exit 0 with 2,369 isolated tests passed and 2
existing opt-in skips. No production instrumentation remains.

Verdict: fix-then-ship issues are resolved locally; release still requires the
previously prepared Thai/Lao phone migration before the web deployment. This
scrutiny changed no schema and applied no persistent database migration. No
commit, push, Cloud write or deployment was performed.

Subsequent [round 2](thai-lao-auth-phone-scrutiny-round2.md) covers upstream Auth
rate limiting and wall-clock expiry of the pending phone-change migration.
