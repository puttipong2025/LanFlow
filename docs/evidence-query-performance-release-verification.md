# Evidence review retirement and query performance release

Released together on 2026-11-22 (Asia/Bangkok), at the user's request to push main and Supabase with the completed Query Performance work. Implementation commit: `70f74446f6226d4f4ec9ab066a1fccf56b151ee1`. The query predicate migration, regression and scrutiny report are identical to patch `2f1461a7`; its schema snapshot predicate is retained in the merged result.

## Release order and targets

1. Deployed `telegram-badge-dispatch` to Supabase project `psxwhhwjmolqperxrlzj`: version 5, ACTIVE. Anonymous POST returns 401; no test Telegram message was sent.
2. Pushed main and verified [Quality gates 44989690193](https://github.com/puttipong2025/LanFlow/actions/runs/44989690193). Vercel deployment `dpl_AMQAdFpNDH8bS7jVv63vW9cPAVdz` is READY, its Git SHA matches the implementation commit, and `https://lan-flow-alpha.vercel.app` points to it. Login returns 200; unauthenticated retained evidence/config APIs return 401.
3. After both CI jobs passed, applied exactly `20261122020000_remove_rubber_bill_evidence_review.sql` and `20261122030000_index_cash_count_retention_candidates.sql` using linked `supabase db push`. The previously deployed `20261122010000` was not reapplied.

## Backup and database verification

- A consistent read-only exported snapshot captured public/private schema, migration history, review periods/decisions/projection and Telegram settings before removal. Private archives and checksums are in ignored `output/production-backups/evidence-combined-20261122/`; never commit these data archives. Restore rehearsal loaded every data COPY block into temporary tables and rolled back: 41,729 projection rows, one period, zero decisions, one Telegram setting and 427 migration records.
- Cloud migration ledger ends at `20261122030000`. A final linked dry-run reports the remote database is up to date. The CLI emitted a pg-delta certificate/cache warning after successful SQL application; direct catalog/ledger verification and the subsequent dry-run confirmed the applied state.
- All five changed function definitions match the tested disposable database. Review tables, projection triggers and evidence-only Telegram columns are absent. Android completion/backup functions and their access boundaries remain. Authenticated read-only calls confirm ordinary Telegram settings and Badge queries work without review fields/modules, and the abandoned-round retention group remains available.
- Fingerprints match for profiles, locations, user-location assignments, evidence-file mappings, Cash Count documents and bank evidence. All 42,524 preexisting bills and 47,543 preexisting weigh items retain their hashes; six bills and ten items were inserted by concurrent application traffic during release. Auth user count remains 55; its aggregate hash changed with five recent `updated_at` values, so no byte-for-byte Auth claim is made. Neither migration modifies Auth.
- Both history-retention cron jobs continue succeeding. No manual production cleanup, fixture insert, database reset or Drive file mutation was used for verification.

## Checks

- Local combined database: 95 SQL files / 2,442 assertions passed after retirement.
- Implementation CI: 95 SQL files / 2,442 assertions, 44 database concurrency tests, 107 Route tests, one UI smoke and 1,643 isolated tests passed; two existing opt-in live OCR tests skipped.
- Local `npm run verify` and 107 Route tests passed: lint, types, source/import checks, login outage handling, production/PWA build, Service Worker and bundle budget included.

The review feature is now retired in production, while Android evidence capture/OCR/Drive and ordinary Badge/Telegram behavior remain. The query performance follow-up is deployed, rather than merely locally verified. Recovery uses the private pre-removal archives and a forward fix; preserve append-only migration history.
