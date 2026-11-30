# Admin permissions second scrutiny — 2026-11-30

Intent: verify branch-scoped approval permissions and the API/database name contract after the first scrutiny fixes. Simpler-alternative pass: existing shared capability helpers and queue checks already express the desired authorization; no additional role, endpoint or approval engine is needed. Correct only proven contract gaps.

Experiment ledger:

1. Full strict TypeScript unused-local/parameter scan passes. New and existing permission helpers have actual production callers; no unused declaration is proven.
2. Trace follows header approval entry → modal queue → feed API/RLS → queue admission → worker/current actor scope → underlying approval implementation. Standalone approval does not change system-manager helpers. Price/group settings continue requiring manager/exact Super Admin authorization.
3. Live catalog confirms `update_super_admin_self_name` still trims before collapsing SQL whitespace. PL/pgSQL debugger extension `pldbgapi` is unavailable, so use the exported live function plus a transactional direct-RPC test; JavaScript route debugging cannot reach this SQL-only seam.

Hypotheses, ranked for falsification: (1) SQL trims before whitespace collapse and can persist a blank normalized name; (2) an existing CHECK constraint rejects it; (3) RPC authorization prevents any direct authenticated call; (4) only the application parser disagrees while stored values remain canonical. The direct regression includes valid whitespace/Unicode controls, profile preservation and audit counts; all test changes roll back. Repro is in `supabase/tests/scoped_rubber_approval_access_test.sql`.

4. Pre-fix direct RPC regression: **41 pass / 6 fail**. Whitespace-only ASCII and Unicode names are persisted as a single space and add success audit rows; valid padded names retain surrounding spaces. BOM padding also differs from the route. This disproves CHECK-protection and parser-only hypotheses. Catalog confirms authenticated callers may execute this guarded RPC, and a scalar SQL differential confirms collapse-then-trim yields empty while trim-then-collapse yields one space. The role/self-name guard remains correct; only normalization changes.

5. Minimal forward fix: migration `20261130020000_normalize_super_admin_self_name.sql:12` folds BOM and SQL whitespace before trimming, so whitespace-only direct calls fail before updating the profile or inserting audit. The migration preserves the existing role/self-account guard, atomic audit and grants. Transactional fixed run: **47/47 passed**, all changes rolled back.
6. Applied only the new migration locally, then reran seven relevant SQL files: **205 assertions passed**. Actual approval create/update/delete, cancellation, branch RLS, queue admission/execution/revocation and date-rule boundaries remain covered. The affected RPC definition in `supabase-schema.sql` is refreshed from the local export; unrelated snapshot objects are preserved.
7. Route/capability/approval tests: **149 passed**. Strict project-wide unused-local/parameter scan passes. No new unused function, variable or import was found, so nothing was deleted in this second pass.

Finding **[P2] direct self-name RPC accepted whitespace-only names**: `20261130010000_scoped_rubber_approvers_and_self_name.sql:110` trimmed ordinary spaces before folding whitespace. The direct function could therefore persist an effectively empty name and success audit despite the route parser rejecting that input. Evidence: six failing direct-RPC assertions, with the valid-name, authorization and approval controls passing. Fixed in the forward migration above, with exact profile/audit preservation assertions.

Verdict: **ship the corrected source and reviewed migrations through the normal release process**. The confirmed direct-RPC validation gap is fixed and regressions pass. No Cloud migration, deployment or source commit was performed in this pass.
