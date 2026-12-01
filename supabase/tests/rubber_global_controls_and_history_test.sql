begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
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
select extensions.is(public.get_rubber_approval_controls()->>'adminPriceCap','33.00','read latest global cap');
select extensions.throws_ok($$select public.save_rubber_approval_control('editWindowMinutes',60,1)$$,'P0001',null,'standalone cannot change global time');
select extensions.throws_ok($$select public.get_rubber_approver_history()$$,'42501',null,'standalone cannot read approval history');
select extensions.is((public.get_rubber_approval_price_access(array['7e000000-0000-4000-8000-000000000021'::uuid])->0->>'allowed')::boolean,true,'equal price allowed');
select extensions.is((public.get_rubber_approval_price_access(array['7e000000-0000-4000-8000-000000000022'::uuid])->0->>'allowed')::boolean,false,'fine precision above cap blocked');
select extensions.throws_ok($$select public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000022')$$,'P0001',null,'direct RPC cannot bypass cap');
select extensions.is(public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000021')->>'status','approved','equal cap executes actual bill creation');
select extensions.lives_ok($$select public.delete_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000022')$$,'cancel request above cap remains allowed');

-- Updates compare the proposal, never the existing lower bill average.
insert into public.rubber_bill_approval_requests(id,operation,bill_id,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,original_payload,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select '7e000000-0000-4000-8000-000000000026','update',b.id,b.location_id,b.client_temp_id,'limit-update',1,array['price'],'{}'::jsonb,
 pg_temp.proposal(21,34)||jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','limit-update'),
 '7e000000-0000-4000-8000-000000000001','Limit Approver','0897010031' from public.rubber_bills b where client_temp_id='limit-21';
select extensions.throws_ok($$select public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000026')$$,'P0001',null,'proposed update above cap blocked');
select extensions.is((select average_price from public.rubber_bills where client_temp_id='limit-21'),33::numeric,'blocked update does not mutate bill');
select extensions.lives_ok($$select public.delete_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000026')$$,'remove blocked update proposal');

create function pg_temp.command(n integer,target integer) returns jsonb language sql as $$ select jsonb_build_object(
 'contractVersion',2,'commandId','7e000000-0000-4000-8000-'||lpad(n::text,12,'0'),
 'idempotencyKey','7e000000-0000-4000-8000-'||lpad(n::text,12,'0'),'locationId','7e000000-0000-4000-8000-000000000011',
 'clientTempId','request:7e000000-0000-4000-8000-'||lpad(target::text,12,'0'),'queueAction','approve','operation','update',
 'targetRequestId','7e000000-0000-4000-8000-'||lpad(target::text,12,'0')) $$;
select extensions.throws_ok($$select public.submit_rubber_queue(pg_temp.command(31,24))$$,'P0001',null,'admission blocks above limit');
select extensions.is(public.submit_rubber_queue(pg_temp.command(32,25))->>'state','queued','within cap admitted');
update public.rubber_bill_approval_settings set admin_approval_allowance=0 where id;
select set_config('request.jwt.claim.sub','',true);select set_config('request.jwt.claims','{}',true);
select private.process_rubber_queue_batch(20,'7e000000-0000-4000-8000-000000000011');
select extensions.is((select state from private.rubber_queue_jobs where command_id='7e000000-0000-4000-8000-000000000032'),'done','cap decrease finishes command instead of generic retry');
select extensions.is((select error_code from private.rubber_queue_jobs where command_id='7e000000-0000-4000-8000-000000000032'),'APPROVAL_PRICE_LIMIT_EXCEEDED','worker returns explicit business rejection');
select extensions.is((select request_status from public.rubber_bill_approval_requests where id='7e000000-0000-4000-8000-000000000025'),'pending','rejected command preserves pending request');
select pg_temp.actor(2);
select extensions.is(public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000025')->>'status','approved','manager can pick up rejected command');
select extensions.is(public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000024')->>'status','approved','manager bypasses cap');
select extensions.throws_ok($$select public.save_rubber_approval_control('adminAllowance',5,1)$$,'P0001',null,'manager cannot change super control');

insert into public.rubber_bill_approval_requests(id,operation,bill_id,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,original_payload,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select '7e000000-0000-4000-8000-000000000027','delete',b.id,b.location_id,b.client_temp_id,'limit-delete',1,array['time'],'{}'::jsonb,
 jsonb_build_object('operation','delete','expectedRevisionNo',1,'idempotencyKey','limit-delete','locationId',b.location_id,'clientTempId',b.client_temp_id),
 '7e000000-0000-4000-8000-000000000001','Limit Approver','0897010031' from public.rubber_bills b where client_temp_id='limit-24';
select pg_temp.actor(1);
select extensions.throws_ok($$select public.approve_rubber_bill_approval_request('7e000000-0000-4000-8000-000000000027')$$,'P0001',null,'deletion approval uses actual bill price');

-- Global time and frozen server policy; legacy group time is metadata only.
select pg_temp.actor(2);
create temp table limit_group as select public.create_rubber_approval_group_v2(array['7e000000-0000-4000-8000-000000000011'::uuid],5,0) as value;
select extensions.is((public.get_effective_rubber_approval_settings('7e000000-0000-4000-8000-000000000011')->>'editWindowMinutes')::integer,30,'group time five has no effect on global rule');
select pg_temp.actor(4);
select extensions.is(public.save_rubber_approval_control('editWindowMinutes',60,1)->>'editWindowMinutes','60','super changes global time');
select extensions.throws_ok($$select public.save_rubber_approval_control('editWindowMinutes',10,1)$$,'P0001',null,'stale controls revision rejected');
select extensions.throws_ok($$select public.save_rubber_approval_control('editWindowMinutes',1.5,2)$$,'P0001',null,'fractional minutes rejected');
select extensions.throws_ok($$select public.save_rubber_approval_control('adminAllowance',0.001,2)$$,'P0001',null,'allowance precision rejected');
select extensions.is(public.save_rubber_approval_control('editWindowMinutes',0,2)->>'editWindowMinutes','0','zero minutes supported');
select extensions.is((public.get_effective_rubber_approval_settings('7e000000-0000-4000-8000-000000000012')->>'editWindowMinutes')::integer,0,'ungrouped shares global time');
select extensions.is((select policy->>'edit_window_minutes' from private.rubber_queue_jobs where command_id='7e000000-0000-4000-8000-000000000032'),'30','admitted job policy not rewritten');
select extensions.ok(not has_function_privilege('anon','public.get_rubber_approver_history(integer,uuid,uuid,date,text,text)','execute'),'anonymous cannot read history');

-- Retention scope, identity grouping and summaries do not need a second audit table.
update public.profiles set name='Limit Renamed' where id='7e000000-0000-4000-8000-000000000001';
select extensions.is(public.get_rubber_approver_history(1,null,null,null,'all','Limit')->>'totalPeople','2','history groups per account');
select extensions.is(public.get_rubber_approver_history(1,null,null,null,'all','Limit')->'people'->0->>'name','Limit Manager','largest total sorted first');
select extensions.is(public.get_rubber_approver_history(1,'7e000000-0000-4000-8000-000000000001',null,null,'all','')->'actor'->>'name','Limit Renamed','summary current account name');
select extensions.is(public.get_rubber_approver_history(1,'7e000000-0000-4000-8000-000000000001',null,null,'all','')->'rows'->0->>'actorName','Limit Approver','detail preserves historical name');
select extensions.is(public.get_rubber_approver_history(1,'7e000000-0000-4000-8000-000000000001',null,null,'all','')->>'totalRows','1','counts successful decisions not pending/cancelled');
select extensions.is(public.get_rubber_approver_history(1,null,'7e000000-0000-4000-8000-000000000012',null,'all','Limit')->>'totalPeople','0','branch filter before aggregation');
insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone,request_status,approved_by_user_id,approved_by_name,approved_at)
select '7e000000-0000-4000-8000-000000000028',operation,location_id,'limit-expired','limit-expired',0,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone,'approved',approved_by_user_id,approved_by_name,now()-interval '400 days' from public.rubber_bill_approval_requests where id='7e000000-0000-4000-8000-000000000021';
select extensions.is(public.get_rubber_approver_history(1,'7e000000-0000-4000-8000-000000000001',null,null,'all','')->>'totalRows','1','expired history hidden before physical cleanup');
select extensions.is((select record_status from public.rubber_bills where client_temp_id='limit-21'),'active','history expiry does not change actual bill');

-- A change queued only locally uses the time at central admission. After that,
-- later time changes must not reclassify the accepted command.
update public.rubber_bill_approval_settings set edit_window_minutes=60 where id;
update public.rubber_bills set created_at=clock_timestamp()-interval '45 minutes' where client_temp_id='limit-21';
select pg_temp.actor(1);
create temp table frozen_time_job as select public.submit_rubber_queue(pg_temp.proposal(21,20)||jsonb_build_object(
  'operation','update','expectedRevisionNo',1,'centralQueue',true,'contractVersion',2,
  'commandId','7e000000-0000-4000-8000-000000000033','idempotencyKey','7e000000-0000-4000-8000-000000000033',
  'expectedQueueVersion',0,'expectedCommandGeneration',coalesce((select generation from private.rubber_command_contexts
    where location_id='7e000000-0000-4000-8000-000000000011' and client_temp_id='limit-21'),0))) as value;
select extensions.is((select policy->>'edit_window_minutes' from private.rubber_queue_jobs where command_id='7e000000-0000-4000-8000-000000000033'),'60','central admission captures new global time for existing bill');
update public.rubber_bill_approval_settings set edit_window_minutes=0 where id;
select set_config('request.jwt.claim.sub','',true);select set_config('request.jwt.claims','{}',true);
select private.process_rubber_queue_batch(20,'7e000000-0000-4000-8000-000000000011');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='7e000000-0000-4000-8000-000000000033'),'synced','worker uses admitted sixty minutes after current rule becomes zero');
select extensions.is((select revision_no from public.rubber_bills where client_temp_id='limit-21'),2,'frozen-time command really updates bill exactly once');
select pg_temp.actor(4);

-- More than one summary page: aggregate and sort before LIMIT/OFFSET.
insert into auth.users(id,aud,role) select ('7e100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated' from generate_series(1,13) n;
insert into public.profiles(id,phone,name,role,is_active)
select ('7e100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture-page-'||n,'PageFixture '||n,'admin',true from generate_series(1,13) n;
insert into public.rubber_bill_approval_requests(operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone,request_status,approved_by_user_id,approved_by_name,approved_at)
select 'create','7e000000-0000-4000-8000-000000000011','page-'||n||'-'||v,'page-'||n||'-'||v,0,array['price'],pg_temp.proposal(100+n,33),
 '7e000000-0000-4000-8000-000000000001','Limit Approver','0897010031','approved',
 ('7e100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Page Historical',now()
from generate_series(1,13) n cross join lateral generate_series(1,n) v;
select extensions.is(public.get_rubber_approver_history(1,null,null,null,'all','PageFixture')->>'totalPeople','13','summary counts all people before paging');
select extensions.is(public.get_rubber_approver_history(1,null,null,null,'all','PageFixture')->'people'->0->>'total','13','highest aggregate first on page one');
select extensions.is(jsonb_array_length(public.get_rubber_approver_history(1,null,null,null,'all','PageFixture')->'people'),10,'summary page bounded to ten');
select extensions.is(public.get_rubber_approver_history(2,null,null,null,'all','PageFixture')->'people'->0->>'total','3','second page continues descending across global aggregate');
update public.profiles set name='PageFixture Same' where id in ('7e100000-0000-4000-8000-000000000001','7e100000-0000-4000-8000-000000000002');
select extensions.is(public.get_rubber_approver_history(1,null,null,null,'all','PageFixture Same')->>'totalPeople','2','same names never merge distinct accounts');
select extensions.is((public.get_rubber_approver_history(1,null,null,null,'all','PageFixture')->'totals'->>'all')::integer,91,'summary total includes all pages');
select * from extensions.finish();
rollback;
