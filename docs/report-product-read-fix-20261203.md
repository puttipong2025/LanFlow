# Report product column read failure — 2026-12-03

Status: fixed and verified on application Local. No Cloud write or deployment.

## Cause and smallest fix

The report preview displayed “โหลดรายงานไม่สำเร็จ” and “ระบบรายงานขัดข้อง กรุณาลองใหม่” because its detail API received PostgreSQL `42501: permission denied for table rubber_bills`.

The existing OCR cutover (`20260824010000_rubber_bill_ocr_cutover.sql`) intentionally grants authenticated readers only selected bill columns, hiding internal OCR provenance. The product foundation (`20261202010000_purchase_product_foundation.sql`) added `product_type`, and the report detail route began selecting it, but the new column did not inherit the explicit read grants. This is a missing migration grant, unrelated to the Local password synchronization or account branch assignments.

Forward migration `20261203020000_purchase_product_report_read_grant.sql` grants only `SELECT (product_type)` to `authenticated`. The existing report route, RLS, write restrictions and internal OCR restrictions remain unchanged. Adding a service-role client or granting whole-table SELECT would unnecessarily expand access.

## Debug ledger

1. Runtime logs showed repeatable 500 responses with the same table permission error for reports in several branches.
2. A read-only authenticated SQL projection with every original report bill column succeeded. Adding only `product_type` failed, even with `LIMIT 0`. This rejects malformed business rows and RLS branch assignments as the cause of this failure.
3. Catalog inspection showed authenticated SELECT on the original columns and no SELECT on `product_type`. The foundation migration contains no corresponding column grant; this rejects an account-specific credential problem. Other product-bearing tables have table-level SELECT, so this missing inherited column grant is specific to `rubber_bills`.
4. The first HTTP test token lacked a session claim and correctly received 401; adding the existing Local session claim reproduced six HTTP 500 responses. This was a probe setup issue, separate from the observed report failure. No credentials, tokens or report row data were saved in the receipts.
5. Two new pgTAP assertions failed before the migration; six access-boundary controls passed. After the single-column grant, all eight passed and all six previously failing report endpoints returned HTTP 200.

## Verification and recovery

- Validated a full Local custom archive with `pg_restore --list` before applying the migration. Private archive and checksum receipt: ignored `output/report-product-read-20261203/`.
- Recorded the new forward in Local migration history; confirmed it was the only pending migration before applying it.
- Before/after row counts and fingerprints match across 146 public/private/Auth tables.
- `supabase/tests/purchase_product_report_read_test.sql`: 8/8 pass, including the real authenticated report projection, anonymous denial, RPC-only product updates, server-only OCR IDs/hashes and enabled RLS.
- Read-only HTTP probes of six existing reports: 500 before, 200 after. These verify the actual Next.js route and Local PostgREST grants, rather than a mocked database client.
- Report date/presentation/query-chunk/error-redaction regression suite: 13/13 pass.
- Refreshed `supabase-schema.sql` from the Local public/private schema. The change is the single new column grant.

The production source and database were not modified. Production requires this forward migration together with the product feature before that feature is deployed. No account password, business row, formula, report lock or report membership was changed.
