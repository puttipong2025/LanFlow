begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('af010000-0000-4000-8000-000000000001','0899108101','Spacing manager','admin',true,true),
 ('af010000-0000-4000-8000-000000000002','0899108102','Spacing ordinary','admin',true,false);
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.is(public.get_receipt_spacing(),'{"spacingMm":40,"revision":0}'::jsonb,'default');
select extensions.is(public.save_receipt_spacing(10,0),'{"spacingMm":10,"revision":1}'::jsonb,'minimum');
select extensions.is(public.save_receipt_spacing(50,1),'{"spacingMm":50,"revision":2}'::jsonb,'maximum');
select extensions.throws_ok('select public.save_receipt_spacing(20,0)','40001','RECEIPT_SPACING_CONFLICT','stale writer');
select extensions.throws_ok(format('select public.save_receipt_spacing(%s,2)',v),'22023','RECEIPT_SPACING_INVALID','invalid '||v)
from unnest(array['9','51','10.5','null','''NaN''::numeric','''Infinity''::numeric']) v;
select extensions.throws_ok('update public.receipt_spacing_settings set spacing_mm=20','42501',null::text,'direct writes denied');
select set_config('request.jwt.claim.sub','af010000-0000-4000-8000-000000000002',true);
select extensions.is(public.get_receipt_spacing()->>'spacingMm','50','ordinary reader');
select extensions.throws_ok('select public.save_receipt_spacing(20,2)','42501','FORBIDDEN','ordinary writer denied');
reset role;
select extensions.ok(not has_function_privilege('anon','public.get_receipt_spacing()','execute'),'anon cannot read');
select extensions.ok(not has_function_privilege('anon','public.save_receipt_spacing(numeric,numeric)','execute'),'anon cannot write');
select extensions.ok(private.valid_fsc_notice('{"headline":"","intro":"","documents":"","note":"","deadline":""}'),'empty notice accepted');
select extensions.ok(not private.valid_fsc_notice('{"headline":"","intro":"","documents":"","note":"","deadline":"","promotion":{"mode":"text","text":""}}'),'promotion text still required');
select * from extensions.finish();
rollback;
