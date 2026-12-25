begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
-- Session gate is tested independently below. Business cases use a ready session.
create or replace function private.sms_access_allowed() returns boolean language sql stable as $$select true$$;
insert into auth.users(id,aud,role) select ('7e000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated' from generate_series(1,3) n;
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features,can_approve_rubber_bills) values
('7e000000-0000-4000-8000-000000000001','0897010031','Limit Approver','admin',true,false,true),
('7e000000-0000-4000-8000-000000000002','0897010032','Limit Manager','admin',true,true,false),
('7e000000-0000-4000-8000-000000000003','0897010033','Limit User','user',true,false,false);
insert into public.locations(id,name,code,is_active) values
('7e000000-0000-4000-8000-000000000011','Limit Assigned','LIM1',true),('7e000000-0000-4000-8000-000000000012','Limit Other','LIM2',true);
insert into public.user_locations(user_id,location_id,is_primary) values ('7e000000-0000-4000-8000-000000000001','7e000000-0000-4000-8000-000000000011',true);
create function pg_temp.actor(n integer) returns void language plpgsql as $$ declare actor_id text; begin
 actor_id:=case when n=4 then (select id::text from public.profiles where role='super_admin' and is_active limit 1) else '7e000000-0000-4000-8000-'||lpad(n::text,12,'0') end;
 perform set_config('request.jwt.claim.sub',actor_id,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_id,'role','authenticated')::text,true);
