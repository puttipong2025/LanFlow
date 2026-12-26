# Allow simple passwords for Thai and Lao employee accounts

Accepted after user confirmation on 2026-12-26. Employee accounts of every role use the same password policy for Thai and Lao phone numbers: at least eight characters, with no required character classes; passwords such as `admin1234` are accepted when creating an account, resetting another account, or changing one's own password. The example is an acceptance case, not a default password or an instruction to change existing accounts.

The application already enforces eight characters. Align Supabase Auth's minimum with the application and disable `password_hibp_enabled`, since leaked-password rejection conflicts with the requested acceptance case. This intentionally supersedes the HIBP enablement decision in [the 2026-12-24 hardening release](../production-warning-hardening-20261224.md); weak-password error handling remains useful if the provider rejects a password for another reason.

This favors ease of setting passwords over blocking known leaked passwords. It applies project-wide, including privileged accounts. Turning protection back on later does not automatically replace previously accepted passwords. Current-password verification, permissions, account status checks, session revocation, SMS settings and rate limits retain their existing behavior.

Use the [Supabase Auth configuration API](https://supabase.com/docs/reference/api/v1-update-auth-service-config) to save the selected pre-change values, change only the password policy fields and read them back. [Supabase password security](https://supabase.com/docs/guides/auth/password-security) describes the separate length, character and leaked-password controls. Verify acceptance with isolated local Thai/Lao fixtures; production acceptance checks must not change real account passwords.

## Verification and rollout

Applied to the linked production project at 2026-12-26T10:48:28.698Z. Read-back confirmed `password_hibp_enabled=false`, `password_min_length=8`, and `password_required_characters=null`. Only the HIBP flag and minimum length changed; every other Auth configuration field compared equal. All six services reported `ACTIVE_HEALTHY`. The previous values were HIBP enabled, minimum length six and no required character classes; selected-value backups and rollout evidence are in ignored `output/simple-password-policy-20261226/`.

Isolated GoTrue v2.200.0 tests reproduced `422/weak_password` for `admin1234` with HIBP enabled for both Thai and Lao phones. With HIBP disabled and minimum length eight, 24 behavior checks passed across both countries: account creation/login, admin reset/login, self-change/login, rejecting seven-character passwords, and rejecting the old password. Both disposable accounts were deleted afterwards. The 46 existing isolated account-response and phone-auth regression tests also passed. These are local fixture results; no production account was created or password changed for verification.

No web deployment or database migration is needed for the active policy change. The local Supabase minimum is now eight as well. To reverse the hosted policy change, restore only the selected fields from the latest pre-change backup after reviewing the intended policy; re-enabling HIBP affects password acceptance but does not rotate existing account passwords.
