begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
create temp table promotion_notice(n jsonb);
insert into promotion_notice values('{"headline":"สมัคร","intro":"เตรียม","documents":"เอกสาร","note":"ลูกค้าใหม่","deadline":"วันหมดเขต"}');
select extensions.ok(private.valid_fsc_notice(n),'old notices default to calculated promotion') from promotion_notice;
select extensions.ok(private.valid_fsc_notice(n||jsonb_build_object('headline', U&'\0009\00A0')), 'optional notice fields may contain only whitespace') from promotion_notice;
select extensions.ok(private.valid_fsc_notice(n||jsonb_build_object('promotion',jsonb_build_object('mode',mode,'text',txt))), 'valid promotion '||mode)
from promotion_notice cross join (values ('calculate',''),('hidden',''),('text','สมัครที่สาขา')) v(mode,txt);
select extensions.ok(not private.valid_fsc_notice(n||jsonb_build_object('promotion',p)), 'invalid promotion rejected: '||p::text)
from promotion_notice cross join (values ('null'::jsonb),('[]'::jsonb),('{"mode":"bad","text":"x"}'::jsonb),
('{"mode":"text","text":" "}'::jsonb),('{"mode":"text"}'::jsonb),('{"mode":"hidden","text":5}'::jsonb),
(jsonb_build_object('mode','text','text',U&'\0009\000A\00A0\3000')),
(jsonb_build_object('mode','text','text',repeat('x',501)))) v(p);
select extensions.ok(private.valid_fsc_notice(n||jsonb_build_object('promotion',jsonb_build_object('mode','text','text',repeat('🌱',500)))), 'the limit counts Unicode characters') from promotion_notice;
insert into public.locations(id,name,code) values('fc180000-0000-4000-8000-000000000001','Promotion test','FCP18');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('fc180000-0000-4000-8000-000000000002','0899180002','Promotion manager','admin',true,true);
select set_config('request.jwt.claim.sub','fc180000-0000-4000-8000-000000000002',true);
select extensions.is(pg_temp.save_fsc_coupon_settings('fc180000-0000-4000-8000-000000000001',false,0,'normal',1.5,
 n||'{"promotion":{"mode":"text","text":"ข้อความเอง"}}'::jsonb)#>>'{notice,promotion,text}','ข้อความเอง','RPC persists text promotion') from promotion_notice;
select extensions.is(pg_temp.save_fsc_coupon_settings('fc180000-0000-4000-8000-000000000001',false,1,'legacy')#>>'{notice,promotion,mode}','text','legacy retains folded settings');
select extensions.throws_ok($q$select pg_temp.save_fsc_coupon_settings('fc180000-0000-4000-8000-000000000001',false,2,'normal',1.5,
 n||'{"promotion":{"mode":"text","text":""}}'::jsonb) from promotion_notice$q$,'22023','BRANCH_SETTINGS_INVALID','RPC rejects blank static text');
select extensions.throws_ok($q$select pg_temp.save_fsc_coupon_settings('fc180000-0000-4000-8000-000000000001',false,2,'normal',1.5,
 n||jsonb_build_object('promotion',jsonb_build_object('mode','text','text',U&'\0009\000A\00A0'))) from promotion_notice$q$,
 '22023','BRANCH_SETTINGS_INVALID','RPC rejects static text containing only whitespace');
select * from extensions.finish();
rollback;
