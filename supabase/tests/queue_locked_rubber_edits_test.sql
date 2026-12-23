begin;
set local timezone='Asia/Bangkok';
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code) values
('a1320000-0000-4000-8000-000000000001','Purchase correction fixture','PCF');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
('a1320000-0000-4000-8000-000000000002','0891320002','Correction manager','admin',true,true);
insert into public.rubber_bill_approval_settings(product_type,max_price_allowance,central_price,configured_price)
select product,0,100,100 from unnest(array['rubber']) product
on conflict (id,product_type) do update set max_price_allowance=excluded.max_price_allowance,
 central_price=excluded.central_price,configured_price=excluded.configured_price;
select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);

create temp table commands(product text,payload jsonb,result jsonb);
insert into commands(product,payload)
select product,jsonb_build_object('operation','create','formulaVersion',2,'expectedRevisionNo',0,
 'clientTempId','locked-'||product,'idempotencyKey','create:locked-'||product,'productType',product,
 'locationId','a1320000-0000-4000-8000-000000000001','recordStatus','active','localBillNo','LOCKED-'||product,
 'billDate',(now() at time zone 'Asia/Bangkok')::date,'customerName','Fixture customer',
 'billType','บิลเครื่องชั่งเล็ก','deductWeight',0,'weight',100,'netWeight',100,
 'rubberValue',4000,'netRubberValue',4000,'averagePrice',40,'deductionTotal',0,
 'payableBeforeRounding',4000,'netTotal',4000,'acidPackCount',0,'configuredPriceSnapshot',100,
 'priceAdjustmentTarget',0,'clientRecordedAt',now(),'clientCreatedAt',now(),
 'createdByUserId','a1320000-0000-4000-8000-000000000002','createdByName','Correction manager','createdByPhone','0891320002',
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',100,
   'outWeight',0,'netWeight',100,'unitPrice',40,'totalAmount',4000,'sequenceNo',1)))
from unnest(array['rubber']) product;
select set_config('lanflow.purchase_product','rubber',true);
select set_config('request.headers','{"x-lanflow-product":"rubber"}',true);
create temp table waiting as select payload || jsonb_build_object('localBillNo','NEXT','clientTempId','next-rubber',
 'centralQueue',true,'contractVersion',2,'expectedCommandGeneration',0,'expectedQueueVersion',0,
 'commandId','a1320000-0000-4000-8000-000000000008','idempotencyKey','a1320000-0000-4000-8000-000000000008') payload from commands;
update commands set result=public.sync_rubber_bill(payload);
select extensions.is(result->>'status','synced',product||' created') from commands;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:locked-'||product||':1','weight',95,'netWeight',95,
 'rubberValue',3800,'netRubberValue',3800,'netTotal',3800,'payableBeforeRounding',3800,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',95,
   'outWeight',0,'netWeight',95,'unitPrice',40,'totalAmount',3800,'sequenceNo',1)));
insert into public.profiles(id,phone,name,role,is_active,can_approve_rubber_bills) values
('a1320000-0000-4000-8000-000000000006','0891320006','Delegated fixture','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
('a1320000-0000-4000-8000-000000000006','a1320000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000006',true);

insert into auth.users(id) values ('a1320000-0000-4000-8000-000000000002'), ('a1320000-0000-4000-8000-000000000006');
select extensions.ok(not private.rubber_actor_manager() and private.rubber_actor_can_approve('a1320000-0000-4000-8000-000000000001'),'delegated approver without manager privileges');
update commands set payload=payload||jsonb_build_object('centralQueue',true,'contractVersion',2,
 'actorUserId',auth.uid(),'commandId','a1320000-0000-4000-8000-000000000007','idempotencyKey','a1320000-0000-4000-8000-000000000007',
 'expectedCommandGeneration',public.get_rubber_bill_command_context((payload->>'locationId')::uuid,payload->>'clientTempId')->'generation',
 'expectedQueueVersion',public.get_rubber_bill_command_context((payload->>'locationId')::uuid,payload->>'clientTempId')->'queueVersion');
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,
 created_by_user_id,created_by_name,created_by_phone)
values('a1320000-0000-4000-8000-000000000003','RPT-PCF',current_date,1,
 'a1320000-0000-4000-8000-000000000001',clock_timestamp(),
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002');
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000003','a1320000-0000-4000-8000-000000000001',
 'rubber_bill',(result->>'id')::uuid,clock_timestamp() from commands;


-- A manager-only direct edit stays protected. Only a queued proposal may proceed.
select extensions.is((select public.sync_rubber_bill(payload-'centralQueue')->>'status' from commands),'failed','no direct write');
savepoint before_submit;
update commands set payload=payload||'{"operation":"delete"}'::jsonb;
select public.submit_rubber_queue(payload)->>'state' from commands;
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is((select error_code from private.rubber_queue_jobs where command_id='a1320000-0000-4000-8000-000000000007'),'BILL_CHANGED_OR_LOCKED','delete cannot use the locked update path');
rollback to before_submit;
update commands set payload=payload||'{"expectedRevisionNo":2}'::jsonb;
select public.submit_rubber_queue(payload)->>'state' from commands;
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is((select error_code from private.rubber_queue_jobs where command_id='a1320000-0000-4000-8000-000000000007'),'BILL_CHANGED_OR_LOCKED','stale revision never becomes an approval');
rollback to before_submit;
select extensions.is(public.submit_rubber_queue(payload)->>'state','queued','report alone admits a proposal') from commands;
savepoint before_export;
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='a1320000-0000-4000-8000-000000000007'),'pending_approval','report alone requires approval');
rollback to before_export;
insert into public.rubber_exports(export_no,export_date,sequence_no,location_id,status,original_weight_total,
 paid_total,rubber_value_total,average_price,current_weight,weight_loss_percent,work_rate,work_total,
 expense_destination,created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,
 verified_at,age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,product_type)
