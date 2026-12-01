begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
-- This suite verifies delegation; price-boundary behavior has its own dedicated suite.
update public.rubber_bill_approval_settings set admin_approval_allowance=200 where id;

insert into auth.users(id,aud,role)
select ('7d000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated'
from generate_series(1,3) n;
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
('7d000000-0000-4000-8000-000000000001','0897000031','Scoped Admin','admin',true,false),
('7d000000-0000-4000-8000-000000000002','0897000032','Manager','admin',true,true),
('7d000000-0000-4000-8000-000000000003','0897000033','User','user',true,false);
insert into public.locations(id,name,code,is_active) values
('7d000000-0000-4000-8000-000000000011','Assigned approval','SRA1',true),
('7d000000-0000-4000-8000-000000000012','Other approval','SRA2',true);
insert into public.user_locations(user_id,location_id,is_primary) values
('7d000000-0000-4000-8000-000000000001','7d000000-0000-4000-8000-000000000011',true);
create function pg_temp.actor(n integer) returns void language plpgsql as $$
declare actor_id text;
begin
  actor_id := case when n=4 then (select id::text from public.profiles where role='super_admin' and is_active)
    else '7d000000-0000-4000-8000-'||lpad(n::text,12,'0') end;
  perform set_config('request.jwt.claim.sub',actor_id,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_id,'role','authenticated')::text,true);
end $$;

select pg_temp.actor(2);
select extensions.is(public.set_rubber_approval_access('7d000000-0000-4000-8000-000000000001',true),true,'manager grants standalone approval');
select extensions.throws_ok($$select public.set_rubber_approval_access('7d000000-0000-4000-8000-000000000003',true)$$,'P0001',null,'cannot grant to User');
select extensions.throws_ok($$select public.set_rubber_approval_access('7d000000-0000-4000-8000-000000000002',false)$$,'P0001',null,'manager capability is automatic');
select pg_temp.actor(1);
select extensions.ok(private.can_approve_rubber_bills('7d000000-0000-4000-8000-000000000011'),'standalone approver has assigned branch');
select extensions.ok(not private.can_approve_rubber_bills('7d000000-0000-4000-8000-000000000012'),'standalone approver cannot cross branches');
select extensions.ok(not private.can_access_super_admin_features(),'standalone grant does not elevate system access');
select extensions.throws_ok($$select public.set_rubber_approval_access('7d000000-0000-4000-8000-000000000001',false)$$,'P0001',null,'approver cannot administer grants');
select extensions.throws_ok($$select public.save_rubber_central_price(50,1)$$,'P0001',null,'approver cannot edit central price');
select extensions.throws_ok($$select public.update_super_admin_self_name('forbidden')$$,'P0001',null,'Admin cannot call super-admin rename RPC');
select extensions.ok(not has_function_privilege('anon','public.update_super_admin_self_name(text)','execute'),'anonymous cannot rename');
select extensions.ok(not has_function_privilege('authenticated','private.rubber_actor_can_approve(uuid)','execute'),'browser cannot access worker helper');
select extensions.ok(has_column_privilege('authenticated','public.profiles','can_approve_rubber_bills','select'),'authenticated auth lookup can read new capability');
select extensions.ok(not has_column_privilege('authenticated','public.profiles','can_approve_rubber_bills','update'),'browser cannot grant itself the capability directly');

-- Valid create proposals exercise real approval writes and queue execution.
create function pg_temp.proposal(loc uuid,key text) returns jsonb language sql as $$
select jsonb_build_object('operation','create','expectedRevisionNo',0,'locationId',loc,
 'clientTempId',key,'localBillNo',key,'idempotencyKey',key,
 'billDate',(clock_timestamp() at time zone 'Asia/Bangkok')::date,'billType','weighing',
 'customerName','Scoped approval fixture','inputMethod','manual','deductWeight',0,'acidPackCount',0,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','Weigh',
 'netWeight',100,'inWeight',100,'outWeight',0,'unitPrice',100,'sequenceNo',1)))
