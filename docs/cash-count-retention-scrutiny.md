# Cash-count retention scrutiny — 2026-11-22

Scope: retention release `ff41e2fa`, its manager Route, response validation,
app-worker RPC, candidate traversal and cash-count submission/evidence seams.
Concurrent Rubber evidence-review edits in the shared workspace are excluded.

## Finding and fix

The one-row candidate batch could scan durable submitted sessions first. Its
outer query put status eligibility inside an `OR`/correlated `EXISTS`; PostgreSQL
could not use that implication to exclude submitted rows with the existing
partial index. A small mutation batch therefore still incurred work proportional
to durable session history every minute whenever another candidate existed.

Reproduction: in one rolled-back transaction, create 20,001 submitted sessions
sorting before one old cancelled session, then execute the candidate query copied
from the installed helper. Original: 8.540 ms, 470 shared buffer blocks and 20,001
filtered rows. With the same data/indexes/ordering/locks and an explicit outer
`status IN ('active','cancelled','expired')`: 0.289 ms, 12 blocks and zero filtered
rows. This isolated the planner predicate rather than child indexes or locking.

The real warmed helper similarly used 518 versus 52 shared blocks (9.429 versus
2.103 ms in these local runs). Timing is diagnostic, not a test assertion or a
production forecast. The regression executes the real helper and imposes a
256-block recurring-tick budget after separate plan warm-up; it fails on the
original helper and passes on the correction, with the same actual deletion and
20,001 durable submitted sessions preserved.

`20261122030000_index_cash_count_retention_candidates.sql` is a forward patch:
it adds the redundant but planner-visible status boundary. The original applied
migration is unchanged. No new index, endpoint, setting, scheduler or helper is
introduced. Locked state/dependency rechecks, cursor wrap, branch/session order,
policy handling, transaction rollback and evidence/document protection remain.
An unexpected helper definition causes installation to fail explicitly.

## Verification

- Regression before correction: one of four assertions fails on buffer budget;
  the three correctness assertions pass. After correction, all four pass.
- All database suites: 95 files / 2,433 assertions passed, including 113 retention
  assertions across seven files.
- Existing real multi-connection cases: four passed (busy branch, evidence FK
  insertion, late OCR without orphan evidence, concurrent submission).
- Related Route/cash-count logic and upload/error suites: 51 passed, two skipped
  by the existing test conditions. Checked auth/permission rejection, malformed
  body/RPC data, bounded input, timeout/conflict handling and private diagnostics.
- Strict TypeScript unused-symbol check and focused ESLint passed. No unused
  functions, variables or imports were removed from the reviewed scope because
  none was found. SQL helpers reached via RPC/function definitions are in use.
- Forward replay from the original function reproduced the tested function hash;
  reapplication/missing anchor was rejected in a rollback-only probe. Anonymous
  and authenticated direct execution remain denied.
- Migration checker: passed with 13 historical warnings. Snapshot carries only
  the two-line predicate change for this fix.

Tests used disposable database `supabase_db_lanflow-retention-test`. Production
was not used as a fixture, and the original local app database was not migrated
or reset. The SQL-only change does not alter Route/UI JSON contracts; the prior
release's browser/build checks are historical, not rerun claims for this patch.

## Original scrutiny release boundary

This correction is locally verified in the scrutiny worktree. The existing
retention release remains deployed; this follow-up has not been applied to Cloud.
Keep that distinction when reading the completed ADR-0110 implementation plan.

Verdict: fix verified locally; the explicit predicate removes the reproduced
candidate scan without expanding cleanup scope.

## Production release — 2026-11-22

The follow-up is now included in main implementation commit `70f74446` and applied to Cloud project `psxwhhwjmolqperxrlzj` as migration `20261122030000`, together with evidence-review retirement `20261122020000`. Fresh CI passes 2,442 SQL assertions, 44 concurrency tests, 107 Route tests and the web gate. Cloud function hashes match the tested database and final dry-run has no pending migration. See [combined release verification](evidence-query-performance-release-verification.md) for backup, rollout order and retained-data checks.
