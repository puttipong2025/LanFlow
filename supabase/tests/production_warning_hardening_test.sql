begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
select extensions.ok(not has_function_privilege('anon','public.get_purchase_report_transfer_evidence(uuid)','EXECUTE'),'anonymous evidence RPC access is revoked');
select extensions.ok(has_function_privilege('authenticated','public.get_purchase_report_transfer_evidence(uuid)','EXECUTE'),'signed in report readers retain execute');
select extensions.ok(has_function_privilege('service_role','public.get_purchase_report_transfer_evidence(uuid)','EXECUTE'),'server report callers retain execute');
select extensions.is(public.calculate_time_segment_paid_days('2026-12-20 08:00+07','2026-12-20 16:00+07'),1::numeric,'paid days preserve the Bangkok cutoff');
select extensions.is(public.calculate_time_segment_paid_days('2026-12-20 08:00+07','2026-12-20 12:00+07'),0.5::numeric,'partial paid days remain half a day');
select extensions.is(public.calculate_time_segment_paid_days(null,now()),0::numeric,'null start remains zero');
select extensions.ok((select proconfig @> array['search_path=""'] from pg_proc where oid='public.prevent_location_change()'::regprocedure),'prevent_location_change() has a fixed path');
select extensions.ok((select proconfig @> array['search_path=""'] from pg_proc where oid='public.get_stock_balance(uuid,uuid)'::regprocedure),'get_stock_balance(uuid,uuid) has a fixed path');
select extensions.ok((select proconfig @> array['search_path=""'] from pg_proc where oid='public.calculate_time_segment_paid_days(timestamptz,timestamptz)'::regprocedure),'calculate_time_segment_paid_days(timestamptz,timestamptz) has a fixed path');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='customer_bank_accounts' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'customer_bank_accounts has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='customer_contacts' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'customer_contacts has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='customer_farms' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'customer_farms has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='customers' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'customers has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='income_expense_approval_keywords' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'income_expense_approval_keywords has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='income_sale_items' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'income_sale_items has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='locations' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'locations has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='money_transfers' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'money_transfers has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='stock_products' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'stock_products has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='transport_staff_bank_accounts' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'transport_staff_bank_accounts has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='transport_staff_contacts' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'transport_staff_contacts has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='transport_staff_plates' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'transport_staff_plates has one permissive read policy');
select extensions.is((select count(*)::integer from pg_policies where schemaname='public' and tablename='transport_staffs' and permissive='PERMISSIVE' and cmd in ('ALL','SELECT') and roles @> array['authenticated']::name[]),1,'transport_staffs has one permissive read policy');
select extensions.ok(to_regclass('public.idx_customer_bank_accounts_primary') is not null and to_regclass('public.customer_bank_accounts_only_one_primary') is null,'one unique primary index remains');
select extensions.ok(not exists(select 1 from pg_policies where schemaname='public' and qual like '%auth.uid()%' and qual not like '%SELECT auth.uid()%'),'Auth uid uses a statement initplan');
-- Exercise function behavior and real authorization, not only catalog flags.
create temp table warning_trigger_fixture(location_id uuid);
create trigger warning_location_lock before update on warning_trigger_fixture
 for each row execute function public.prevent_location_change();
insert into warning_trigger_fixture values('cd040000-0000-4000-8000-000000000001');
select extensions.lives_ok($q$update warning_trigger_fixture set location_id=location_id$q$,'same location update remains allowed');
select extensions.throws_ok($q$update warning_trigger_fixture set location_id='cd040000-0000-4000-8000-000000000002'$q$,'P0001','location_id is locked after creation','location change remains forbidden');
insert into public.locations(id,name,code) values
 ('cd040000-0000-4000-8000-000000000001','Warnings branch one','W401'),
 ('cd040000-0000-4000-8000-000000000002','Warnings branch two','W402');
insert into public.profiles(id,phone,name,role,is_active) values
 ('cd040000-0000-4000-8000-000000000011','0890400011','Warnings admin','admin',true),
 ('cd040000-0000-4000-8000-000000000012','0890400012','Warnings unrelated admin','admin',true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('cd040000-0000-4000-8000-000000000011','cd040000-0000-4000-8000-000000000001',true),
 ('cd040000-0000-4000-8000-000000000012','cd040000-0000-4000-8000-000000000002',true);
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,created_by_user_id,created_by_name,created_by_phone)
 values('cd040000-0000-4000-8000-000000000021','WARN-REPORT',current_date,991,'cd040000-0000-4000-8000-000000000001',now(),'cd040000-0000-4000-8000-000000000011','Warnings admin','0890400011');
select set_config('request.jwt.claim.sub','cd040000-0000-4000-8000-000000000011',true);
set local role authenticated;
select extensions.is(public.get_purchase_report_transfer_evidence('cd040000-0000-4000-8000-000000000021'),'{"snapshots":[],"supplements":[]}'::jsonb,'assigned report admin can still read empty evidence');
select extensions.throws_ok($q$select public.get_purchase_report_transfer_evidence('cd040000-0000-4000-8000-000000000022')$q$,'P0001','FORBIDDEN','missing report is not exposed');
select set_config('request.jwt.claim.sub','cd040000-0000-4000-8000-000000000012',true);
select extensions.throws_ok($q$select public.get_purchase_report_transfer_evidence('cd040000-0000-4000-8000-000000000021')$q$,'P0001','FORBIDDEN','another branch admin cannot read report evidence');
reset role;
update public.profiles set is_active=false where id='cd040000-0000-4000-8000-000000000011';
select set_config('request.jwt.claim.sub','cd040000-0000-4000-8000-000000000011',true);
set local role authenticated;
select extensions.throws_ok($q$select public.get_purchase_report_transfer_evidence('cd040000-0000-4000-8000-000000000021')$q$,'P0001','FORBIDDEN','inactive admin cannot read report evidence');
reset role;
set local role anon;
select extensions.throws_ok($q$select public.get_purchase_report_transfer_evidence('cd040000-0000-4000-8000-000000000021')$q$,'42501','permission denied for function get_purchase_report_transfer_evidence','anonymous execution is blocked before entering report logic');
reset role;
select * from extensions.finish();
rollback;
