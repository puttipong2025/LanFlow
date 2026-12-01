# REX work payment — implementation, review and release preparation

Status: implemented and verified locally. Cloud migration, commit/CI and Production deployment have not been performed for this change.

## Goal and simpler alternative

Confirm REX information independently of paying its branch work expense, while preserving legacy accounting, report locks and the external-transfer flow.

Reuse the existing branch cash-transfer cancellation setting, branch fence, cash-count movement guard, report eligibility, query invalidation and native shared dialogs. Keep one derived REX expense. A new income/expense row or an artificial money transfer would duplicate the amount and introduce a second financial lifecycle. Payment metadata and cancellation audit requests are the only new storage.

## End-to-end trace

| Behavior | Actual path and authority |
| --- | --- |
| Verify information | `RubberExportDetailModal` → `useRubberExports` → existing verify route → six-argument `verify_rubber_export_atomic`. New positive branch payments become pending; off-system new writes are rejected in SQL. Legacy successful retries remain valid. |
| Queue and reference | `IncomeExpenseModule` → `RubberExportPaymentQueue` → scoped authenticated payment routes → workspace/detail RPCs. The reference reuses `RubberExportWorkDetails`; it does not grant access to the REX editing module. |
| Confirm payment | Client sends export identity, operation and expected revision. `confirm_rubber_export_payment` authorizes the actor, locks branch then REX/payment, checks report/count locks, and writes the server actor/time once. The amount is always the original decimal REX total. |
| Financial effect | `private.rubber_export_financial_source` filters pending and substitutes the financial timestamp with `paid_at`. Existing feed/report/dashboard leaves use this view. Bonus/stock/age continue reading the original immutable REX. A deferred trigger reconciles money events and marks the branch dashboard dirty. |
| Cancellation | Request RPC uses `cash_transfer_delete_requires_approval`; a pending request retains the paid effect. Decision RPC verifies manager authority and the original payment revision. Approval resets to pending; rejection retains paid. Late commands cannot affect later cycles. |
| Blockers | `rex_payment_pending` blocks starting cash counts only. `rex_payment_cancel_pending` blocks both reports and cash counts. Both use cutoff; both side tables have the existing movement guard. |
| Zero | Real zero total uses the existing verify command with an internal branch destination, no payment task/transfer/expense. Explicit zero confirmation can be cancelled without a write. Missing fields are not interpreted as zero. |
| Post-commit reads | Mutation success is independent of query/list/detail refresh. Refresh failure is reported as a reading problem, without inviting a second payment. |

## Verification receipt

- Full pgTAP: 99 files / 2,680 assertions passed, run against an isolated Supabase project under ignored `output/rex-payment-db-project`, replaying the migrations and seed without resetting the application database. The new 65-assertion transactional contract suite covers legacy/new, branch scope, inactive users, zero, pre-cutover new clients, stale cycles, blockers, original and derived operational snapshots, integer boundaries and Bangkok cross-day reporting.
- Full database concurrency: 58 passed in the third scrutiny. Three existing test-container allowlists accept the explicitly named isolated fixture project; their assertions are unchanged. REX tests use disposable schema-only databases and actual concurrent PostgreSQL connections, including cancellation-vs-report races in both winning orders, manager revocation during a lock wait, the PostgreSQL integer boundary and four identical/opposing cancellation-decision races.
- Web gate: `npm run verify` passed lint, TypeScript, source-size, time/payroll import direction, auth-outage tests, 1,770 isolated tests (2 existing skips), production build, Service Worker and bundle budget. First load is 309.8 kB against the 320 kB budget.
- Route gate: 114 passed. Anonymous/invalid-session audit enumerates the real API handlers, including both new routes, using a single server and separate log.
- Focused browser: six passing cases render actual components, hook, SweetAlert and Tailwind CSS, with only auth/network fixtures. Full payment/approval cycles at375 and1280 pixels, zero cancellation, column placement, native-dialog Escape/focus restoration, shrinking queue recovery, commit color, secondary cancellation and preserved deletion color including hover. Final wider UI smoke suite:38 passed. Mobile and desktop screenshots were visually inspected and retained in ignored `output/rex-payment-review/`.
- Button inventory: TypeScript JSX traversal found 112 candidates (including navigation/status false positives). Every actual submit and non-delete confirmation was traced through direct classes, shared variables, CSS, SweetAlert mixin and dialog props. Delete confirmations keep their original colors; navigation and tabs keep their semantic colors.
- Schema snapshot is generated from local public/private schemas, normalized only for trailing whitespace. DB lint covers both schemas at error level. Check the final Daily receipt for actual exit results.

`verify:full` components are run with the database gate redirected to the disposable Supabase project, rather than resetting or relying on application data. SQL suites and mutable concurrency fixtures must run sequentially. Focused browser and schema/lint checks remain separate.

## Debug ledger and fixes

