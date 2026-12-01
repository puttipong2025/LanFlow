# Rubber global controls and approver history review

Goal: scope delegated Admin approvals by current per-item price, use one global edit window, and expose retained approval decisions by actor through the existing history entry point.

## Smaller implementation chosen

Reuse the settings row and existing global time column, retained request records, central queue and history-retention worker. Preserve legacy DTOs and inert group-time metadata; new controls/history have separate typed endpoints. Share history UI primitives without combining financial events with approval decisions.

## Findings addressed

1. **Legacy contracts reject expansion.** `approval-group-contract.ts` validates exact keys and expected metadata. New controls use a separate endpoint; group routes adapt omitted new-client time to retained legacy metadata. Old-client writes do not change the global time.
2. **Generic queue retries would never complete a price rejection.** Admission returns a bound domain rejection; `private.process_rubber_queue_batch` records a terminal discarded command. `central-sync.ts` acknowledges that command without removing the still-pending approval from the feed.
3. **Authorization could race branch/membership/settings changes.** The final helper holds shared actor, active-branch, membership and setting locks. Real concurrent sessions verified updates/removals wait; manager scope still bypasses only the price cap.
4. **History aggregation needlessly materialized proposals and repeated scope checks.** The final RPC resolves allowed branches once, aggregates metadata, and joins proposal JSON only for a detail page. The existing retention filter and approved-time partial index bound the read.
5. **A stale edited form could borrow a newer revision.** The controls form captures revision when editing starts; rejection refreshes authoritative values and offers a deliberate reset to current values.
6. **Central-price overflow needed an actionable error.** Existing central-price validation also considers the new allowance; the DB range constraint remains the final guard.

## Trace and verification

- UI price query → scoped request-price RPC → exact numeric maximum. Create/update use the proposal, deletion uses the current bill. Actual approval → existing command wrapper → locked request/core → final current-price guard → mutation/receipt. Cancellation stays on its existing capability helper.
- Local outbox → central admission snapshot → worker context. A real accepted update using 60 minutes succeeded after the current setting became zero; the bill revision advanced once.
- Summary UI → manager-only history route → approved request aggregation → server sort before pagination. Current profile names and historical request names are distinct; the 13-actor SQL fixture confirms page order and accounts with identical names stay separate.
- Browser verified actual equal-cap approval through the queue, disabled above-cap action, manager pickup and two real history decisions. No production fixtures were used.

Observed final gates: complete `npm run verify` (1,741 passed / 2 existing skips, lint/type/build/PWA/bundle gates), clean SQL 98 files / 2,615 assertions, route boundaries 112, UI smoke 11, queue/authorization concurrency 12 plus expanded scope-lock check, and 8 browser scenarios across the focused runs. SQL fixture-dependent failures on the data-bearing clone were separated with a fresh isolated Supabase project.

## Debug ledger discipline

Runnable failures and receipts are retained under ignored `output/rubber-implementation/`. For each failure the differential was checked against unchanged source before modifying product code: outdated migration seam vs current terminal receipts; immutable-history guard vs test setup; missing VM hook boundary vs real React behavior; native-modal top layer vs background notice handler; accessible button badge vs exact test label; and managed dev server vs simultaneous production build. Disproof controls used unchanged valid contracts, direct SQL execution and browser-backed flows. No debug instrumentation remains in product source.

Verdict: **ship after the recorded deployment gates**; no unresolved finding remains in the traced controls, price authorization, queue handoff or retained-history paths.