$$;
insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,
 base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select ('7d000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'create',loc,
 'scoped-approval-'||n,'scoped-approval-'||n,0,array['price'],pg_temp.proposal(loc,'scoped-approval-'||n),
 '7d000000-0000-4000-8000-000000000001','Scoped Admin','0897000031'
from (values
 (21,'7d000000-0000-4000-8000-000000000011'::uuid),
 (22,'7d000000-0000-4000-8000-000000000012'::uuid),
 (23,'7d000000-0000-4000-8000-000000000011'::uuid),
 (24,'7d000000-0000-4000-8000-000000000011'::uuid)
) fixtures(n,loc);

set local role authenticated;
select extensions.is((select count(*) from public.rubber_bill_approval_requests where id::text like '7d000000-%'),3::bigint,'RLS exposes only assigned proposals');
select extensions.is(public.get_rubber_bill_work_counts('7d000000-0000-4000-8000-000000000011')->>'pendingApproval','3','work count includes assigned approvals');
select extensions.is(jsonb_array_length(public.get_rubber_bill_operational_feed_v2('7d000000-0000-4000-8000-000000000011','pending_approval')->'rows'),3,'approval feed works for standalone approver');
select extensions.throws_ok($$select public.get_rubber_bill_operational_feed_v2('7d000000-0000-4000-8000-000000000012','pending_approval')$$,'P0001',null,'direct feed cannot cross branches');
select extensions.throws_ok($$select public.approve_rubber_bill_approval_request('7d000000-0000-4000-8000-000000000022')$$,'P0001',null,'direct approval cannot cross branches');
select extensions.throws_ok($$select public.delete_rubber_bill_approval_request('7d000000-0000-4000-8000-000000000022')$$,'P0001',null,'cancellation cannot cross branches');
select extensions.is(public.approve_rubber_bill_approval_request('7d000000-0000-4000-8000-000000000021')->>'status','approved','assigned proposal can be approved including own request');
select extensions.lives_ok($$select public.delete_rubber_bill_approval_request('7d000000-0000-4000-8000-000000000024')$$,'assigned proposal can be cancelled');
reset role;

select extensions.ok(exists(select 1 from public.get_actionable_badge_counts() where location_id='7d000000-0000-4000-8000-000000000011' and module_id='rubber' and item_count>0),'badges include assigned pending approvals');
create temp table scoped_queue_result as select public.submit_rubber_queue(jsonb_build_object(
 'contractVersion',2,'commandId','7d000000-0000-4000-8000-000000000031',
 'idempotencyKey','7d000000-0000-4000-8000-000000000031','locationId','7d000000-0000-4000-8000-000000000011',
 'clientTempId','request:7d000000-0000-4000-8000-000000000023','queueAction','approve','operation','update',
 'targetRequestId','7d000000-0000-4000-8000-000000000023')) as value;
select extensions.is((select value->>'state' from scoped_queue_result),'queued','standalone approval admitted to durable queue');
update public.profiles set can_approve_rubber_bills=false where id='7d000000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
select private.process_rubber_queue(20);
select extensions.is((select state from private.rubber_queue_jobs where command_id='7d000000-0000-4000-8000-000000000031'),'paused','grant revoked after admission pauses worker');
select extensions.is((select request_status from public.rubber_bill_approval_requests where id='7d000000-0000-4000-8000-000000000023'),'pending','revocation has no business effect');
update public.profiles set can_approve_rubber_bills=true where id='7d000000-0000-4000-8000-000000000001';
update private.rubber_queue_jobs set next_attempt_at=clock_timestamp() where command_id='7d000000-0000-4000-8000-000000000031';
select private.process_rubber_queue(20);
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='7d000000-0000-4000-8000-000000000031'),'approved','worker rechecks grant and approves without browser');
select extensions.is((select approved_by_user_id::text from public.rubber_bill_approval_requests where id='7d000000-0000-4000-8000-000000000023'),'7d000000-0000-4000-8000-000000000001','worker preserves actual approver');

