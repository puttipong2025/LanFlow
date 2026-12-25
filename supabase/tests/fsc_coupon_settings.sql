begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values
 ('fc020000-0000-4000-8000-000000000001','FSC A','FSCA',true),
 ('fc020000-0000-4000-8000-000000000002','FSC B','FSCB',true);
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('fc010000-0000-4000-8000-000000000001','0899108001','FSC manager','admin',true,true),
 ('fc010000-0000-4000-8000-000000000002','0899108002','FSC ordinary','admin',true,false);
select extensions.ok((select not show_fsc_coupon and fsc_coupon_revision=0 from public.locations where code='FSCA'),'coupon defaults off');
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.is(pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',true,0) - 'mode' - 'rate' - 'notice','{"enabled":true,"revision":1}'::jsonb,'manager can enable');
select extensions.throws_ok($$select pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',false,0)$$,'40001','BRANCH_SETTINGS_CONFLICT','stale writer cannot override');
select extensions.throws_ok($$select pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',null,1)$$,'22023','BRANCH_SETTINGS_INVALID','invalid setting rejected');
select extensions.throws_ok($$select pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000099',true,0)$$,'P0002','BRANCH_SETTINGS_NOT_FOUND','unknown branch rejected');
reset role;
insert into public.profiles(id,phone,name,role,is_active)
select 'fc010000-0000-4000-8000-000000000003','0899108003','FSC super test','super_admin',true
where not exists(select 1 from public.profiles where role='super_admin');
select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='super_admin' limit 1),true);
set local role authenticated;
select extensions.throws_ok($$update public.locations set show_fsc_coupon=false where id='fc020000-0000-4000-8000-000000000001'$$,'42501','FSC_COUPON_RPC_REQUIRED','even super admin direct table write rejected');
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000001',true);
select extensions.is(pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',false,1) - 'mode' - 'rate' - 'notice','{"enabled":false,"revision":2}'::jsonb,'manager can disable');
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',true,2)$$,'42501','BRANCH_SETTINGS_FORBIDDEN','ordinary admin rejected');
reset role;
select extensions.ok((select not show_fsc_coupon and fsc_coupon_revision=0 from public.locations where code='FSCB'),'other branch unchanged');
select extensions.ok(not has_function_privilege('anon','public.save_fsc_coupon_settings(uuid,boolean,integer,text,numeric,jsonb)','execute'),'anonymous cannot call RPC');
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000001',true);
with notice(n) as (values(jsonb_build_object('headline','สมัคร','intro','เตรียมเอกสาร','documents','เอกสาร','note','ข้อ 1–2','deadline','20 ธันวาคม 2569')))
select extensions.throws_ok(format('select pg_temp.save_fsc_coupon_settings(%L,true,2,null,null,%L::jsonb)',
 'fc020000-0000-4000-8000-000000000001',(n-k)::text),'22023','BRANCH_SETTINGS_INVALID','missing notice field rejected: '||k)
from notice cross join unnest(array['headline','intro','documents','note','deadline']) k;
with notice(n) as (values(jsonb_build_object('headline','สมัคร','intro','เตรียมเอกสาร','documents','เอกสาร','note','ข้อ 1–2','deadline','20 ธันวาคม 2569')))
select extensions.ok(private.valid_fsc_notice(n),'complete notice remains valid') from notice;
select extensions.ok(not private.valid_fsc_notice('{"headline":null,"intro":"text"}'::jsonb),'null and missing notice fields rejected');
update public.profiles set can_access_super_admin_features=false where id='fc010000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.throws_ok($$select pg_temp.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',true,2)$$,'42501','BRANCH_SETTINGS_FORBIDDEN','permission revocation enforced');
reset role;
select * from extensions.finish();
rollback;
