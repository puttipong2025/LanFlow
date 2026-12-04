begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

select extensions.ok(has_column_privilege('authenticated','public.rubber_bills','product_type','SELECT'),
  'authenticated report reads can select the public product discriminator');
set local role authenticated;
select extensions.lives_ok($query$
  select id, product_type, bill_date, server_bill_no, local_bill_no, customer_name,
    bill_type, net_weight, average_price, net_rubber_value, deduction_total,
    net_total, source_rubber_export_id
  from public.rubber_bills limit 0
$query$, 'the real report bill projection is readable by authenticated callers');
reset role;

select extensions.ok(not has_table_privilege('authenticated','public.rubber_bills','SELECT'),
  'the column grant does not expose every bill column');
select extensions.ok(not has_column_privilege('anon','public.rubber_bills','product_type','SELECT'),
  'anonymous callers cannot read bill product types');
select extensions.ok(not has_column_privilege('authenticated','public.rubber_bills','product_type','UPDATE'),
  'product updates remain restricted to business RPCs');
select extensions.ok(not has_column_privilege('authenticated','public.rubber_bills','ocr_source_id','SELECT'),
  'internal OCR source IDs remain server-only');
select extensions.ok(not has_column_privilege('authenticated','public.rubber_bills','ocr_image_sha256','SELECT'),
  'internal OCR image hashes remain server-only');
select extensions.ok((select relrowsecurity from pg_class where oid='public.rubber_bills'::regclass),
  'row level security remains enabled for branch-scoped reads');

select * from extensions.finish();
rollback;
