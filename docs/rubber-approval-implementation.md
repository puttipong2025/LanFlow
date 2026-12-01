# Rubber approval rollout and verification

The requested change uses the existing settings row, queue, approval requests and history retention. No second audit store or queue is introduced.

## Compatibility matrix

| Application | Database | Behavior |
| --- | --- | --- |
| Old | Existing | Existing behavior |
| Old | Expanded | Existing RPC result shapes remain unchanged. Effective time becomes the global 30-minute value. Legacy group time fields remain inert compatibility metadata; changing them never changes the global rule. Approval enforcement also protects direct old clients. |
| New | Expanded | Separate controls and approval-history RPCs expose new typed contracts. Group inputs omit time; routes adapt to the retained legacy RPC metadata. |
| New | Existing | Controls fail closed with a visible loading/error state. Deploy the expansion migration first. |
| Cached old PWA | New API | Old group payloads/result expectations remain supported; no mutation succeeds then fails response validation because time was silently rewritten. |
| Rolled back old app | Expanded | Legacy shapes still work; new DB authorization and global rule remain authoritative. Do not drop legacy columns/functions in this rollout. |

The global time is frozen at central admission for already accepted jobs. Work only in the local IndexedDB queue has not been admitted and uses the current policy when the server accepts it. Approval price authorization always uses the current settings and current actor, not the job policy snapshot.

## Targeted gates

- A: SQL global-time/permission/snapshot coverage; route compatibility; real settings disclosure/forms and group controls.
- B: per-item precision, proposed vs original prices, create/update/delete and cancellation isolation; direct RPC; concurrent setting changes; admitted command rejection and manager handoff without removing pending requests.
- C: existing request records; manager-only RPC; current identity vs historical names; retention; server aggregation, sorting and pagination; creator-history regression; keyboard/mobile dialogs.
- Complete: SQL, isolated, route and browser tests; lint/typecheck/source ratchet/build; schema export; source/call-graph scrutiny. Record observed results below as checks finish.

## Experiment ledger

- Baseline: working tree contained only agreed glossary/design documents; HEAD `3a56fa83`.
- Contract probe (pre-implementation): baseline accepted; extra effective-settings field rejected; missing legacy time rejected; rewriting expected legacy time 45 to 30 rejected. This establishes why old RPC result shapes are retained.

No production result is claimed by a prototype check. Daily checkboxes are updated only after each implementation result has evidence.

- Migration probe: price admission seam initially failed before applying. Live function uses stale terminal receipts rather than raising REQUEST_CHANGED (later queue migration). Source trace disproved the assumed old seam; changed the guarded patch to the current stale branch. No production mutation.

- SQL gate run 1: 35 domain assertions passed; expiry fixture UPDATE was blocked by the existing immutable-history guard. Changed the test to insert an expired terminal fixture rather than weakening the guard.

- Hook regression run: existing VM harnesses did not mock the new price-read hook and still indexed the removed group-time state. Updated only those test boundaries/indices; 76 affected regressions passed. A source-inspection test also assumed LF-only files; normalized CRLF in that test.
- Review fix: approval authorizations hold actor, active location, assigned membership and current-setting row locks until the transaction ends. Separate database sessions verified concurrent revocation/closure/settings writes wait rather than crossing the mutation.
- Review fix: history aggregation materializes only metadata; proposal JSON is read after the detail-page limit. Central-price updates also validate the new admin allowance sum and return the existing actionable range error.
- Browser runs: existing account/grant scenarios passed; settings/history/permission scenarios passed. The history harness initially tried to dismiss a background startup notice through a native modal; scope the handler to startup and remove it for native history. The cap scenario initially used an exact button label without its pending-count badge; switched to the actual accessible label prefix.
- Actual cross-flow: delegated Admin approved an equal-cap request via the durable queue; an above-cap request remained disabled and Super Admin approved it through the real route; the real history API counted two successful decisions. All generated local branch records and authentication fixtures were removed.
- SQL full suite on the existing data-bearing local clone had data-dependent fixture failures; a separate Supabase project built from all repository migrations and the seed passed 98 files / 2,615 assertions. New domain coverage includes actual worker execution retaining an admitted 60-minute rule after the current rule becomes zero.
- Build/route scheduling correction: a route test launched its managed dev server while the final production build was collecting route entries, producing a `.next` invariant error. This was an orchestration collision; finish route checks and shut down that server before rebuilding. No product workaround was added.

## Local verification observed

- First complete `npm run verify`: 1,741 isolated tests passed, 2 existing skips; lint/typecheck/size/import/auth-outage/build/PWA/bundle gates passed.
- Focused contracts/central queue: 79 passed; affected hook/policy regressions: 76 passed.
- Real database queue/authorization concurrency: 12 passed, plus the expanded branch/membership/settings lock case passed again after the scope-lock migration.
- UI smoke: 11 passed. Browser account/grant regression: 4 passed. New settings/history/Admin-access scenarios: 3 passed. Exact-price/manager-handoff/real-history browser flow: 1 passed.
- Final route and build gates and production evidence are recorded below only after completion.

## Release gate

Final complete `npm run verify` passed after route tests shut down their dev server: 1,741 passed / 2 existing skips; all build/PWA/bundle gates passed. Final clean database suite passed 98 files / 2,615 assertions; route boundaries passed 112, including the new endpoints. No test-owned profile/branch fixtures remain in the local database.

Production target verified as linked project `psxwhhwjmolqperxrlzj`. Before-apply schema (1,876,063 bytes) and public/private COPY data (146,213,542 bytes) are retained with SHA-256 receipts under ignored `output/production-backups/rubber-controls-20261201/`. Data-only restore requires ordering/controlled triggers because of existing circular foreign keys; no reset or restore was performed.

Dry run identifies exactly the six forward migrations from `20261201050000` through `20261201100000`. Deploy database expansion before the application. Existing profiles/roles/approval flags must match the before-apply hash; compare released function definitions and ACLs after apply. Production CI/Vercel receipts are recorded in the Daily and linked canonical memory after the exact commit succeeds.
