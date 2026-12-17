# FSC contact phone — Business Logic / Route scrutiny

Date: 2026-12-17. Scope: the FSC phone flow on top of `9cc9b61c`, including saved edits, admission, retry, RPC and feed/receipt handling.

## Finding: saved edits normalized an immutable snapshot

`src/components/rubber-bills/RubberBillModal.tsx:83` initialized edit state with the **result** of `parseFscPurchase`. That parser trims notice strings and reconstructs a known-field object (`src/lib/rubber-bills/fsc-purchase.ts:35`, `:54`). It therefore changed an already accepted snapshot containing outer whitespace or extra metadata before an edit was submitted.

Both bill Routes validate this metadata but forward the original payload to SQL. SQL permits those strings/extra fields while comparing saved FSC snapshots as whole JSONB values (`supabase/migrations/20261217015000_align_fsc_notice_whitespace.sql`, `20261217016000_fsc_contact_phone.sql:9`). Consequently, even an edit that did not intentionally change FSC could fail with `FSC_SNAPSHOT_IMMUTABLE`.

Minimal fix: still validate with the shared parser, then retain the original accepted snapshot in form state. Rejected/unadmitted drafts continue to rebuild their snapshot. Invalid data still fails validation; database immutability is unchanged. No Route, schema, RPC or migration change is needed.

## Trace and negative findings

- `FscBillChoice` checks two distinct document options, phone and ready price policy. `RubberBillModal` rechecks the conditions before entering the form. The phone remains separate from the customer name.
- `submission.ts` forwards the complete snapshot. `map-feed-row.ts` and `local-feed.ts` return it without rewriting its contents.
- Both `src/app/api/lanflow/rubber-bills/route.ts` and `queue/route.ts` authenticate, bound/read JSON and validate FSC before RPC. Queue responses bind permanent FSC rejections to command identity. A legacy Route parser rejection also stops automatic retry: `sync-failure.ts` recognizes the failed HTTP 400 and permits draft correction; it does not require the queue-specific code.
- SQL preserves legacy snapshots without a phone, checks supplied phone strings and freezes accepted price/contact data. PDF rendering consumes a separate display model and does not add contact phone data to the customer name.
- Strict `noUnusedLocals`/`noUnusedParameters` passed. Relevant exported FSC functions and the QR constant still have callers (QR remains used by the other product coupons). No dead code was removed.

## Debug ledger

| Experiment | Result / implication |
| --- | --- |
| Existing form submission with padded notice text | Reproduced a different saved snapshot before any Route call; rules out transport as the initial cause. |
| Canonical control versus whitespace and extra-field variants | Canonical passed, both other variants failed before the fix; the parser projection is the differential. |
| Isolated local SQL fixture with whitespace and extra metadata | 41 assertions passed; confirmed acceptance, queue persistence, unchanged edit and rejection of a normalized snapshot. All fixture data rolled back. |
| Retain the validated original snapshot | All three regression variants pass; shared validation and SQL immutability remain enabled. |

Evidence: ignored `output/fsc-verification/phone-scrutiny-*.log`. Permanent regression cases are in `tests/fsc-purchase-interaction.spec.ts`.

Verification after the fix: targeted form/queue/Route/recovery tests **191 passed**; FSC tests on Linux Node 22 **24 passed**; isolated SQL **41 passed**. `npm run verify` passed lint, types, size/import checks, auth outage, **2,497 tests / 2 existing skips**, production build, SW and bundle budgets. The strict unused check and `git diff --check` passed.

Follow-up review passed 217 relevant tests, strict unused and diff checks without another production code change. Logs: `phone-round2-targeted.log` and `phone-round2-unused.log`.

Verdict: ship. The fix preserves accepted data while retaining database validation. At review time Production was `9cc9b61c`; the user subsequently requested `push main` and `supabase db push`. No new migration is needed. The linked database dry run is up to date. Final commit/CI/deployment evidence is maintained in vault `10_Daily/2026-12-17 1`; device/printer acceptance remains pending.
