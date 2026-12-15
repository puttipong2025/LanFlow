begin;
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
select extensions.is(public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',true,0),'{"enabled":true,"revision":1}'::jsonb,'manager can enable');
select extensions.throws_ok($$select public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',false,0)$$,'40001','FSC_COUPON_CONFLICT','stale writer cannot override');
select extensions.throws_ok($$select public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',null,1)$$,'22023','FSC_COUPON_INVALID','invalid setting rejected');
select extensions.throws_ok($$select public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000099',true,0)$$,'P0002','FSC_COUPON_NOT_FOUND','unknown branch rejected');
reset role;
select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='super_admin'),true);
set local role authenticated;
select extensions.throws_ok($$update public.locations set show_fsc_coupon=false where id='fc020000-0000-4000-8000-000000000001'$$,'42501','FSC_COUPON_RPC_REQUIRED','even super admin direct table write rejected');
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000001',true);
select extensions.is(public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',false,1),'{"enabled":false,"revision":2}'::jsonb,'manager can disable');
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',true,2)$$,'42501','FSC_COUPON_FORBIDDEN','ordinary admin rejected');
reset role;
select extensions.ok((select not show_fsc_coupon and fsc_coupon_revision=0 from public.locations where code='FSCB'),'other branch unchanged');
select extensions.ok(not has_function_privilege('anon','public.save_fsc_coupon_settings(uuid,boolean,integer)','execute'),'anonymous cannot call RPC');
update public.profiles set can_access_super_admin_features=false where id='fc010000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub','fc010000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.throws_ok($$select public.save_fsc_coupon_settings('fc020000-0000-4000-8000-000000000001',true,2)$$,'42501','FSC_COUPON_FORBIDDEN','permission revocation enforced');
reset role;
select * from extensions.finish();
rollback;
