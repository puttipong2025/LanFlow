# Cron / Dashboard scrutiny — 17 December 2026

Scope: the two incident migrations, their SQL consumers, history-retention
status/management routes, and Dashboard configuration, refresh, snapshot and
branch-summary routes. This is a follow-up to the database fixes documented in
`auth-outage-database-fixes-20261217.md`.

## Intent and simpler-alternative pass

Keep retention progressing under continuous arrivals and reduce Dashboard
intermediate I/O without changing financial results. Resetting a cursor only
when a scan is empty or short still cannot guarantee progress when new arrivals
fill every batch; a finite cycle boundary is load-bearing. For route fixes,
reuse the existing bounded UTF-8 reader, validation primitives and auth layer.
Read back the body branch through the existing authenticated Supabase client
instead of re-entering GET with an unrelated query and authenticating twice.

## Trace

- pg_cron -> cleanup_scheduler_history -> retention setting lock -> fixed cycle
  upper bound -> bounded runid scan -> terminal/expired row lock with SKIP LOCKED
  -> DELETE -> private progress row -> scheduler summary -> retention response
  validator -> management UI. Cursor metadata remains private.
- Config GET -> manager auth -> settings / thresholds / active locations /
  snapshot -> runtime DTO validation -> private no-store JSON.
- Config PUT -> manager auth -> bounded JSON -> typed nullable thresholds and
  unique stock IDs -> atomic save_dashboard_manager_config -> validated save
  receipt -> validated read of the saved body branch.
- Refresh POST -> role and location guard -> bounded JSON -> dashboard-refresh
  Edge function -> queue RPC -> background claim/rebuild -> version receipt.
  The route acknowledges only a positive safe integer requestedVersion.
- Snapshot/branch-summary GET -> auth and scope -> RPC -> response validation.
  Branch-summary auth is now inside its existing exception boundary.

## Findings fixed locally

1. `src/app/api/lanflow/dashboard/config/route.ts`: Number(null), Number(false),
   Number("") and Number([]) could become zero. Merely saving an interval changed
   the valid disabled purchase threshold from null to zero. Preserve explicit
   null, reflect it in DashboardAlertThresholds, require numeric JSON types,
   enforce the PostgreSQL numeric(14,2) range/scale and reject duplicate stock
   IDs case-insensitively before mutation.
2. The same PUT saved body.locationId and called GET(request), which reread the
   query locationId. A missing query produced 400 after a successful write; a
   different query returned another branch. Read back the body branch with the
   authenticated client instead.
3. Config/refresh transport or auth rejection could escape the route. A config
   save also exposed raw database diagnostics as 400. Return opaque no-store
   unavailable responses, preserve known business/permission denials, and catch
   branch-summary auth rejection inside its existing boundary. Request parsing
   is bounded to 128 KiB for config and 4 KiB for refresh.
4. Config and snapshot reads could return successful incomplete/null objects;
   refresh could return 202 without a usable version; a missing save receipt
   could be hidden by a later successful read. Shared runtime validators now
   reject those cases before success is reported. Normal initial snapshots with
   a null summary and complete calculated snapshots both remain supported.

## Dead code

`tsc --noEmit --noUnusedLocals --noUnusedParameters` found no unused declarations
or imports in the checked repository. Call-site searches confirmed the scoped
hooks and their query-key constants are used. Next route exports and cron/RPC
entry points are runtime consumers, not dead declarations. No unrelated API or
SQL function was deleted. The config route's old type assertion/import was
replaced by runtime validation.

## Experiment ledger

| Run | Change / control | Result / implication |
| --- | --- | --- |
| R1 | Strict unused check before changes | Pass; no unused-code deletion warranted. |
| R2 | Original routes: 10 deterministic scenarios | Valid control passed; 9 failed for the traced coercion/readback/transport/contract cases. |
| R3 | Initial fixes plus existing retention/branch route tests | 53 passed; denied calls and known contracts remained intact. |
| R4 | Validate actual Cloud DTO shapes, read-only administrative SQL with an actor | All 36 snapshots and a manager config passed. This is contract compatibility, not a signed-in browser or RLS test. |
| R5 | Original snapshot route versus fixed route | Valid control: 200/200; null RPC body: 200/503. |
| R6 | Missing save receipt with otherwise successful reads | Red: returned 200; after receipt validation: 503 without the follow-up read. |
| R7 | Additional payload, size and permission cases | New route suite: 15 passed. |
| R8 | Vanished cycle boundary plus scheduler failure/permission regressions | SQL: 19 + 12 assertions passed; no new SQL defect or migration required. |

Source traces and controlled boundary failures were used because these
deterministic in-process route harnesses do not run in an attached Next server
debugger. No temporary diagnostic logging was added to production source.
Local logs and private read-only contract artifacts remain ignored under
`output/auth-outage-20261217/`.

## Delivery boundary

The previously released two database migrations remain immutable. No Cloud
mutation, Vercel deployment, commit or push is part of this scrutiny pass.
Final combined verification passed:

- `npm run verify`: lint, types, source/import checks, login Auth-outage check,
  2,512 isolated tests passed / two existing opt-in OCR skips, production build,
  Service Worker and bundle checks. Initial bundle is 318.0 / 320.0 kB.
- Final focused route run: 58 passed, including the case-insensitive duplicate
  product-ID control and missing-save-receipt regression.
- Final strict unused-local/parameter check and targeted ESLint passed after
  the last source edits. `git diff --check` passed.
- SQL scrutiny run: 31 passing assertions for finite-cycle edges and the
  existing scheduler cancellation/security contract.

Verdict: ship — reproduced failures have regression coverage and the combined
checks pass. The route changes are Local-only pending the user's release step.