select pg_temp.actor(1);
insert into public.rubber_bill_approval_requests(id,operation,bill_id,location_id,client_temp_id,idempotency_key,
 base_revision_no,matched_reasons,original_payload,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select '7d000000-0000-4000-8000-000000000025','update',b.id,b.location_id,b.client_temp_id,'scoped-update-21',
 1,array['price'],'{}'::jsonb,jsonb_set(pg_temp.proposal(b.location_id,b.client_temp_id),'{items,0,unitPrice}','200')
   || jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','scoped-update-21'),
 '7d000000-0000-4000-8000-000000000001','Scoped Admin','0897000031'
from public.rubber_bills b where client_temp_id='scoped-approval-21';
set local role authenticated;
select extensions.is(public.approve_rubber_bill_approval_request('7d000000-0000-4000-8000-000000000025')->>'status','approved','standalone approver can approve an above-cap update');
reset role;
select extensions.is((select revision_no from public.rubber_bills where client_temp_id='scoped-approval-21'),2,'approved update advances the bill revision');
select extensions.is((select average_price from public.rubber_bills where client_temp_id='scoped-approval-21'),200::numeric,'approved update applies the proposed price');
insert into public.rubber_bill_approval_requests(id,operation,bill_id,location_id,client_temp_id,idempotency_key,
 base_revision_no,matched_reasons,original_payload,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select '7d000000-0000-4000-8000-000000000026','delete',b.id,b.location_id,b.client_temp_id,'scoped-delete-21',
 2,array['time'],'{}'::jsonb,jsonb_build_object('operation','delete','expectedRevisionNo',2,
 'idempotencyKey','scoped-delete-21','locationId',b.location_id,'clientTempId',b.client_temp_id),
 '7d000000-0000-4000-8000-000000000001','Scoped Admin','0897000031'
from public.rubber_bills b where client_temp_id='scoped-approval-21';
set local role authenticated;
select extensions.is(public.approve_rubber_bill_approval_request('7d000000-0000-4000-8000-000000000026')->>'status','approved','standalone approver can approve a delete request');
reset role;
select extensions.is((select record_status from public.rubber_bills where client_temp_id='scoped-approval-21'),'deleted','approved deletion follows the normal soft-delete path');

update public.profiles set is_active=false where id='7d000000-0000-4000-8000-000000000001';
select extensions.ok(not private.can_approve_rubber_bills('7d000000-0000-4000-8000-000000000011'),'suspended approver loses approval');
update public.profiles set is_active=true,can_approve_rubber_bills=false where id='7d000000-0000-4000-8000-000000000001';
select extensions.throws_ok($$update public.profiles set role='user',can_approve_rubber_bills=true where id='7d000000-0000-4000-8000-000000000001'$$,'23514',null,'User cannot retain standalone approval');
select pg_temp.actor(2);
select extensions.ok(private.can_approve_rubber_bills('7d000000-0000-4000-8000-000000000012'),'System Manager retains all-branch approval');
select extensions.throws_ok($$select public.update_super_admin_self_name('forbidden')$$,'P0001',null,'System Manager cannot rename Super Admin');
select pg_temp.actor(4);
select extensions.is(public.update_super_admin_self_name('  New   Display Name  ')->>'name','New Display Name','Super Admin renames only own account with normalized name');
select extensions.ok(exists(select 1 from public.admin_account_audit_logs where actor_user_id=auth.uid() and target_user_id=actor_user_id and new_data->>'name'='New Display Name'),'name change creates audit in same transaction');
select extensions.is((select role from public.profiles where id=auth.uid()),'super_admin','name change preserves role');
select extensions.throws_ok($$select public.update_super_admin_self_name('   ')$$,'P0001',null,'blank name rejected');
select extensions.throws_ok($$select public.update_super_admin_self_name(repeat('x',101))$$,'P0001',null,'overlong name rejected');
create temp table self_name_audit_before as select count(*) as count from public.admin_account_audit_logs where actor_user_id=auth.uid();
select extensions.throws_ok($$select public.update_super_admin_self_name(E'\t\n\r')$$,'P0001',null,'direct RPC rejects whitespace-only tab and newline name');
select extensions.throws_ok($$select public.update_super_admin_self_name(chr(160)||chr(133))$$,'P0001',null,'direct RPC rejects whitespace-only Unicode name');
select extensions.is((select name from public.profiles where id=auth.uid()),'New Display Name','invalid direct names preserve profile');
select extensions.is((select count(*) from public.admin_account_audit_logs where actor_user_id=auth.uid()),(select count from self_name_audit_before),'invalid direct names do not add success audit entries');
select extensions.is(public.update_super_admin_self_name(E'\t New\nDisplay Name\r')->>'name','New Display Name','direct RPC trims whitespace after normalization');
select extensions.is(public.update_super_admin_self_name(chr(65279)||'New Display Name'||chr(65279))->>'name','New Display Name','direct RPC matches route for BOM whitespace');
select * from extensions.finish();
rollback;