| Reproduction / observation | Trace, disproof and resolution |
| --- | --- |
| New DB contract tests initially fail because RPC/tables do not exist | Added the smallest metadata/RPC contract; exercised the real financial leaves rather than mocked intermediate state. |
| SETOF financial projection materializes all branches | Replaced it with a private view so caller predicates can reach source indexes; retained original source composites for existing serializers. |
| Legacy reference details rejected | Allow only verified positive branch legacy rows through the scoped read RPC, with revision zero and no synthetic actor/time or mutation controls. |
| Row-first sale vs branch-first payment lock order | Real two-session test disproves a safe waiting assumption. REX row acquisition now uses NOWAIT and returns a retryable conflict instead of deadlock. |
| Global manager asks for a nonexistent REX | Regression fails with a null-filled response. Explicit existence check now raises `REX_NOT_FOUND`; no broader access grant. |
| New client calls during expand while the flag is false | Regression demonstrated immediate legacy accounting under the new UI. A forward guard now rejects v1 draft writes until cutover, while old clients and already successful retries retain their contract. |
| Zero dialog closes without restoring focus | Real keyboard browser assertion failed because opening the dialog disabled its trigger before focus capture. Keep the trigger enabled under the native modal and verify focus returns after cancel. Positive destination confirmation also uses the existing native modal primitive. |
| Stock-shortage delete confirmation has duplicate `customClass` properties | TypeScript gate caught the duplicate; merged the original delete color and HTML-container formatting into one object. |
| SweetAlert callers replace the complete `customClass` object | Traced the installed library's `prepareParams` shallow assignment. Reuse `swalButtonClasses` with a spread before screen-specific overrides, preserving the original delete confirm class. Real-browser checks prove commit, secondary90 and legacy leaf deletion colors, including hover. |
| Existing approval count mock assumes three queues | The fourth REX cancellation count invalidated the fixture cardinality; adjusted the fixture without weakening assertions. |
| Browser fixture Thai text is incorrectly decoded | Explicit UTF-8 content type and meta charset fixed fixture matching; product text did not need alteration. |
| Full SQL suite overlaps mutable concurrency fixture cleanup | Snapshot FK errors appeared only during overlap. Sequential isolated rerun passes; no product change was made for the harness collision. |
| Route dev server exits mid-audit | Captured ECONNRESET followed by ECONNREFUSED, with no port listener. The first failed route passes alone on a single fresh server; full rerun and server log are retained. Do not call the initial partial run a pass. |

## Ordered rollout and recovery

1. Before a separately authorized release, capture schema/data backup and a verified restore procedure, exact commit, migration ledger and CI status. Do not include secrets or production rows in notes.
2. Stage an immutable migration directory containing `20261201110000` and hardening `20261201110200` through `20261201110900`, temporarily excluding the cutover file `20261201110100`. Review the exact dry-run before applying. The control flag stays false; legacy clients retain legacy behavior and v1 draft writes wait for cutover. No legacy backfill is required.
3. Deploy the compatible web/API with both blocker keys, optional payment DTO, client version and refresh-required error handling. Verify routes and legacy reads. While cutover is pending, v1 verification refuses rather than silently applying immediate accounting.
4. Restore the unmodified cutover file into the staging directory and review an `--include-all` migration dry-run, because its version is earlier than the hardening files already staged. Apply that one outstanding cutover, verify the ledger and enabled flag, then smoke-test the real new flow in an authorized environment.
5. After cutover, old draft mutation attempts receive a refresh-required conflict; successful legacy retries and old financial history remain unchanged. Verify queue counts, report/count blockers, full payment, cancellation setting and report locks.
6. Before any v1 rows exist, aborting rollout can keep the control false. Once payment rows exist, pause new payment mutations if needed and use a forward fix. Do not disable accounting semantics, drop metadata, reset the schema or recalculate old reports to roll back. Restore data only through a separately reviewed recovery operation.

Local migration history includes ten files through `20261201110900`. All database scrutiny fixes belong in the pre-cutover hardening stage above. The release sequence is prepared, not executed on Cloud. The business/route scan and its receipts are recorded in [route scrutiny](rubber-export-work-payment-route-scrutiny.md); Production remains a separate release action.

The later TypeScript-only offline/route hardening is recorded in [second scrutiny](rubber-export-work-payment-second-scrutiny.md): isolated1,773 /2 existing skips, routes114 and UI40 passed. It adds no SQL migration and keeps the database/concurrency receipts above as prior verified evidence.

The cancellation-decision race fix in migration109 is recorded in [third scrutiny](rubber-export-work-payment-third-scrutiny.md). It refreshes the request after the branch fence so identical decisions replay and opposing decisions remain conflicts.

The [fourth scrutiny](rubber-export-work-payment-fourth-scrutiny.md) found no additional unused application declarations or reproducible bug across the traced REX/payment paths. Fresh focused route/contract16 and PostgreSQL concurrency9 passed; it adds no application or SQL change.
