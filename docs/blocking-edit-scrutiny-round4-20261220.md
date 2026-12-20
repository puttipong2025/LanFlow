# Blocking edit scrutiny, round 4 — 2026-12-20

Intent: check the existing-data branches and exceptional cleanup paths after the previous response-boundary fixes, without expanding the production implementation unnecessarily.

## Simpler-alternative pass

Keep the shared native blocker and sale-detail adapter. No new production abstraction is needed. Canonical sale lines already present on a row and ordinary income entries retain their existing immediate paths; network-loaded sale detail uses the route's shared parser.

## Trace and checks

- `IncomeExpenseModule.loadSaleBillDetails`: existing canonical lines/ordinary entries return directly; missing sale detail → HTTP status and response contract checks → parsed values → caller's scope guard → form.
- `sale-detail-response.ts` delegates line quantities, totals, revisions, payment shape and bill fields to `contracts.ts::parseSaleDetail` rather than maintaining another business rule set.
- `run-blocking-edit.ts`: create native dialog → show modal → start read and deadline → settle result → clear timer, abort signal, close and remove only that dialog.
- Related GET routes retain their existing authentication, role/location access, identifier, response-mapping and failure branches, as recorded in the previous scoped traces.

Added verification for synchronous read exceptions, native-modal opening failure before the read starts, literal handling of markup-like titles, existing canonical sale lines, and ordinary entries. Existing browser tests cover success/error, parent dialogs, deadlines, abort-settlement ordering and overlapping loaders.

## Results

All five new verification cases passed without changing production code. Full scoped regression suite: **329 passed**. Strict TypeScript `--noUnusedLocals --noUnusedParameters`, changed-test ESLint, source-size and diff checks passed. The six production callers of `runBlockingEdit` and the response-adapter import remain used; no confirmed unused function, variable or import was found or deleted.

Verdict: ship the existing fixes; no additional defect reproduced in this round's checks. No production code, database state, push or deployment was changed in this round. Route tests use controlled boundaries and do not prove every production route is defect-free.
