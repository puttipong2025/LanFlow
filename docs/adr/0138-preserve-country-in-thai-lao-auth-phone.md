# ADR 0138: Preserve country identity for Thai and Lao account phones

- Status: Accepted (user confirmation 2026-12-16)
- Date: 2026-12-16

## Context

Accounts use Supabase phone/password authentication. Login previously treated every
leading zero as Thai, while provisioning accepted explicit international phones.
Phone changes were Thai-only in both the API and database guard. Rewriting every
existing Thai profile phone would also change identifiers displayed in history and
stored in offline workspaces.

## Decision

Offer Thai and Lao country selection in login, employee creation and phone changes.
Use the selected country for local input; explicit country codes take precedence.
Send E.164 to Auth. Keep Thai profile phones in their existing local form and store
Lao profile phones with `+856`, consistently on creation and change. Do not bulk
rewrite existing accounts. Preserve explicit international account input accepted
by the old normalizer for compatibility; no additional country selectors are added.

Keep the existing mobile-only phone-change policy, extending it to Lao 20 mobile
numbers (eight subscriber digits) and 30 mobile numbers (seven or eight subscriber
digits). Phone changes retain UUID, permissions and password, and use the existing
Super Admin guard, audit and session/browser generation invalidation.

## Consequences

Thai accounts retain their profile identifiers and offline ownership. Lao phones
retain country identity across account management and password reauthentication.
Profile display has two representations, so consumers must use the shared
normalizer rather than assume all profiles contain a ten-digit Thai number.

Deploy the forward database migration before the web release. The migration only
replaces the two existing phone-change functions; it does not rewrite user data.

## References

- [Supabase phone/password API](https://supabase.com/docs/reference/javascript/auth-signinwithpassword)
- [ITU Lao numbering notification](https://www.itu.int/dms_pub/itu-t/oth/02/02/T02020000750001PDFE.pdf)
