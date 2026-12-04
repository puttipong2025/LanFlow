-- Reports read product_type through the authenticated client. Rubber bill reads
-- use column grants to keep internal OCR provenance hidden; new columns do not
-- inherit those grants. Preserve that boundary and the existing branch RLS.
grant select (product_type) on public.rubber_bills to authenticated;
