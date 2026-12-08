begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('8d080000-0000-4000-8000-000000000071','0898800071','Master scrutiny manager one','admin',true,true),
 ('8d080000-0000-4000-8000-000000000072','0898800072','Master scrutiny manager two','admin',true,true);
create temp table scrutiny_results(k text primary key,v jsonb);
grant all on scrutiny_results to authenticated;
select set_config('request.jwt.claim.sub','8d080000-0000-4000-8000-000000000071',true);
set local role authenticated;
insert into scrutiny_results values('deleted',public.save_transport_staff_master_data('{"mainName":"Deleted staff","idempotencyKey":"scrutiny-deleted-staff"}'));
select public.delete_master_data('transport',(select (v->>'id')::uuid from scrutiny_results where k='deleted'));
select extensions.throws_ok($q$select public.save_transport_staff_master_data(jsonb_build_object('staffId',(select v->>'id' from scrutiny_results where k='deleted'),'mainName','Stale editor resurrects staff'))$q$,
 'P0002','Master record not found','stale edit cannot resurrect soft-deleted transport staff');
select extensions.is((select record_status::text from public.transport_staffs where id=(select (v->>'id')::uuid from scrutiny_results where k='deleted')),'deleted','deleted status remains deleted');
insert into scrutiny_results values('long-source',public.save_customer_master_data('{"mainName":"Long-key source","class":"สาขานี้จ่าย","idempotencyKey":"scrutiny-long-source"}'));
select extensions.lives_ok($q$insert into scrutiny_results values('long-target',public.move_master_data(jsonb_build_object('sourceType','customer','sourceId',(select v->>'id' from scrutiny_results where k='long-source'),'revisionNo',0,'requestId',repeat('x',200))))$q$,
 'move accepts the documented 200-character request key');
insert into scrutiny_results values('actor-one-source',public.save_customer_master_data('{"mainName":"Actor one source","class":"สาขานี้จ่าย","idempotencyKey":"scrutiny-actor-one"}'));
select extensions.lives_ok($q$insert into scrutiny_results values('actor-one-target',public.move_master_data(jsonb_build_object('sourceType','customer','sourceId',(select v->>'id' from scrutiny_results where k='actor-one-source'),'revisionNo',0,'requestId','scrutiny-shared-key')))$q$,
 'first actor move succeeds');
reset role;
select set_config('request.jwt.claim.sub','8d080000-0000-4000-8000-000000000072',true);
set local role authenticated;
insert into scrutiny_results values('actor-two-source',public.save_customer_master_data('{"mainName":"Actor two source","class":"สาขานี้จ่าย","idempotencyKey":"scrutiny-actor-two"}'));
select extensions.lives_ok($q$insert into scrutiny_results values('actor-two-target',public.move_master_data(jsonb_build_object('sourceType','customer','sourceId',(select v->>'id' from scrutiny_results where k='actor-two-source'),'revisionNo',0,'requestId','scrutiny-shared-key')))$q$,
 'different actors can use the same request key without conflicting target identities');
reset role;
select extensions.is((select count(distinct v->>'id') from scrutiny_results where k in ('actor-one-target','actor-two-target')),2::bigint,'both actors have their own destination record');
select * from extensions.finish();
rollback;