end $$;
update public.rubber_bill_approval_settings set central_price=30,admin_approval_allowance=3,edit_window_minutes=30,controls_revision=1 where id;
create function pg_temp.proposal(n integer,price numeric) returns jsonb language sql as $$ select jsonb_build_object(
 'operation','create','expectedRevisionNo',0,'locationId','7e000000-0000-4000-8000-000000000011',
 'clientTempId','limit-'||n,'localBillNo','limit-'||n,'idempotencyKey','limit-'||n,
 'billDate',(clock_timestamp() at time zone 'Asia/Bangkok')::date,'billType','weighing',
 'customerName','Limit Fixture','inputMethod','manual','deductWeight',0,'acidPackCount',0,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','Weigh','netWeight',100,'inWeight',100,'outWeight',0,'unitPrice',price,'sequenceNo',1))) $$;
insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select ('7e000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'create','7e000000-0000-4000-8000-000000000011','limit-'||n,'limit-'||n,0,array['price'],pg_temp.proposal(n,price),'7e000000-0000-4000-8000-000000000001','Limit Approver','0897010031'
from (values (21,33::numeric),(22,33.00001),(23,32::numeric),(24,34::numeric),(25,33::numeric)) v(n,price);

select pg_temp.actor(1);
select extensions.ok(to_regprocedure('public.get_purchase_approval_history(text,uuid,timestamptz,uuid,uuid)') is not null,'history API installed');
select extensions.lives_ok($$select public.delete_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000022')$$,'reject actual create above cap');
select extensions.is((select count(*) from private.purchase_creation_rejections),1::bigint,'one durable rejection');
select extensions.is((select decided_by_name from private.purchase_creation_rejections),'Limit Approver','actor snapshot is correct');
select extensions.is((select payload->>'netTotal' from private.purchase_creation_rejections),'3300','server computes historical amount');
select extensions.ok(not exists(select 1 from public.rubber_bills where client_temp_id='limit-22'),'rejection creates no bill');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber')->'rows'),1,'branch admin reads own history');
select extensions.ok(not ((public.get_purchase_approval_history('rubber')->'rows'->0->'snapshot') ? 'items'),'list omits weigh rows');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber',p_request=>'7e000000-0000-4000-8000-000000000022')->'rows'->0->'snapshot'->'items'),1,'detail contains weigh rows');
select extensions.throws_like($$select public.delete_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000022')$$,'ไม่มีสิทธิ์%','second rejection cannot duplicate');
select extensions.is((select count(*) from private.purchase_creation_rejections),1::bigint,'retry leaves single result');
-- An automatic replacement deletes without invoking the decision function.
delete from public.rubber_bill_approval_requests where id='7e000000-0000-4000-8000-000000000025';
select extensions.is((select count(*) from private.purchase_creation_rejections),1::bigint,'ordinary deletion is not rejection');
select extensions.is(public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000021')->>'status','approved','actual approved creation');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber')->'rows'),2,'approved and rejected share read');
create function pg_temp.edit_approved(n integer,price numeric) returns void language plpgsql as $$
declare b public.rubber_bills;
begin
 select * into b from public.rubber_bills where client_temp_id='limit-21';
 insert into public.rubber_bill_approval_requests(id,operation,bill_id,location_id,client_temp_id,idempotency_key,
 base_revision_no,matched_reasons,original_payload,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
 values(('7e000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'update',b.id,b.location_id,b.client_temp_id,'history-edit-'||n,
 b.revision_no,array['time'],private.current_rubber_bill_payload(b.id),
 pg_temp.proposal(21,price)||jsonb_build_object('operation','update','expectedRevisionNo',b.revision_no,'idempotencyKey','history-edit-'||n),
 '7e000000-0000-4000-8000-000000000001','Limit Approver','0897010031');
 perform public.approve_rubber_bill_approval_request(('7e000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid);
end $$;
select extensions.lives_ok($$select pg_temp.edit_approved(26,32)$$,'first edit approved');
select extensions.lives_ok($$select pg_temp.edit_approved(27,31)$$,'second edit approved');
select extensions.is((select net_total from public.rubber_bills where client_temp_id='limit-21'),3100::numeric,'live amount changed');
select extensions.is(public.get_purchase_approval_history('rubber',p_request=>'7e000000-0000-4000-8000-000000000021')->'rows'->0->'snapshot'->>'netTotal','3300','create history keeps original amount');
select extensions.is(public.get_purchase_approval_history('rubber',p_request=>'7e000000-0000-4000-8000-000000000026')->'rows'->0->'snapshot'->>'netTotal','3200','first edit history retains its amount');
select pg_temp.actor(3);
select extensions.throws_ok($$select public.get_purchase_approval_history('rubber')$$,'42501','FORBIDDEN','nonapprover denied');
select pg_temp.actor(2);
-- Three products and historical snapshots are independent from live bills.
insert into private.purchase_creation_rejections
select gen_random_uuid(),p,'7e000000-0000-4000-8000-000000000012','Requester',now(),'7e000000-0000-4000-8000-000000000002','Manager',now(),
private.purchase_history_payload(pg_temp.proposal(99,30)) from unnest(array['rubber','cassava','dried_cassava']) p;
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('cassava')->'rows'),1,'cassava isolated');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('dried_cassava')->'rows'),1,'dried cassava isolated');
select pg_temp.actor(1);
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber',p_location=>'7e000000-0000-4000-8000-000000000012')->'rows'),0,'cannot read unassigned branch');
select pg_temp.seed_branch_policy('7e000000-0000-4000-8000-000000000011','purchaseUi','{"rubber":false}'::jsonb);
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber')->'rows'),0,'hidden product excluded for branch admin');
select pg_temp.seed_branch_policy('7e000000-0000-4000-8000-000000000011','purchaseUi','{"rubber":true}'::jsonb);
select pg_temp.actor(2);
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber')->'rows'),5,'manager sees assigned and other branch history');
select extensions.throws_ok($$select public.get_purchase_approval_history('invalid')$$,'22023','INVALID_FILTER','invalid product denied');
select extensions.throws_ok($$select public.get_purchase_approval_history('rubber',p_before=>now())$$,'22023','INVALID_FILTER','partial cursor denied');
select extensions.ok(not has_table_privilege('authenticated','private.purchase_creation_rejections','select'),'raw history inaccessible');
-- Invalid legacy business payload does not block explicit rejection.
update public.rubber_bill_approval_requests set proposed_payload='{}' where id='7e000000-0000-4000-8000-000000000024';
select extensions.lives_ok($$select public.delete_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000024')$$,'legacy incomplete request can be rejected');
select extensions.is((select payload->>'incomplete' from private.purchase_creation_rejections where request_id='7e000000-0000-4000-8000-000000000024'),'true','legacy incompleteness explicit');
create function pg_temp.fail_history() returns trigger language plpgsql as $$begin raise exception 'HISTORY_STORAGE_TEST'; end$$;
create trigger fail_history before insert on private.purchase_creation_rejections for each row execute function pg_temp.fail_history();
select extensions.throws_ok($$select public.delete_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000023')$$,'P0001','HISTORY_STORAGE_TEST','storage failure rolls back rejection');
select extensions.is((select request_status from public.rubber_bill_approval_requests where id='7e000000-0000-4000-8000-000000000023'),'pending','failed rejection remains pending');
drop trigger fail_history on private.purchase_creation_rejections;
select pg_temp.actor(1);
select extensions.is(public.submit_rubber_queue(jsonb_build_object(
 'contractVersion',2,'commandId','7e000000-0000-4000-8000-000000000041',
 'idempotencyKey','7e000000-0000-4000-8000-000000000041','locationId','7e000000-0000-4000-8000-000000000011',
 'clientTempId','request:7e000000-0000-4000-8000-000000000023','queueAction','cancel','operation','update',
 'targetRequestId','7e000000-0000-4000-8000-000000000023'))->>'state','queued','rejection enters real queue');
select set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true);
select private.process_rubber_queue_batch(20,'7e000000-0000-4000-8000-000000000011');
select extensions.is((select decided_by::text from private.purchase_creation_rejections where request_id='7e000000-0000-4000-8000-000000000023'),
 '7e000000-0000-4000-8000-000000000001','background worker records submitting actor');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='7e000000-0000-4000-8000-000000000041'),'cancelled','queue result contract unchanged');
select pg_temp.actor(2);
update private.purchase_creation_rejections set decided_at=(private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok')-interval '1 microsecond';
select extensions.is((select eligible_count from private.history_retention_preview_rows((select retention_days from public.history_retention_settings)) where group_key='purchase_creation_rejections'),6::bigint,'preview counts expired rejections');
select extensions.ok(private.history_retention_has_work((select retention_days from public.history_retention_settings)),'worker detects expired rejection');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('cassava')->'rows'),0,'expired history immediately hidden');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber',p_request=>'7e000000-0000-4000-8000-000000000022')->'rows'),0,'expired detail hidden');
select private.cleanup_history_retention(1000);
select extensions.is((select count(*) from private.purchase_creation_rejections),0::bigint,'existing worker deletes expired rejection rows');
select extensions.ok(exists(select 1 from public.rubber_bills where client_temp_id='limit-21'),'cleanup keeps actual bill');
insert into private.purchase_creation_rejections
select ('7f000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'rubber','7e000000-0000-4000-8000-000000000011',
'Requester',now(),'7e000000-0000-4000-8000-000000000002','Manager',now(),'{}' from generate_series(1,35) n;
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber')->'rows'),31,'list is bounded with a lookahead row');
select extensions.is(jsonb_array_length(public.get_purchase_approval_history('rubber',p_before=>now(),p_before_id=>'7f000000-0000-4000-8000-000000000006')->'rows'),5,'cursor handles equal decision times');
create or replace function private.sms_access_allowed() returns boolean language sql stable as $$select false$$;
select extensions.throws_ok($$select public.get_purchase_approval_history('rubber')$$,'42501','FORBIDDEN','direct RPC requires confirmed SMS session');
select * from extensions.finish();
rollback;