select 'REX-PCF-'||product,current_date,row_number() over(),
 'a1320000-0000-4000-8000-000000000001','verified',100,4000,4000,40,90,12.2,1,100,'external',
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002',
 'a1320000-0000-4000-8000-000000000002','Correction manager',now(),now(),0,0,0,product from commands;
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,
 customer_name,eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select e.id,e.location_id,r.id,r.entity_id,current_date,c.product,'Fixture customer',now(),100,4000,4000,now(),false
from commands c join public.rubber_bills b on b.client_temp_id='locked-'||c.product
join public.report_items r on r.entity_id=b.id and r.entity_type='rubber_bill'
join public.rubber_exports e on e.export_no='REX-PCF-'||c.product;


select extensions.is(public.submit_rubber_queue(payload)->>'state','queued','same command after export replays') from commands;
select extensions.is(public.submit_rubber_queue(payload)->>'state','queued','following create admitted') from waiting;
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='a1320000-0000-4000-8000-000000000007'),'pending_approval','worker transfers locked update to existing approval queue');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='a1320000-0000-4000-8000-000000000008'),'synced','following bill completes before decision');
select extensions.is(public.submit_rubber_queue(payload)#>>'{result,status}','pending_approval','lost response recovers same proposal') from commands;
create temp table pending as select * from public.rubber_bill_approval_requests where client_temp_id='locked-rubber' and request_status='pending';
select extensions.is((select count(*) from pending),1::bigint,'single proposal');
select extensions.ok((select locked_correction and 'locked_correction'=any(matched_reasons)
 and requested_by_user_id=auth.uid() and base_revision_no=1 and (original_payload->>'netWeight')::numeric=100 from pending),'locked request and original author');
select extensions.is((select revision_no from public.rubber_bills where client_temp_id='locked-rubber'),1,'original revision unchanged');
create function pg_temp.decide(action text) returns jsonb language sql as $$
 select public.submit_rubber_queue(jsonb_build_object('operation','update','queueAction',action,
   'targetRequestId',p.id,'clientTempId','request:'||p.id,'locationId',p.location_id,
   'centralQueue',true,'contractVersion',2,'commandId',cmd,'idempotencyKey',cmd,
   'productType',p.product_type)) from pending p cross join (select gen_random_uuid() cmd) k
$$;
select extensions.throws_like('select pg_temp.decide(''approve'')','PURCHASE_CORRECTION_FORBIDDEN%','delegated approver cannot approve');
select extensions.throws_like('select pg_temp.decide(''cancel'')','PURCHASE_CORRECTION_FORBIDDEN%','delegated approver cannot reject');
select extensions.throws_like('select public.delete_rubber_bill_approval_request(id) from pending','ไม่มีสิทธิ์%','direct rejection denied');
savepoint replace_proposal;
select public.submit_rubber_queue(payload||jsonb_build_object(
 'commandId','a1320000-0000-4000-8000-000000000009','idempotencyKey','a1320000-0000-4000-8000-000000000009',
 'expectedCommandGeneration',public.get_rubber_bill_command_context((payload->>'locationId')::uuid,payload->>'clientTempId')->'generation',
 'expectedQueueVersion',public.get_rubber_bill_command_context((payload->>'locationId')::uuid,payload->>'clientTempId')->'queueVersion'))->>'state' from commands;
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.ok(exists(select 1 from public.rubber_bill_approval_requests r join pending p using(id) where r.request_status='pending'),'cannot implicitly reject by replacing request');
rollback to replace_proposal;
select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
select extensions.ok(exists(
  select 1 from jsonb_array_elements(public.get_rubber_bill_operational_feed_v2(
    'a1320000-0000-4000-8000-000000000001','pending_approval')->'rows') item
  join pending p on item->>'approval_request_id'=p.id::text
  where item->'approval_reasons' ? 'locked_correction' and item->>'approval_operation'='update'
    and (item#>>'{approval_proposed_summary,netWeight}')::numeric=95
),'manager sees locked proposal in existing approval feed');
select extensions.is((select (public.get_purchase_correction_review(id)#>>'{before,netWeight}')::numeric from pending),
  100::numeric,'review shows original weight');
savepoint manager_decision;
select extensions.is(pg_temp.decide('cancel')->>'state','queued','manager can reject');
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.ok(not exists(select 1 from public.rubber_bill_approval_requests r join pending p using(id)),'rejection removes proposal');
select extensions.ok((select net_weight=100 and revision_no=1 and private.purchase_bill_locked(id) from public.rubber_bills where client_temp_id='locked-rubber'),'rejection preserves locked original');
rollback to manager_decision;
select extensions.is(pg_temp.decide('approve')->>'state','queued','manager can approve');
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.ok((select net_weight=95 and revision_no=2 and private.purchase_bill_locked(id) from public.rubber_bills where client_temp_id='locked-rubber'),'approved update applied once without unlocking');
select extensions.is((select net_weight from public.rubber_export_items where source_bill_id=(select bill_id from pending)),95::numeric,'export restated');
rollback to manager_decision;
update public.profiles set role='super_admin',can_access_super_admin_features=false where id=auth.uid() and not exists(select 1 from public.profiles where role='super_admin');
select set_config('request.jwt.claim.sub',id::text,true) from public.profiles where role='super_admin';
insert into auth.users(id) values(auth.uid()) on conflict(id) do nothing;
select extensions.is(pg_temp.decide('approve')->>'state','queued','super admin can approve');
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is((select revision_no from public.rubber_bills where client_temp_id='locked-rubber'),2,'super admin approval applied');
select * from extensions.finish();
rollback;
