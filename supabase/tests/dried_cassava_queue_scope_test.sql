begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values
 ('dd020000-0000-4000-8000-000000000001','Queue product fixture','QPSCOPE',true);
insert into auth.users(id,aud,role) values
 ('dd010000-0000-4000-8000-000000000001','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('dd010000-0000-4000-8000-000000000001','0899102992','Queue product manager','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('dd010000-0000-4000-8000-000000000001','dd020000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','dd010000-0000-4000-8000-000000000001',true);
select set_config('request.headers','{}',true);
insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type)
select command_id,'dd020000-0000-4000-8000-000000000001','dd010000-0000-4000-8000-000000000001',product,'create','scope-fixture',
 jsonb_build_object('operation','create','commandId',command_id,'locationId','dd020000-0000-4000-8000-000000000001',
   'clientTempId',product,'actorUserId','dd010000-0000-4000-8000-000000000001')
   ||case when product='dried_cassava' then '{"productType":"dried_cassava"}'::jsonb else '{}'::jsonb end,
 '{}','paused',product from (values
 ('dd030000-0000-4000-8000-000000000001'::uuid,'rubber'),
 ('dd030000-0000-4000-8000-000000000002'::uuid,'dried_cassava')) as v(command_id,product);

-- Disproof controls: same actor/branch/command is valid with its own product.
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000001')->>'clientTempId','rubber','legacy rubber receipt remains readable');
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000002'),null::jsonb,'rubber cannot read dried_cassava command');
select extensions.is(jsonb_array_length(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001')->'rows'),1,'legacy queue page scopes its rows');
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001')#>>'{counts,pending}','1','legacy queue count scopes its rows');
select extensions.throws_ok($$select public.manage_rubber_queue('dd030000-0000-4000-8000-000000000002',1,'retry')$$,
 'P0001','FORBIDDEN','rubber cannot retry dried_cassava');
select extensions.is((select version from private.rubber_queue_jobs where client_temp_id='dried_cassava'),1::bigint,'rejected cross-product retry has no side effect');

select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000002')->>'productType','dried_cassava','dried_cassava receipt keeps product metadata');
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000001'),null::jsonb,'dried_cassava cannot read rubber command');
select extensions.is(jsonb_array_length(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001')->'rows'),1,'dried_cassava legacy page scopes its rows');
select extensions.throws_ok($$select public.manage_rubber_queue('dd030000-0000-4000-8000-000000000001',1,'retry')$$,
 'P0001','FORBIDDEN','dried_cassava cannot retry rubber');
select extensions.is(public.manage_rubber_queue('dd030000-0000-4000-8000-000000000002',1,'retry')->>'state','queued','matching dried_cassava retry works');
select extensions.throws_ok($$select public.manage_rubber_queue('dd030000-0000-4000-8000-000000000002',1,'retry')$$,
 'P0001','QUEUE_CHANGED','optimistic retry version fence remains');
select set_config('request.headers','{}',true);
select extensions.is(public.manage_rubber_queue('dd030000-0000-4000-8000-000000000001',1,'retry')->>'state','queued','matching legacy rubber retry works');

update private.rubber_queue_jobs set state='correction_required' where location_id='dd020000-0000-4000-8000-000000000001';
select extensions.is(public.get_rubber_queue_draft('dd030000-0000-4000-8000-000000000001')#>>'{payload,clientTempId}','rubber','legacy rubber draft remains readable');
select extensions.throws_ok($$select public.get_rubber_queue_draft('dd030000-0000-4000-8000-000000000002')$$,
 'P0001','FORBIDDEN','rubber cannot open dried_cassava correction');
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.is(public.get_rubber_queue_draft('dd030000-0000-4000-8000-000000000002')#>>'{payload,productType}','dried_cassava','matching dried_cassava draft works');
select extensions.throws_ok($$select public.get_rubber_queue_draft('dd030000-0000-4000-8000-000000000001')$$,
 'P0001','FORBIDDEN','dried_cassava cannot open rubber correction');

insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type)
values('dd030000-0000-4000-8000-000000000003','dd020000-0000-4000-8000-000000000001',
 'dd010000-0000-4000-8000-000000000009','closed-dried_cassava','create','closed-scope',null,'{}','paused','dried_cassava');
select set_config('request.headers','{}',true);
select extensions.throws_ok($$select public.manage_rubber_queue('dd030000-0000-4000-8000-000000000003',1,'retire')$$,
 'P0001','FORBIDDEN','rubber cannot retire dried_cassava work from a closed account');
select extensions.is((select state from private.rubber_queue_jobs where client_temp_id='closed-dried_cassava'),'paused','cross-product retirement leaves work intact');
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.is(public.manage_rubber_queue('dd030000-0000-4000-8000-000000000003',1,'retire')#>>'{result,status}',
 'discarded','manager can retire matching-product work from a closed account');

-- Compaction removes payloads; persisted product must still scope the receipt.
update private.rubber_queue_jobs set state='done',payload=null,completed_at=now(),result='{"status":"discarded"}'
 where location_id='dd020000-0000-4000-8000-000000000001';
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000002')->>'productType','dried_cassava','compacted dried_cassava history keeps routing identity');
select extensions.is(public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000001'),null::jsonb,'compacted rubber receipt stays hidden from dried_cassava');
insert into public.rubber_bill_approval_requests(operation,location_id,client_temp_id,idempotency_key,base_revision_no,
 matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone,product_type)
select 'create','dd020000-0000-4000-8000-000000000001','dried-scope-'||product,'dried-scope-'||product,0,
 array['price'],jsonb_build_object('productType',product),'dd010000-0000-4000-8000-000000000001','fixture','0899102992',product
from unnest(array['rubber','cassava','dried_cassava']) product;
select extensions.is(public.get_purchase_pending_approval_counts(array['dd020000-0000-4000-8000-000000000001'::uuid])-'byLocation',
 '{"rubber":1,"cassava":1,"dried_cassava":1}'::jsonb,'one header query separates all three pending products');
select extensions.is((select item_count from public.get_actionable_badge_counts()
 where location_id='dd020000-0000-4000-8000-000000000001' and module_id='dried-cassava'),1::bigint,
 'in-app dried badge uses navigation slug and counts its own pending approval');
select extensions.is((select item_count from public.get_actionable_badge_counts()
 where location_id='dd020000-0000-4000-8000-000000000001' and module_id='cassava'),1::bigint,
 'head badge remains separate from dried');
insert into public.document_deletion_audits(document_kind,source_id,document_no,location_id,deleted_by_user_id,deleted_by_name,deleted_at,previous_status)
values('rubber_export','dd040000-0000-4000-8000-000000000001','DRIED-DELETED',
 'dd020000-0000-4000-8000-000000000001','dd010000-0000-4000-8000-000000000001','fixture',now(),'draft');
select extensions.is((select product_type from public.document_deletion_audits where document_no='DRIED-DELETED'),
 'dried_cassava','retained deletion audit preserves dried routing identity');
update public.profiles set can_access_super_admin_features=false where id='dd010000-0000-4000-8000-000000000001';
delete from public.user_locations where user_id='dd010000-0000-4000-8000-000000000001';
select extensions.throws_ok($$select public.get_rubber_queue('dd020000-0000-4000-8000-000000000001',
 'dd030000-0000-4000-8000-000000000002')$$,'P0001','FORBIDDEN','product header never grants branch access');
select * from extensions.finish();
rollback;
