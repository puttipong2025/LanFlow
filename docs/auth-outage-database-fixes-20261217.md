# Scheduler retention and Dashboard resource fixes — 17 December 2026

The scheduler history worker could continually follow newly inserted cron rows
without revisiting expired rows behind its cursor. The Dashboard also retained
whole bill rows in materialized financial intermediates, causing avoidable
temporary-file writes. These are confirmed defects discovered during the
Supabase availability incident; neither proves which host process triggered
that incident.

## Changes

- `20261217017000_scheduler_history_finite_scan_cycles.sql` adds the private
  nullable `scan_through_runid` cursor boundary. Each scan cycle captures its
  highest runid once. New arrivals cannot extend that cycle, including when
  every tick receives a full batch. Exhausting the boundary, or finding a
  short/empty tail after concurrent deletion, resets the cycle. Shortening the
  retention policy resets both boundaries. The existing 1–5000 input limit,
  per-tick scan/delete budget, advisory lock, `SKIP LOCKED`, terminal-status
  filter, strict Bangkok cutoff and failure rollback behavior are retained.
- `20261217018000_narrow_dashboard_bill_intermediates.sql` changes only the
  `active_bills` projection in
  `private.calculate_dashboard_summary_before_currency(uuid)`. Financial
  predicates, currency calculations, product boundaries and JSON output remain
  the same. The migration requires exactly one matching projection before
  replacing it; unexpected source drift aborts deployment.
- `supabase-schema.sql` contains both installed function bodies and the new
  private cursor column. Function owner, ACL, volatility and function settings
  are preserved. No public RPC signature or browser permission changes.

## Verification

- Regression red/green: the old scheduler leaves two expired rows behind while
  a full batch of new rows arrives each tick; the fixed worker clears them.
  Tests also cover row budgets, nonterminal rows, recent rows, exact cutoff,
  empty tails, invalid inputs, shortened policies and private access.
- Dashboard resource regression: 2,000 synthetic bills with wide nonfinancial
  metadata at `work_mem=1MB`. Before: 604 temporary blocks. After: zero, with
  expected daily bill count and weight unchanged.
- 12 relevant pgTAP files passed, 304 assertions, covering scheduler cleanup,
  Dashboard scheduling/manual refresh/branch receipts/readouts, and currency
  source/payment/exchange paths. The disposable Local schema copy needed its
  normal singleton settings and cron relation/owner fixtures initialized;
  missing-fixture failures were resolved before the passing run. The scheduler
  cursor regression also passed against the actual Local pg_cron table.
- The exported Production Dashboard SQL and narrowed SQL return identical JSON
  for all 34 active branches of the existing Local data copy. This is Local
  parity evidence, not a replay of the Production outage.
- The largest Local branch, with Production `work_mem=3500kB`, writes 836
  temporary blocks before narrowing and zero after. Warm-cache timings were
  approximately 359 ms and 326 ms; cold/warm comparisons are not a speedup claim.
- Migration scan passed with 16 existing historical warnings. `git diff --check`
  passed. Both changed function declarations from the schema snapshot were
  compiled in a rolled-back Local transaction.

## Production installation

Target `psxwhhwjmolqperxrlzj` (LanFlow, `ap-south-1`) was verified against the
linked project and the Production URL before deployment. The user authorized
fixing the diagnosed problems. Pinned Supabase CLI 2.118.0 dry-run contained only
the two migrations above, with no seeds or roles.

The original two function definitions, owners, ACLs, settings and volatility
were backed up under ignored
`output/production-backups/auth-outage-fix-20261217/`. A completed physical
provider backup dated `2026-12-16T19:24:14.726Z` was verified; PITR is not enabled.
The function backup receipt SHA-256 is
`1e838069c903e1dfd7a3b992c29785359d1d0e5a1f2db1738c142085271e9418`.

Both migrations installed successfully at approximately 20:20 Bangkok. Cloud
history reports `20261217018000`. Catalog checks confirm unchanged function
security metadata, and authenticated callers still cannot directly invoke the
cleanup worker or read its private status table. Read-only Cloud checks of the
Dashboard calculation and authenticated lock-status RPC passed. Database, Auth
and REST health checks all passed, and the metrics scrape returned HTTP 200.

Natural cron execution at 20:21 reset the old tail cursor. The 20:22 tick deleted
exactly 1,000 expired terminal rows, completed successfully in approximately
159 ms, and recorded no error. The oldest runid advanced from 685040 to 686040,
and the in-progress cycle retained its fixed high-water mark while new cron
rows continued arriving. No manual cleanup loop or bulk history deletion was
used. Vercel returned no 5xx records between the end of installation and the
20:22:38 check. This is a bounded observation, not a guarantee against future
provider or resource incidents.

## Recovery and remaining scope

If a rollback becomes necessary, use a forward migration restoring the saved
two definitions. The new nullable private column can remain unused. Do not
restore the entire database merely to revert these function changes.

Expired cron history drains through the existing scheduled batch budget. Row
deletion does not immediately shrink the PostgreSQL heap file; no blocking
`VACUUM FULL` or paid compute resize is part of this release. The instance
remains Micro 1 GB, so these fixes do not establish that all memory pressure or
provider availability problems are eliminated.
