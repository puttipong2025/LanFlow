begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values
 ('cb020000-0000-4000-8000-000000000001','Queue product fixture','QPSCOPE',true);
insert into auth.users(id,aud,role) values
 ('cb010000-0000-4000-8000-000000000001','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('cb010000-0000-4000-8000-000000000001','0899102991','Queue product manager','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('cb010000-0000-4000-8000-000000000001','cb020000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','cb010000-0000-4000-8000-000000000001',true);
select set_config('request.headers','{}',true);
insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type)
select command_id,'cb020000-0000-4000-8000-000000000001','cb010000-0000-4000-8000-000000000001',product,'create','scope-fixture',
 jsonb_build_object('operation','create','commandId',command_id,'locationId','cb020000-0000-4000-8000-000000000001',
   'clientTempId',product,'actorUserId','cb010000-0000-4000-8000-000000000001')
   ||case when product='cassava' then '{"productType":"cassava"}'::jsonb else '{}'::jsonb end,
 '{}','paused',product from (values
 ('cb030000-0000-4000-8000-000000000001'::uuid,'rubber'),
 ('cb030000-0000-4000-8000-000000000002'::uuid,'cassava')) as v(command_id,product);

-- Disproof controls: same actor/branch/command is valid with its own product.
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000001')->>'clientTempId','rubber','legacy rubber receipt remains readable');
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000002'),null::jsonb,'rubber cannot read cassava command');
select extensions.is(jsonb_array_length(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001')->'rows'),1,'legacy queue page scopes its rows');
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001')#>>'{counts,pending}','1','legacy queue count scopes its rows');
select extensions.throws_ok($$select public.manage_rubber_queue('cb030000-0000-4000-8000-000000000002',1,'retry')$$,
 'P0001','FORBIDDEN','rubber cannot retry cassava');
select extensions.is((select version from private.rubber_queue_jobs where client_temp_id='cassava'),1::bigint,'rejected cross-product retry has no side effect');

select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000002')->>'productType','cassava','cassava receipt keeps product metadata');
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000001'),null::jsonb,'cassava cannot read rubber command');
select extensions.is(jsonb_array_length(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001')->'rows'),1,'cassava legacy page scopes its rows');
select extensions.throws_ok($$select public.manage_rubber_queue('cb030000-0000-4000-8000-000000000001',1,'retry')$$,
 'P0001','FORBIDDEN','cassava cannot retry rubber');
select extensions.is(public.manage_rubber_queue('cb030000-0000-4000-8000-000000000002',1,'retry')->>'state','queued','matching cassava retry works');
select extensions.throws_ok($$select public.manage_rubber_queue('cb030000-0000-4000-8000-000000000002',1,'retry')$$,
 'P0001','QUEUE_CHANGED','optimistic retry version fence remains');
select set_config('request.headers','{}',true);
select extensions.is(public.manage_rubber_queue('cb030000-0000-4000-8000-000000000001',1,'retry')->>'state','queued','matching legacy rubber retry works');

update private.rubber_queue_jobs set state='correction_required' where location_id='cb020000-0000-4000-8000-000000000001';
select extensions.is(public.get_rubber_queue_draft('cb030000-0000-4000-8000-000000000001')#>>'{payload,clientTempId}','rubber','legacy rubber draft remains readable');
select extensions.throws_ok($$select public.get_rubber_queue_draft('cb030000-0000-4000-8000-000000000002')$$,
 'P0001','FORBIDDEN','rubber cannot open cassava correction');
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
select extensions.is(public.get_rubber_queue_draft('cb030000-0000-4000-8000-000000000002')#>>'{payload,productType}','cassava','matching cassava draft works');
select extensions.throws_ok($$select public.get_rubber_queue_draft('cb030000-0000-4000-8000-000000000001')$$,
 'P0001','FORBIDDEN','cassava cannot open rubber correction');

insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type)
values('cb030000-0000-4000-8000-000000000003','cb020000-0000-4000-8000-000000000001',
 'cb010000-0000-4000-8000-000000000009','closed-cassava','create','closed-scope',null,'{}','paused','cassava');
select set_config('request.headers','{}',true);
select extensions.throws_ok($$select public.manage_rubber_queue('cb030000-0000-4000-8000-000000000003',1,'retire')$$,
 'P0001','FORBIDDEN','rubber cannot retire cassava work from a closed account');
select extensions.is((select state from private.rubber_queue_jobs where client_temp_id='closed-cassava'),'paused','cross-product retirement leaves work intact');
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
select extensions.is(public.manage_rubber_queue('cb030000-0000-4000-8000-000000000003',1,'retire')#>>'{result,status}',
 'discarded','manager can retire matching-product work from a closed account');

-- Compaction removes payloads; persisted product must still scope the receipt.
update private.rubber_queue_jobs set state='done',payload=null,completed_at=now(),result='{"status":"discarded"}'
 where location_id='cb020000-0000-4000-8000-000000000001';
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000002')->>'productType','cassava','compacted cassava history keeps routing identity');
select extensions.is(public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000001'),null::jsonb,'compacted rubber receipt stays hidden from cassava');
update public.profiles set can_access_super_admin_features=false where id='cb010000-0000-4000-8000-000000000001';
delete from public.user_locations where user_id='cb010000-0000-4000-8000-000000000001';
select extensions.throws_ok($$select public.get_rubber_queue('cb020000-0000-4000-8000-000000000001',
 'cb030000-0000-4000-8000-000000000002')$$,'P0001','FORBIDDEN','product header never grants branch access');
select * from extensions.finish();
rollback;
