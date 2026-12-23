# Recover purchase commands after a lost admission reply

## Observed incident and evidence boundary

Production inspection was read-only. The reported purchase bill exists, its
update has a terminal synced receipt, and its creator remains active with access
to the branch. The connected manager browser displays the bill as synced.
The originating employee device is unavailable to this session; its local
outbox, session and HTTP failures have not been inspected. This change addresses
a reproduced recovery gap, not a confirmed diagnosis of that device's failure.

Follow-up production inspection confirms the bill is locked, the original actor
is not a system manager, and the update's terminal view is synced. The deployed
submit_rubber_queue checks purchase_bill_locked and raises
PURCHASE_CORRECTION_FORBIDDEN before reaching the existing-command receipt
lookup. The queue route maps that rejection to HTTP 503 for a bill update.
Thus a lost admission reply followed by a report/export lock has a concrete
replay failure path. The originating device's actual HTTP trace remains unverified.

## Reproduction and change

The regression uses the real coordinator and fake IndexedDB: the first command
has serverSubmissionAttempted=true but no local admission acknowledgement;
its terminal server receipt is available by GET, while admission POST fails;
a later dependent bill waits in the same branch. Before the change both local
commands remain pending. The focused Playwright regression failed on that
assertion before the fix.

The coordinator now reads the command receipt before attempting another POST
for such a command. A matching confirmed receipt uses the existing atomic
acknowledgement and resumes waiting admissions. Only HTTP 404 falls back to
the unchanged original POST after rechecking the current owner. Transport
failures, malformed responses and mismatched identities retain the local work.
First submissions and existing admission backoff keep their current behavior.
No database migration or data cleanup is required.

## Verification and rollout

Targeted suites: rubber-central-queue, rubber-central-queue-route and
rubber-sync-resume. Regression coverage includes create/update recovery,
releasing a waiting bill, absent receipts, unchanged replay payload, transient
read failures, malformed replies, wrong owner/product and account changes.
Typecheck, focused ESLint and the source-size check are required.

Validation completed: all 191 targeted tests passed in the main workspace;
TypeScript, focused ESLint and the source-size check passed. A detached review
worktree based on 8a0968a0 contains only this coordinator fix, its tests and this
review. Its production build, service-worker check and bundle-budget check
passed. The main workspace's unrelated pending payroll changes exceed their
bundle budget; they are excluded from the review worktree. The isolated build
emits the existing Supabase Edge Runtime process.version warning.

This is a local source fix. It has not been deployed or verified on the
originating device. After a compatible deployment, keep the original browser
storage and sign in as the original owner, load the updated app and leave it
online to recover receipts. Verify the reported bill is synced and subsequent
staged bills drain. If the queue still stalls, inspect that device's HTTP status
and outbox metadata; do not delete its queued bills or browser data.
