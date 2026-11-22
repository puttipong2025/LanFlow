---
status: accepted
date: 2026-11-13
updated: 2026-11-22
extends: ADR-0058
---

# Include abandoned cash-count rounds in temporary history retention

The agreed scope is cancelled or expired cash-count rounds which never produced
a real cash-count document. Use the existing shared history-retention days and
Bangkok calendar rules rather than introducing a separate setting. Submitted
rounds, including rounds whose document was later deleted, and all real cash-count
documents remain outside this cleanup. Login/security data is outside this change.

Age cancelled rounds from their cancellation time and expired rounds from their
actual expiry time, using Bangkok calendar dates. Discovering an elapsed round
later must not restart its retention window.

The cleanup process may automatically close elapsed rounds still marked active,
without waiting for a user to reopen the cash-count screen. Rounds which can still
be submitted and rounds linked to any cash-count document remain protected.

Skip rounds with any remaining bank-evidence rows. Reuse the existing evidence
cleanup flow; do not add central Google Drive deletion in this change. That flow
runs on subsequent owner cash-count actions, so skipped rounds can remain until
the owner returns and evidence cleanup succeeds. Never detach or delete evidence
belonging to a real document, including a document marked deleted.

This narrows the earlier blanket exclusion of cash-count sources to distinguish
abandoned preparation from durable financial records. Present eligible abandoned
rounds as one additional group in the existing manager preview, confirmation and
worker, with the existing shared batch/permission/policy-lock boundaries. A round
blocked by evidence is not yet eligible for deletion. Do not add settings, buttons,
another scheduler, business-document deletion or login/security cleanup.

## Review refinement — 2026-11-22

Build on the app worker installed by `20261113040000`, not the earlier combined
worker. ADR-0112 separates Scheduler history into its own transaction and status;
preserve that split, the bounded/nullable Scheduler preview, and `counts=nullable`
client compatibility. Recheck Cloud migration history and the current policy at
release time rather than treating the original discovery sample as current state.

Closing an elapsed round is maintenance, distinct from retention deletion. A
round still marked active after its actual expiry, with no real document, can
need closure even while it is inside the retention window or has bank evidence.
The worker must discover and process that bounded maintenance without depending
on another history group being eligible. Preview remains read-only and counts
only rows deletable under the policy; an old elapsed-active round may qualify
when it has no document/evidence and will be closed safely before deletion.

Use one deletion predicate consistently across preview, work detection and
deletion; do not reuse it as the only predicate for closure. Count only actual
DELETE results as deleted history. Pending maintenance or deletable rows may keep
work pending; evidence-blocked terminal rows alone must not keep a cleanup job
running indefinitely. Later ticks must rediscover rows after existing evidence
cleanup succeeds. Do not add a job/status API solely to count closed rounds.

Follow the existing branch-before-session lock order, with the settings lock
held as required by the app worker. Recheck state, expiry and all document/evidence
references after locking. Skip contested branches/rows with a bounded strategy;
row-level SKIP LOCKED alone does not skip a blocking branch advisory lock. Verify
late OCR/evidence inserts and submission/upload races at their actual boundaries,
without adding a new upload service or central file cleanup.

The generic Route validators and group rendering already accept another group.
Prefer an additive SQL change, a Thai label/detail, and focused regression cases;
change Route/types only if a concrete contract gap is demonstrated. Keep one
regression matrix, run focused checks during development, then run the combined
release gate once after the final change. On a frozen test database, preserve
durable row fingerprints; on live Cloud, use scoped rows and consistent snapshots
and distinguish concurrent legitimate writes from changes caused by cleanup.

The existing cron may execute the new cleanup as soon as a migration is applied.
Capture policy-aware candidate evidence and a recoverable backup before that
point; review migration/client compatibility and release order in advance. There
is no safety assumption that a user must press the manual cleanup button first.

## Repository and read-only Cloud evidence

- The inspection found 29 cancelled and 37 expired rounds without a cash-count
  document; 52 were older than the current 15-day cutoff using recorded end times.
  A further round was still marked active after its actual expiry. These are
  discovery counts, not an approved deletion batch or a forecast of the final
  preview under the newly agreed actual-expiry clock.
- All 332 submitted rounds in that inspection linked to real documents. Keep
  submitted rounds even if a future document is deleted or no longer present.
- No unattached evidence rows or Drive images were found on the cancelled/expired
  rounds inspected. The skip rule still protects future evidence and upload retries.
- `cash_counts.session_id` and `cash_count_bank_evidence.session_id` reference
  `cash_count_sessions`. `cleanupUnusedCashCountEvidence` already removes unused
  evidence on owner actions and retries external file failures by retaining rows.

Sources: `CONTEXT.md`, `docs/history-retention-safety-audit.md`,
`supabase/migrations/20260802010000_cash_counts.sql`,
`supabase/migrations/20261024010000_independent_cash_counts.sql`,
`supabase/migrations/20261024040000_cash_count_four_accounts.sql`,
`src/lib/server/cash-count-evidence-cleanup.ts`,
`src/app/api/lanflow/cash-counts/session/route.ts`.

## Implementation — 2026-11-22

The user requested all four execution phases, including release and vault
write-back. `20261122010000_abandoned_cash_count_retention.sql` implements this
decision in the existing app worker. A private view centralizes deletion
eligibility; a separate maintenance check discovers elapsed active rounds. A
singleton private traversal cursor advances past contested branches and rows,
wraps to retry, and shares the existing worker transaction/settings locks.
Selection and mutations are bounded by the existing batch parameter. The
expression index supports the no-work/preview cutoff; the existing active-location
index serves maintenance without an additional expiry index.

The UI adds one Thai label/detail; generic Route/types remain unchanged.
See `docs/cash-count-history-retention-verification.md` for actual verification
and release evidence, and `codingDO/10_Daily/2026-11-13.md` for the synchronized
four-phase checklist. The Daily note retains its original planning date.
