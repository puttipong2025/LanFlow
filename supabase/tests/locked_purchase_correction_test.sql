begin;
set local timezone='Asia/Bangkok';
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code) values
('a1320000-0000-4000-8000-000000000001','Purchase correction fixture','PCF'),
('a1320000-0000-4000-8000-000000000004','Purchase receipt fixture','PCR');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
('a1320000-0000-4000-8000-000000000002','0891320002','Correction manager','admin',true,true);
insert into public.rubber_bill_approval_settings(product_type,max_price_allowance,central_price,configured_price)
select product,0,100,100 from unnest(array['rubber','cassava','dried_cassava']) product
on conflict (id,product_type) do update set max_price_allowance=excluded.max_price_allowance,
 central_price=excluded.central_price,configured_price=excluded.configured_price;
select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
create function pg_temp.purchase_approve_enqueue(p jsonb,request_id uuid) returns jsonb language plpgsql as $$
declare command uuid:=gen_random_uuid();
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 return public.submit_rubber_queue(jsonb_build_object('operation','update','queueAction','approve',
   'targetRequestId',request_id,'clientTempId','request:'||request_id,'locationId',p->>'locationId',
   'centralQueue',true,'contractVersion',2,'commandId',command,'idempotencyKey',command,
   'productType',p->>'productType'));
end $$;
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
from unnest(array['rubber','cassava','dried_cassava']) product;
create function pg_temp.purchase_call(p jsonb,request uuid default null) returns jsonb language plpgsql as $$
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 if request is null then return public.sync_rubber_bill(p); end if;
 return public.approve_rubber_bill_approval_request(request);
end $$;
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','synced',product||' created') from commands;
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,
 created_by_user_id,created_by_name,created_by_phone)
values('a1320000-0000-4000-8000-000000000003','RPT-PCF',current_date,1,
 'a1320000-0000-4000-8000-000000000001',clock_timestamp(),
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002');
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000003','a1320000-0000-4000-8000-000000000001',
 'rubber_bill',(result->>'id')::uuid,clock_timestamp() from commands;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:locked-'||product||':1','weight',95,'netWeight',95,
 'rubberValue',3800,'netRubberValue',3800,'netTotal',3800,'payableBeforeRounding',3800,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',95,
   'outWeight',0,'netWeight',95,'unitPrice',40,'totalAmount',3800,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','pending_approval',product||' locked edit always needs approval') from commands;
with reviews as materialized (
 select product,public.get_purchase_correction_review((result->>'requestId')::uuid) value from commands
)
select extensions.ok(jsonb_typeof(value#>'{before,netWeight}')='number'
 and jsonb_typeof(value#>'{before,netTotal}')='number'
 and jsonb_typeof(value#>'{after,netWeight}')='number'
 and jsonb_typeof(value#>'{after,netTotal}')='number'
 and jsonb_typeof(value->'inTransfer')='boolean' and jsonb_typeof(value->'exports')='array'
 and (value->'reportNumber'='null'::jsonb or jsonb_typeof(value->'reportNumber')='string'),
 product||' review RPC supplies the typed financial summary consumed by the UI') from reviews;
select extensions.is(pg_temp.purchase_call(payload||jsonb_build_object('productType',
 case when product='rubber' then 'cassava' else 'rubber' end))->>'errorMessage',
 'PURCHASE_PRODUCT_IMMUTABLE',product||' mismatched correction product denied') from commands;
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(result->>'status','approved',product||' locked correction approved') from commands;
select extensions.is((public.get_purchase_correction_review((result->>'requestId')::uuid)#>>'{before,netWeight}')::numeric,
 100::numeric,product||' review keeps original weight after the bill has changed') from commands;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,
 -11400::numeric,'cash paid once after three refunds');
select extensions.is((select sum(cost) from public.income_expense where client_temp_id like 'purchase-correction:%'),600::numeric,
 'one full refund per corrected bill');
select extensions.is((select sum(amount) from private.report_income_expense_period_rows('a1320000-0000-4000-8000-000000000003')),
 12000::numeric,'original cash report retains paid basis');
update commands set payload=payload||jsonb_build_object('expectedRevisionNo',2,
 'idempotencyKey','update:locked-'||product||':2','weight',102.5,'netWeight',102.5,
 'rubberValue',4100,'netRubberValue',4100,'netTotal',4100,'payableBeforeRounding',4100,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',102.5,
   'outWeight',0,'netWeight',102.5,'unitPrice',40,'totalAmount',4100,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','pending_approval',product||' second correction needs approval') from commands;
select extensions.is((select count(*) from private.rubber_bill_report_blockers('a1320000-0000-4000-8000-000000000001',clock_timestamp())),
 0::bigint,'reported bills awaiting correction allow new report');
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,
 -12300::numeric,'second correction pays 300 per product rather than 100');
select extensions.is((select count(*) from private.purchase_correction_results),6::bigint,'six durable correction results');
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'operatingExpenseAccumulated')::numeric,
 0::numeric,'purchase settlements do not become operating expenses');
select extensions.is(pg_temp.purchase_call(c.payload,r.request_id)->>'status','approved',c.product||' same approval replays')
from commands c join private.purchase_correction_results r on r.result=c.result;
select extensions.is((select count(*) from private.purchase_correction_settlements),6::bigint,'replay creates no settlements');
insert into public.rubber_exports(export_no,export_date,sequence_no,location_id,status,original_weight_total,
 paid_total,rubber_value_total,average_price,current_weight,weight_loss_percent,work_rate,work_total,
 expense_destination,created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,
 verified_at,age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,product_type)
select 'REX-PCF-'||product,current_date,row_number() over(),
 'a1320000-0000-4000-8000-000000000001','verified',102.5,4100,4100,40,90,12.2,1,102.5,'external',
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002',
 'a1320000-0000-4000-8000-000000000002','Correction manager',now(),now(),0,0,0,product from commands;
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,
 customer_name,eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select e.id,e.location_id,r.id,r.entity_id,current_date,c.product,'Fixture customer',now(),102.5,4100,4100,now(),false
from commands c join public.rubber_bills b on b.client_temp_id='locked-'||c.product
join public.report_items r on r.entity_id=b.id and r.entity_type='rubber_bill'
join public.rubber_exports e on e.export_no='REX-PCF-'||c.product;
select set_config('lanflow.purchase_product','rubber',true);
select set_config('request.headers','{"x-lanflow-product":"rubber"}',true);
select public.receive_rubber_export('a1320000-0000-4000-8000-000000000004',id)
from public.rubber_exports where export_no='REX-PCF-rubber';
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,
 created_by_user_id,created_by_name,created_by_phone)
values('a1320000-0000-4000-8000-000000000008','RPT-PCR',current_date,1,
 'a1320000-0000-4000-8000-000000000004',clock_timestamp(),
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002');
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000008',location_id,'rubber_bill',id,now()
from public.rubber_bills where source_export_no='REX-PCF-rubber';
insert into public.rubber_exports(export_no,export_date,sequence_no,location_id,status,original_weight_total,
 paid_total,rubber_value_total,average_price,current_weight,weight_loss_percent,work_rate,work_total,
 expense_destination,created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,
 verified_at,age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,product_type)
values('REX-PCR-NEXT',current_date,1,'a1320000-0000-4000-8000-000000000004','verified',90,
 4202.5,4202.5,46.69,80,11.11,1,90,'external',
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002',
 'a1320000-0000-4000-8000-000000000002','Correction manager',now(),now(),0,0,0,'rubber');
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,
 customer_name,eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated,carried_age_hours)
select e.id,e.location_id,r.id,b.id,b.bill_date,b.bill_no,b.customer_name,now(),b.net_weight,b.rubber_value,b.rubber_value,b.received_at,false,b.received_age_hours
from public.rubber_bills b join public.report_items r on r.entity_id=b.id and r.entity_type='rubber_bill'
join public.rubber_exports e on e.export_no='REX-PCR-NEXT' where b.source_export_no='REX-PCF-rubber';
select public.receive_rubber_export('a1320000-0000-4000-8000-000000000001',id)
from public.rubber_exports where export_no='REX-PCR-NEXT';
select set_config('lanflow.purchase_product','cassava',true);
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
select public.receive_same_branch_yard_remainder('a1320000-0000-4000-8000-000000000001',id,45)
from public.rubber_exports where export_no='REX-PCF-cassava';
select set_config('lanflow.purchase_product','dried_cassava',true);
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select public.set_rubber_export_sold_out(id,true) from public.rubber_exports where export_no='REX-PCF-dried_cassava';
select set_config('fixture.sold_at',(select sold_out_at::text from public.rubber_exports where export_no='REX-PCF-dried_cassava'),true);
update commands set payload=payload||jsonb_build_object('expectedRevisionNo',3,
 'idempotencyKey','update:locked-'||product||':3','weight',95,'netWeight',95,
 'rubberValue',3800,'netRubberValue',3800,'netTotal',3800,'payableBeforeRounding',3800,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',95,
   'outWeight',0,'netWeight',95,'unitPrice',40,'totalAmount',3800,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(e.original_weight_total,95::numeric,e.product_type||' export weight restated')
from public.rubber_exports e where export_no like 'REX-PCF-%';
select extensions.is((select rubber_value from public.rubber_bills where source_export_no='REX-PCF-rubber'),
 3902.5::numeric,'receipt receives restated cost with original work');
select extensions.is((select rubber_value from public.rubber_bills where source_export_no='REX-PCR-NEXT'),
 3992.5::numeric,'second downstream receipt uses restated cost and agreed work');
select extensions.ok(result->'affectedLocationIds' @> '["a1320000-0000-4000-8000-000000000001"]'::jsonb,
 product||' correction result identifies the source branch to refresh') from commands;
select extensions.is(result->'affectedLocationIds',
 '["a1320000-0000-4000-8000-000000000001","a1320000-0000-4000-8000-000000000004"]'::jsonb,
 'onward correction result identifies each affected branch exactly once') from commands where product='rubber';
select extensions.is((select rubber_value from public.rubber_bills where source_export_no='REX-PCF-cassava'),
 1951.25::numeric,'same-branch yard receipt receives proportionate restated cost');
select extensions.is(e.rubber_value_total,3800::numeric,e.product_type||' export cost restated')
from public.rubber_exports e where export_no like 'REX-PCF-%';
select extensions.is(e.work_total,102.5::numeric,e.product_type||' agreed work retained')
from public.rubber_exports e where export_no like 'REX-PCF-%';
select extensions.is((select sold_out_at::text from public.rubber_exports where export_no='REX-PCF-dried_cassava'),
 current_setting('fixture.sold_at'),'sold export keeps original sale timestamp');
create function pg_temp.purchase_scenario(p jsonb,w numeric,price numeric,scenario text) returns jsonb language plpgsql as $$
declare changed jsonb; submitted jsonb; revision integer;
begin
 select revision_no into revision from public.rubber_bills where client_temp_id=p->>'clientTempId';
 changed:=p||jsonb_build_object('expectedRevisionNo',revision,'idempotencyKey',p->>'clientTempId'||':'||scenario,
   'weight',w,'netWeight',w,'rubberValue',w*price,'netRubberValue',w*price,'netTotal',w*price,'payableBeforeRounding',w*price,
   'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',w,'outWeight',0,
     'netWeight',w,'unitPrice',price,'totalAmount',w*price,'sequenceNo',1)));
 submitted:=pg_temp.purchase_call(changed);
 return pg_temp.purchase_call(changed,(submitted->>'requestId')::uuid);
end $$;
update commands set result=pg_temp.purchase_scenario(payload,95,41,'price-only');
select extensions.is(e.rubber_value_total,3895::numeric,e.product_type||' price-only edit updates export value')
from public.rubber_exports e where export_no like 'REX-PCF-%';
select extensions.is(e.current_weight,90::numeric,e.product_type||' price-only edit retains actual weight')
from public.rubber_exports e where export_no like 'REX-PCF-%';
update commands set result=pg_temp.purchase_scenario(payload,105,40,'weight-growth');
select extensions.is(e.original_weight_total-e.current_weight,15::numeric,e.product_type||' 105 versus 90 leaves 15kg loss')
from public.rubber_exports e where export_no like 'REX-PCF-%';
update commands set result=pg_temp.purchase_scenario(payload,95,40,'weight-restore');
select extensions.is(e.original_weight_total-e.current_weight,5::numeric,e.product_type||' 95 versus 90 leaves 5kg loss')
from public.rubber_exports e where export_no like 'REX-PCF-%';
update commands set payload=payload||jsonb_build_object('expectedRevisionNo',7,
 'idempotencyKey','update:locked-'||product||':4','weight',85,'netWeight',85,
 'rubberValue',3400,'netRubberValue',3400,'netTotal',3400,'payableBeforeRounding',3400,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',85,
   'outWeight',0,'netWeight',85,'unitPrice',40,'totalAmount',3400,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
select extensions.throws_like(format('select pg_temp.purchase_call(%L::jsonb,%L::uuid)',payload,result->>'requestId'),
 'PURCHASE_CORRECTION_WEIGHT:%',product||' impossible export stops approval') from commands;
with reviews as materialized (
 select product,public.get_purchase_correction_review((result->>'requestId')::uuid) value from commands
)
select extensions.ok(jsonb_array_length(value->'exports')>0 and not exists(
 select 1 from jsonb_array_elements(value->'exports') item
 where jsonb_typeof(item->'number') is distinct from 'string'
 or jsonb_typeof(item->'locationId') is distinct from 'string'),
 product||' review RPC supplies displayable affected export identities') from reviews;
select extensions.is(b.net_total,3800::numeric,b.product_type||' failed approval leaves bill intact')
from public.rubber_bills b where client_temp_id like 'locked-%';
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','transfer-'||product,'idempotencyKey','create:transfer-'||product,'localBillNo','TRANSFER-'||product,
 'weight',100,'netWeight',100,'rubberValue',4000,'netRubberValue',4000,'netTotal',4000,'payableBeforeRounding',4000,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',100,
   'outWeight',0,'netWeight',100,'unitPrice',40,'totalAmount',4000,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','synced',product||' transfer source created '||result::text) from commands;
insert into public.money_transfers(id,location_id,customer_name,net_amount_to_pay,branch_paid_amount,transfer_type,transfer_method,
 transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000001','Fixture customer',4000,
 case when product='cassava' then 1000 else 0 end,'customer','bank',
 case when product='cassava' then 'branch_and_transfer' else 'paid' end,
 'synced','active',1,'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Fixture customer',4000 from commands;
insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
select (result->>'id')::uuid,case when product='cassava' then 3000 else 4000 end,now() from commands;
savepoint one_satang_correction;
update public.money_transfers set branch_paid_amount=0 where id in (select (result->>'id')::uuid from commands);
update public.money_transfer_slips set amount=999.99 where transfer_id in (select (result->>'id')::uuid from commands);
select pg_temp.purchase_scenario(payload||jsonb_build_object('operation','update'),100,10,'one-satang-balance') from commands;
select extensions.is(t.transfer_status,'partial',b.product_type||' correction leaves the actual one-satang debt open')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
select public.append_purchase_transfer_slip(t.id,t.revision_no,jsonb_build_object('id',gen_random_uuid(),
 'amount',0.01,'fee',0,'transactionDate',now()))
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
select extensions.is(t.transfer_status,'paid',b.product_type||' one-satang supplement settles exactly once')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
rollback to one_satang_correction;
savepoint one_satang_overpayment;
update public.money_transfers set branch_paid_amount=0 where id in (select (result->>'id')::uuid from commands);
update public.money_transfer_slips set amount=1000.01 where transfer_id in (select (result->>'id')::uuid from commands);
select pg_temp.purchase_scenario(payload||jsonb_build_object('operation','update'),100,10,'one-satang-overpayment') from commands;
select extensions.is(t.transfer_status,'overpaid',b.product_type||' correction preserves actual one-satang overpayment')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
rollback to one_satang_overpayment;
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000003','a1320000-0000-4000-8000-000000000001',
 'bank_transfer_source',(result->>'id')::uuid,now() from commands;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:transfer-'||product||':1','weight',105,'netWeight',105,
 'rubberValue',4200,'netRubberValue',4200,'netTotal',4200,'payableBeforeRounding',4200,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',105,
   'outWeight',0,'netWeight',105,'unitPrice',40,'totalAmount',4200,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(t.transfer_status,'partial',b.product_type||' reported transfer becomes partial')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
select extensions.is((e.snapshot->>'net_amount_to_pay')::numeric,4000::numeric,'old report retains transfer evidence')
from private.purchase_transfer_report_evidence e;
select public.append_purchase_transfer_slip(t.id,t.revision_no,
 jsonb_build_object('id',gen_random_uuid(),'amount',200,'fee',0,'transactionDate',now()))
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
select extensions.is(t.transfer_status,case when b.product_type='cassava' then 'branch_and_transfer' else 'paid' end,
 b.product_type||' supplement completes original transfer')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000001',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),3::bigint,'each supplement is eligible once for next report');
insert into auth.users(id,aud,role) values('a1320000-0000-4000-8000-000000000002','authenticated','authenticated');
create function pg_temp.purchase_enqueue(p jsonb) returns jsonb language plpgsql as $$
declare context jsonb; command uuid:=gen_random_uuid();
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 context:=public.get_rubber_bill_command_context((p->>'locationId')::uuid,p->>'clientTempId');
 return public.submit_rubber_queue(p||jsonb_build_object('centralQueue',true,'contractVersion',2,
   'commandId',command,'idempotencyKey',command,'expectedCommandGeneration',context->'generation',
   'expectedQueueVersion',context->'queueVersion','expectedRevisionNo',context->'revisionNo'));
end $$;
update commands set result=pg_temp.purchase_enqueue(payload);
select extensions.is(result->>'state','queued',product||' locked edit admitted by actual queue') from commands;
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is(j.result->>'status','pending_approval',j.product_type||' actual worker creates approval')
from private.rubber_queue_jobs j;
insert into public.profiles(id,phone,name,role,is_active,can_approve_rubber_bills) values
('a1320000-0000-4000-8000-000000000006','0891320006','Delegated fixture','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
('a1320000-0000-4000-8000-000000000006','a1320000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000006',true);
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L::uuid)',j.result->>'requestId'),
 'PURCHASE_CORRECTION_FORBIDDEN%',j.product_type||' delegated approver denied') from private.rubber_queue_jobs j;
select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
select pg_temp.purchase_approve_enqueue(c.payload,(j.result->>'requestId')::uuid)
from commands c join private.rubber_queue_jobs j on j.client_temp_id=c.payload->>'clientTempId' and j.action='update';
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is(j.result->>'status','approved',j.product_type||' actual worker approves correction')
from private.rubber_queue_jobs j where j.action='approve';
select extensions.is(j.result->'affectedLocationIds','["a1320000-0000-4000-8000-000000000001"]'::jsonb,
 j.product_type||' actual worker receipt preserves affected branches')
from private.rubber_queue_jobs j where j.action='approve';
update commands set payload=payload||jsonb_build_object('expectedRevisionNo',3,
 'idempotencyKey','update:transfer-'||product||':overpaid','weight',100,'netWeight',100,
 'rubberValue',4000,'netRubberValue',4000,'netTotal',4000,'payableBeforeRounding',4000,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',100,
   'outWeight',0,'netWeight',100,'unitPrice',40,'totalAmount',4000,'sequenceNo',1)));
update commands set result=pg_temp.purchase_enqueue(payload);
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
update commands c set result=pg_temp.purchase_call(c.payload,(j.result->>'requestId')::uuid)
from private.rubber_queue_jobs j where j.command_id=(c.result->>'commandId')::uuid;
select extensions.is(t.transfer_status,'overpaid',b.product_type||' decrease creates overpayment')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'transfer-%';
update public.locations set show_kip_ui=true,kip_exchange_rate=600,kip_ui_revision=1
where id='a1320000-0000-4000-8000-000000000001';
insert into private.kip_rate_history(location_id,revision,rate,actor_id) values
('a1320000-0000-4000-8000-000000000001',1,600,'a1320000-0000-4000-8000-000000000002');
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','kip-'||product,'idempotencyKey','create:kip-'||product,'localBillNo','KIP-'||product,
 'currencyPayment',jsonb_build_object('kind','bill','mode','kip','rate',600,'rateRevision',1,
 'baht',0,'kip',2400000,'kipBeforeRounding',2400000,'roundingDifference',0));
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','synced',product||' native kip purchase created') from commands;
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000003','a1320000-0000-4000-8000-000000000001',
 'rubber_bill',(result->>'id')::uuid,now() from commands;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:kip-'||product||':1','weight',95,'netWeight',95,
 'rubberValue',3800,'netRubberValue',3800,'netTotal',3800,'payableBeforeRounding',3800,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',95,
   'outWeight',0,'netWeight',95,'unitPrice',40,'totalAmount',3800,'sequenceNo',1)),
 'currencyPayment',jsonb_build_object('kind','bill','mode','kip','rate',600,'rateRevision',1,
 'baht',0,'kip',2280000,'kipBeforeRounding',2280000,'roundingDifference',0));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,
 -6840000::numeric,'native kip refunds counted exactly once across three products');
savepoint correction_currency_switch;
update commands set payload=payload||jsonb_build_object('expectedRevisionNo',2,
 'idempotencyKey','switch-mixed:'||product,'currencyPayment',jsonb_build_object('kind','bill','mode','mixed',
 'rate',600,'rateRevision',1,'baht',1800,'kip',1200000,'kipBeforeRounding',1200000,'roundingDifference',0));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(base.baht+coalesce((select sum(s.amount) from private.purchase_correction_settlements s
 where s.bill_id=b.id and s.currency='baht'),0),1800::numeric,b.product_type||' mixed correction pays the full new baht leg')
from public.rubber_bills b join private.purchase_cash_baselines base on base.bill_id=b.id where b.client_temp_id like 'kip-%';
select extensions.is(base.kip+coalesce((select sum(s.amount) from private.purchase_correction_settlements s
 where s.bill_id=b.id and s.currency='kip'),0),1200000::numeric,b.product_type||' mixed correction refunds the old kip leg')
from public.rubber_bills b join private.purchase_cash_baselines base on base.bill_id=b.id where b.client_temp_id like 'kip-%';
create temp table mixed_settlement_count as select count(*) total from private.purchase_correction_settlements;
select pg_temp.purchase_call(payload,(result->>'requestId')::uuid) from commands;
select extensions.is((select count(*) from private.purchase_correction_settlements),(select total from mixed_settlement_count),
 'replaying mixed-currency corrections never posts either currency leg twice');
update commands set payload=payload||jsonb_build_object('expectedRevisionNo',3,
 'idempotencyKey','switch-baht:'||product,'currencyPayment',jsonb_build_object('kind','bill','mode','baht',
 'rate',600,'rateRevision',1,'baht',3800,'kip',0,'kipBeforeRounding',0,'roundingDifference',0));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(base.baht+coalesce((select sum(s.amount) from private.purchase_correction_settlements s
 where s.bill_id=b.id and s.currency='baht'),0),3800::numeric,b.product_type||' subsequent baht correction pays from the net settled balance')
from public.rubber_bills b join private.purchase_cash_baselines base on base.bill_id=b.id where b.client_temp_id like 'kip-%';
select extensions.is(base.kip+coalesce((select sum(s.amount) from private.purchase_correction_settlements s
 where s.bill_id=b.id and s.currency='kip'),0),0::numeric,b.product_type||' subsequent baht correction returns the remaining kip exactly')
from public.rubber_bills b join private.purchase_cash_baselines base on base.bill_id=b.id where b.client_temp_id like 'kip-%';
rollback to correction_currency_switch;
update commands set payload=(payload-'currencyPayment')||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','bundle-'||product,'idempotencyKey','create:bundle-'||product,'localBillNo','BUNDLE-'||product,
 'weight',100,'netWeight',100,'rubberValue',4000,'netRubberValue',4000,'netTotal',4000,'payableBeforeRounding',4000,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',100,
   'outWeight',0,'netWeight',100,'unitPrice',40,'totalAmount',4000,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
insert into public.customers(id,main_name,default_location_id,created_by_user_id,created_by_name,created_by_phone,
 client_temp_id,idempotency_key) values('a1320000-0000-4000-8000-000000000007','Bundle customer',
 'a1320000-0000-4000-8000-000000000001','a1320000-0000-4000-8000-000000000002','Correction manager','0891320002','bundle-fixture','bundle-fixture');
insert into public.customer_bank_accounts(customer_id,bank_name,account_name,account_number,is_primary)
values('a1320000-0000-4000-8000-000000000007','Fixture bank','Bundle customer','132-1',true);
insert into public.money_transfers(id,location_id,customer_id,customer_name,account_number,account_name,bank_name,
 net_amount_to_pay,transfer_type,transfer_method,transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000001','a1320000-0000-4000-8000-000000000007',
 'Bundle customer','132-1','Bundle customer','Fixture bank',4000,'customer','bank','pending','synced','active',1,
 'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Bundle customer',4000 from commands;
select public.create_or_update_payment_bundle('a1320000-0000-4000-8000-000000000001','customer',
 'a1320000-0000-4000-8000-000000000007','132-1');
select public.save_payment_bundle(id,revision_no,jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),
 'amount',11000,'fee',0,'transactionDate',now(),'inputMethod','manual','sortOrder',0)),true)
from public.money_transfers where is_payment_bundle;
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000003',location_id,'bank_transfer_source',id,now()
from public.money_transfers where is_payment_bundle;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:bundle-'||product||':1','weight',105,'netWeight',105,
 'rubberValue',4200,'netRubberValue',4200,'netTotal',4200,'payableBeforeRounding',4200,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',105,
   'outWeight',0,'netWeight',105,'unitPrice',40,'totalAmount',4200,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(transfer_status,'partial','mixed-product bundle becomes partial') from public.money_transfers where is_payment_bundle;
select extensions.is(net_amount_to_pay,12600::numeric,'bundle due includes all three corrected products') from public.money_transfers where is_payment_bundle;
select extensions.is((snapshot->>'net_amount_to_pay')::numeric,12000::numeric,'bundle report keeps prior due')
from private.purchase_transfer_report_evidence e join public.money_transfers t on t.id=e.transfer_id where t.is_payment_bundle;
select extensions.throws_like(format('select public.append_purchase_transfer_slip(%L::uuid,null,%L::jsonb)',id,
 jsonb_build_object('id',gen_random_uuid(),'amount',600,'fee',0,'transactionDate',now())),
 'MT_REVISION_CONFLICT%','null supplement revision rejected') from public.money_transfers where is_payment_bundle;
select extensions.throws_like(format('select public.append_purchase_transfer_slip(%L::uuid,%s,%L::jsonb)',id,revision_no,
 jsonb_build_object('id',gen_random_uuid(),'amount',600,'fee',0.001,'transactionDate',now())),
 'MT_INVALID_SLIP%','fractional supplement fee rejected') from public.money_transfers where is_payment_bundle;
select extensions.throws_like(format('select public.append_purchase_transfer_slip(%L::uuid,%s,%L::jsonb)',id,revision_no,
 jsonb_build_object('amount',600,'fee',0,'transactionDate',now())),
 'MT_INVALID_SLIP%','missing supplement identity rejected') from public.money_transfers where is_payment_bundle;
savepoint invalid_slip_date;
select extensions.throws_like(format('select public.append_purchase_transfer_slip(%L::uuid,%s,%L::jsonb)',id,revision_no,
 jsonb_build_object('id',gen_random_uuid(),'amount',1,'fee',0,'transactionDate','-infinity')),
 'MT_INVALID_SLIP%','non-finite supplement timestamp rejected') from public.money_transfers where is_payment_bundle;
rollback to invalid_slip_date;
select public.append_purchase_transfer_slip(id,revision_no,jsonb_build_object('id',gen_random_uuid(),
 'amount',600,'fee',0,'transactionDate',now())) from public.money_transfers where is_payment_bundle;
select extensions.is(transfer_status,'branch_and_transfer','supplement and prior cash pay mixed-product bundle') from public.money_transfers where is_payment_bundle;
savepoint bundle_overpayment;
select pg_temp.purchase_scenario(payload,102.5,40,'bundle-overpayment') from commands where product='rubber';
select extensions.is(transfer_status,'overpaid','bundle correction counts prior branch cash in status') from public.money_transfers where is_payment_bundle;
select extensions.is((private.payment_bundle_summary(id)->>'overpayment')::numeric,100::numeric,
 'bundle correction includes cash in overpayment amount') from public.money_transfers where is_payment_bundle;
rollback to bundle_overpayment;
select set_config('fixture.correction_request',(select request_id::text from private.purchase_correction_results limit 1),true);
select set_config('fixture.bundle_transfer',(select id::text from public.money_transfers where is_payment_bundle),true);
select set_config('fixture.bundle_slip',(select jsonb_build_object('id',s.id,'amount',s.amount,'fee',s.fee,
 'transactionDate',s.transaction_date)::text from public.money_transfer_slips s join public.money_transfers t
 on t.id=s.transfer_id where t.is_payment_bundle order by s.amount limit 1),true);
set local role authenticated;
select public.approve_rubber_bill_approval_request(current_setting('fixture.correction_request')::uuid);
select public.append_purchase_transfer_slip(current_setting('fixture.bundle_transfer')::uuid,null,
 current_setting('fixture.bundle_slip')::jsonb);
reset role;
select extensions.is((select count(*) from private.purchase_correction_results),33::bigint,
 'authenticated replay preserves exactly one result per correction');
select extensions.throws_like(format('select public.append_purchase_transfer_slip(%L::uuid,null,%L::jsonb)',
 current_setting('fixture.bundle_transfer'),current_setting('fixture.bundle_slip')::jsonb||jsonb_build_object('amount',601)),
 'MT_SLIP_CONFLICT%','uncertain retry must preserve the committed slip payload as well as its identity');
-- Earlier headers were inserted explicitly; advance the shared counter past their number.
select private.next_document_sequence('RPT','a1320000-0000-4000-8000-000000000001',current_date);
create temp table next_report as select public.create_report_batch('a1320000-0000-4000-8000-000000000001') result;
select extensions.is((select count(*) from public.report_items where report_id=(select (result->>'id')::uuid from next_report)
 and entity_type='purchase_transfer_supplement'),4::bigint,'real report collects four supplementary slips once');
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000001',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),0::bigint,'reported supplements are no longer eligible');
select extensions.is((select sum((s->>'net_amount_to_pay')::numeric) from next_report r
 cross join lateral jsonb_array_elements(public.get_purchase_report_transfer_evidence((r.result->>'id')::uuid)->'supplements') s),
 1200::numeric,'next report shows only additional actual bank payments');
select extensions.is((select sum((s->>'amount')::numeric) from private.purchase_transfer_report_evidence e
 cross join lateral jsonb_array_elements(snapshot->'money_transfer_slips') s),22000::numeric,
 'original report retains original bank slips and branch-paid basis');
select set_config('app.history_retention_cleanup','on',true);
delete from public.rubber_bill_approval_requests where id=current_setting('fixture.correction_request')::uuid;
select set_config('app.history_retention_cleanup','',true);
set local role authenticated;
select public.approve_rubber_bill_approval_request(current_setting('fixture.correction_request')::uuid);
reset role;
select extensions.is(public.approve_rubber_bill_approval_request(r.request_id)->'affectedLocationIds',
 r.result->'affectedLocationIds','durable replay preserves the affected branch set after request cleanup')
from private.purchase_correction_results r where r.request_id=current_setting('fixture.correction_request')::uuid;
select extensions.is((select audit#>>'{request,request_status}' from private.purchase_correction_results
 where request_id=current_setting('fixture.correction_request')::uuid),'approved',
 'unexpired result details survive removal of their source request');
select extensions.ok((select audit#>>'{request,requested_by_user_id}' is not null and jsonb_array_length(audit->'documents')>0
 from private.purchase_correction_results where request_id=current_setting('fixture.correction_request')::uuid),
 'unexpired audit retains requester and affected documents until its own expiry');
create temp table cash_before_zero as select (private.calculate_dashboard_summary(
 'a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric cash,
 (select coalesce(sum(expense_baht),0) from private.report_native_currency_rows('a1320000-0000-4000-8000-000000000008')) report_cash;
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'locationId','a1320000-0000-4000-8000-000000000004',
 'clientTempId','zero-'||product,'idempotencyKey','create:zero-'||product,'localBillNo','ZERO-'||product);
update commands set result=pg_temp.purchase_call(payload);
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000008','a1320000-0000-4000-8000-000000000004',
 'rubber_bill',(result->>'id')::uuid,now() from commands;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:zero-'||product,'deductionTotal',4200,'netTotal',0,'payableBeforeRounding',0,
 'items',(payload->'items')||jsonb_build_array(jsonb_build_object('itemType','debt','title','หักหนี้',
 'totalAmount',4200,'sequenceNo',2)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric,
 (select cash from cash_before_zero),'zero-payable corrections return the full payment without erasing the original cash leg');
select extensions.is((select sum(expense_baht) from private.report_native_currency_rows('a1320000-0000-4000-8000-000000000008')),
 (select report_cash+12600 from cash_before_zero),'zero-payable corrections retain full original report payment');
select extensions.is((private.income_expense_operational_row('a1320000-0000-4000-8000-000000000004',
 case when product='rubber' then 'rubber_daily' else product||'_daily' end,null,current_date)#>>'{cashEffects,expenseBaht}')::numeric,
 4200::numeric,product||' zero-payable daily feed retains original cash payment') from commands;
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','unreported-'||product,'idempotencyKey','create:unreported-'||product,'localBillNo','UNREPORTED-'||product,
 'deductionTotal',0,'netTotal',4200,'payableBeforeRounding',4200,'items',jsonb_build_array((payload->'items')->0));
update commands set result=pg_temp.purchase_call(payload);
insert into public.money_transfers(id,location_id,customer_name,net_amount_to_pay,branch_paid_amount,transfer_type,transfer_method,
 transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000004','Unreported fixture',4200,1000,'customer','bank',
 'branch_and_transfer','synced','active',1,'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Unreported fixture',4200 from commands;
insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
select (result->>'id')::uuid,3200,now() from commands;
create temp table cash_before_unreported as select (private.calculate_dashboard_summary(
 'a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric cash;
update commands set payload=payload||jsonb_build_object('operation','update');
update commands set result=pg_temp.purchase_scenario(payload,110,40,'unreported-transfer-up');
select extensions.is(result->>'status','approved',product||' unreported transfer correction actually approved') from commands;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric,
 (select cash from cash_before_unreported),'unreported corrected transfers retain actual branch cash in dashboard');
select public.append_purchase_transfer_slip(t.id,t.revision_no,
 jsonb_build_object('id',gen_random_uuid(),'amount',200,'fee',0,'transactionDate',now()))
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'unreported-%';
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000004',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),0::bigint,'unreported transfers do not report their supplementary slips twice');
select private.next_document_sequence('RPT','a1320000-0000-4000-8000-000000000004',current_date);
create temp table first_transfer_report as select public.create_report_batch('a1320000-0000-4000-8000-000000000004') result;
update public.report_batches set created_at=clock_timestamp() where id=(select (result->>'id')::uuid from first_transfer_report);
select extensions.is((select count(*) from public.report_items where report_id=(select (result->>'id')::uuid from first_transfer_report)
 and entity_type='bank_transfer_source'),3::bigint,'first transfer report includes all three complete transfers');
select extensions.is((select count(*) from public.report_items where report_id=(select (result->>'id')::uuid from first_transfer_report)
 and entity_type='purchase_transfer_supplement'),0::bigint,'first transfer report does not add duplicate bank payments');
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000004',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),0::bigint,'slips included in the first whole-transfer report stay captured');
update commands set result=pg_temp.purchase_scenario(payload,115,40,'reported-transfer-up');
select public.append_purchase_transfer_slip(t.id,t.revision_no,
 jsonb_build_object('id',gen_random_uuid(),'amount',200,'fee',0,'transactionDate',now()))
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'unreported-%';
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000004',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),3::bigint,'only slips after the whole-transfer cutoff enter the next report');
create temp table second_transfer_report as select public.create_report_batch('a1320000-0000-4000-8000-000000000004') result;
update public.report_batches set created_at=clock_timestamp() where id=(select (result->>'id')::uuid from second_transfer_report);
select public.delete_report_batch((result->>'id')::uuid) from second_transfer_report;
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000004',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),3::bigint,'deleting a supplement report makes only its three slips eligible again');
select public.delete_report_batch((result->>'id')::uuid) from first_transfer_report;
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000004',clock_timestamp())
 where entity_type='purchase_transfer_supplement'),0::bigint,'deleting the original transfer report folds slips into the complete transfer');
create temp table rebuilt_transfer_report as select public.create_report_batch('a1320000-0000-4000-8000-000000000004') result;
select extensions.is((select count(*) from public.report_items where report_id=(select (result->>'id')::uuid from rebuilt_transfer_report)
 and entity_type='purchase_transfer_supplement'),0::bigint,'rebuilt report does not count previously captured slips separately');
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','unpaid-zero-'||product,'idempotencyKey','create:unpaid-zero-'||product,'localBillNo','UNPAID-ZERO-'||product);
update commands set result=pg_temp.purchase_call(payload);
insert into public.money_transfers(id,location_id,customer_name,net_amount_to_pay,transfer_type,transfer_method,
 transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000004','Zero unpaid fixture',4200,'customer','bank',
 'pending','synced','active',1,'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Zero unpaid fixture',4200 from commands;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:unpaid-zero-'||product,'deductionTotal',4200,'netTotal',0,'payableBeforeRounding',0,
 'items',(payload->'items')||jsonb_build_array(jsonb_build_object('itemType','debt','title','หักหนี้',
 'totalAmount',4200,'sequenceNo',2)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(result->>'status','approved',product||' zero-due unpaid correction is approved') from commands;
select extensions.is(t.transfer_status,'paid',b.product_type||' zero-due unpaid transfer settles without an extra slip')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'unpaid-zero-%';
select extensions.throws_like(format('update public.money_transfer_items set amount=1 where source_id=%L::uuid',b.id),
 'บิลยางยังมีรายการราคา 0%',b.product_type||' zero-due relation cannot be edited outside approved correction context')
from public.rubber_bills b where b.client_temp_id like 'unpaid-zero-%';
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','paid-zero-'||product,'idempotencyKey','create:paid-zero-'||product,'localBillNo','PAID-ZERO-'||product,
 'deductionTotal',0,'netTotal',4200,'payableBeforeRounding',4200,'items',jsonb_build_array((payload->'items')->0));
update commands set result=pg_temp.purchase_call(payload);
insert into public.money_transfers(id,location_id,customer_name,net_amount_to_pay,branch_paid_amount,transfer_type,transfer_method,
 transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000004','Zero paid fixture',4200,200,'customer','bank',
 'branch_and_transfer','synced','active',1,'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Zero paid fixture',4200 from commands;
insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
select (result->>'id')::uuid,4000,now() from commands;
create temp table cash_before_paid_zero as select (private.calculate_dashboard_summary(
 'a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric cash;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','update:paid-zero-'||product,'deductionTotal',4200,'netTotal',0,'payableBeforeRounding',0,
 'items',(payload->'items')||jsonb_build_array(jsonb_build_object('itemType','debt','title','หักหนี้',
 'totalAmount',4200,'sequenceNo',2)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(result->>'status','approved',product||' zero-due paid correction is approved') from commands;
select extensions.is(t.transfer_status,'overpaid',b.product_type||' zero-due paid transfer retains overpayment')
from public.money_transfers t join public.rubber_bills b on b.id=t.id where b.client_temp_id like 'paid-zero-%';
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric,
 (select cash from cash_before_paid_zero),'zero-due paid corrections retain actual branch cash');
select pg_temp.purchase_approve_enqueue(jsonb_build_object('productType',r.product_type,'locationId',r.location_id),r.id)
from public.rubber_bill_approval_requests r where r.request_status='pending' and r.client_temp_id like 'locked-%';
insert into public.user_locations(user_id,location_id,is_primary) values
 ('a1320000-0000-4000-8000-000000000002','a1320000-0000-4000-8000-000000000001',true) on conflict do nothing;
update public.profiles set can_access_super_admin_features=false,can_approve_rubber_bills=true
where id='a1320000-0000-4000-8000-000000000002';
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is(j.state,'paused',j.product_type||' revoked manager approval pauses')
from private.rubber_queue_jobs j join public.rubber_bill_approval_requests r on r.id=j.target_request_id
where r.client_temp_id like 'locked-%';
select extensions.is(j.error_code,'ACTOR_PERMISSION_PAUSED',j.product_type||' revoked manager approval reports permission pause')
from private.rubber_queue_jobs j join public.rubber_bill_approval_requests r on r.id=j.target_request_id
where r.client_temp_id like 'locked-%';
update public.profiles set can_access_super_admin_features=true
where id='a1320000-0000-4000-8000-000000000002';
update private.rubber_queue_jobs set next_attempt_at=clock_timestamp()
where target_request_id in (select id from public.rubber_bill_approval_requests where client_temp_id like 'locked-%');
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is(j.state,'done',j.product_type||' impossible-weight approval does not retry forever')
from private.rubber_queue_jobs j join public.rubber_bill_approval_requests r on r.id=j.target_request_id
where r.client_temp_id like 'locked-%';
select extensions.is(j.result->>'errorCode','PURCHASE_CORRECTION_WEIGHT',j.product_type||' queue reports weight refusal')
from private.rubber_queue_jobs j join public.rubber_bill_approval_requests r on r.id=j.target_request_id
where r.client_temp_id like 'locked-%';
select extensions.ok(j.result->>'errorMessage' like '%85%90%',j.product_type||' queue preserves rejected source and actual weights')
from private.rubber_queue_jobs j join public.rubber_bill_approval_requests r on r.id=j.target_request_id
where r.client_temp_id like 'locked-%';
select extensions.throws_ok($$select public.approve_rubber_bill_approval_request('a1320000-0000-4000-8000-ffffffffffff')$$,
 'P0001',null,'missing approval request uses the original business rejection instead of an internal constraint failure');
update commands set payload=payload||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','child-cash-'||product,'idempotencyKey','create:child-cash-'||product,'localBillNo','CHILD-CASH-'||product,
 'customerId','a1320000-0000-4000-8000-000000000007','customerName','Bundle customer',
 'deductionTotal',0,'netTotal',4200,'payableBeforeRounding',4200,'items',jsonb_build_array((payload->'items')->0));
update commands set result=pg_temp.purchase_call(payload);
insert into public.money_transfers(id,location_id,customer_id,customer_name,account_number,account_name,bank_name,
 net_amount_to_pay,branch_paid_amount,transfer_type,transfer_method,transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000004','a1320000-0000-4000-8000-000000000007',
 'Bundle customer','132-1','Bundle customer','Fixture bank',4200,200,'customer','bank','branch_and_transfer','synced','active',1,
 'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Bundle customer',4200 from commands;
insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
select (result->>'id')::uuid,4000,now() from commands;
update commands set payload=payload||jsonb_build_object('operation','update');
update commands set result=pg_temp.purchase_scenario(payload,110,40,'cash-child-growth');
select extensions.is((public.get_payment_bundle_candidates('a1320000-0000-4000-8000-000000000004','customer',
 'a1320000-0000-4000-8000-000000000007','132-1')->>'eligibleAmount')::numeric,600::numeric,
 'bundle candidates deduct prior child branch cash');
create temporary table cash_before_child_bundle as select
 (private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric cash;
select public.create_or_update_payment_bundle('a1320000-0000-4000-8000-000000000004','customer',
 'a1320000-0000-4000-8000-000000000007','132-1');
select extensions.is(net_amount_to_pay,600::numeric,'new bundle deducts prior child bank slips and branch cash')
from public.money_transfers where is_payment_bundle and location_id='a1320000-0000-4000-8000-000000000004';
select extensions.is((private.payment_bundle_summary(id)->>'amountDue')::numeric,600::numeric,
 'bundle summary does not request a second payment of prior child cash')
from public.money_transfers where is_payment_bundle and location_id='a1320000-0000-4000-8000-000000000004';
select public.save_payment_bundle(id,revision_no,jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),
 'amount',600,'fee',0,'transactionDate',now(),'inputMethod','manual','sortOrder',0)),false)
from public.money_transfers where is_payment_bundle and location_id='a1320000-0000-4000-8000-000000000004';
select extensions.is(transfer_status,'paid','bundle pays only the actual remaining 200 per product')
from public.money_transfers where is_payment_bundle and location_id='a1320000-0000-4000-8000-000000000004';
select extensions.is((child->>'outstanding_amount')::numeric,200::numeric,
 'bundle detail deducts the child branch cash from outstanding')
from public.money_transfers t cross join lateral jsonb_array_elements(public.get_payment_bundle_detail(t.id)->'children') child
where t.is_payment_bundle and t.location_id='a1320000-0000-4000-8000-000000000004';
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000004')->>'netCashFlow')::numeric,
 (select cash from cash_before_child_bundle),'bundling and bank payment do not count child cash twice in dashboard');
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,
 created_by_user_id,created_by_name,created_by_phone) values
 ('a1320000-0000-4000-8000-000000000020','RPT-CHILD-CASH',current_date,88,
 'a1320000-0000-4000-8000-000000000004',clock_timestamp(),
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002');
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000020',location_id,'bank_transfer_source',id,clock_timestamp()
from public.money_transfers where is_payment_bundle and location_id='a1320000-0000-4000-8000-000000000004';
select extensions.is((select coalesce(sum(expense_baht),0) from private.report_native_currency_rows(
 'a1320000-0000-4000-8000-000000000020')),600::numeric,'bundle report preserves cash previously paid on its children');
update commands set result=pg_temp.purchase_scenario(payload,115,40,'reported-cash-child-growth');
select extensions.is((select coalesce(sum(expense_baht),0) from private.report_native_currency_rows(
 'a1320000-0000-4000-8000-000000000020')),600::numeric,'later child corrections preserve report cash evidence');
select extensions.is((select sum((child->>'branch_paid_amount')::numeric)
 from private.purchase_transfer_report_evidence ev cross join lateral jsonb_array_elements(ev.snapshot->'purchase_bundle_children') child
 where ev.report_id='a1320000-0000-4000-8000-000000000020'),600::numeric,
 'report snapshot freezes child cash alongside original bank slips');

-- Regression: expire result details only after all real business workflows above.
create temp table retention_business_before as select
 (select jsonb_agg(to_jsonb(b) order by id) from public.rubber_bills b) bills,
 (select jsonb_agg(to_jsonb(t) order by id) from public.money_transfers t) transfers,
 (select jsonb_agg(to_jsonb(s) order by id) from public.money_transfer_slips s) slips,
 (select jsonb_agg(to_jsonb(i) order by id) from public.income_expense i) money,
 (select jsonb_agg(jsonb_build_object('id',r.id,'evidence',public.get_purchase_report_transfer_evidence(r.id)) order by r.id)
   from public.report_batches r) reports,
 private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001') cash;
update private.purchase_correction_results set created_at=clock_timestamp()-interval '40 days';
update private.purchase_cancellations set cancelled_at=clock_timestamp()-interval '40 days';
select extensions.ok(private.compact_purchase_change_history(15,5000)>0,'business regression actually expires result history');
select extensions.is((select jsonb_agg(to_jsonb(b) order by id) from public.rubber_bills b),
 (select bills from retention_business_before),'expired history preserves every business bill');
select extensions.is((select jsonb_agg(to_jsonb(t) order by id) from public.money_transfers t),
 (select transfers from retention_business_before),'expired history preserves credit, advance, bundle and payment status');
select extensions.is((select jsonb_agg(to_jsonb(s) order by id) from public.money_transfer_slips s),
 (select slips from retention_business_before),'expired history preserves every actual slip');
select extensions.is((select jsonb_agg(to_jsonb(i) order by id) from public.income_expense i),
 (select money from retention_business_before),'expired history preserves baht/kip/mixed settlements');
select extensions.is((select jsonb_agg(jsonb_build_object('id',r.id,'evidence',public.get_purchase_report_transfer_evidence(r.id)) order by r.id)
 from public.report_batches r),(select reports from retention_business_before),'expired history preserves original report and supplement evidence');
select extensions.is(private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001'),
 (select cash from retention_business_before),'expired history preserves dashboard cash');
select extensions.is(pg_temp.purchase_call(jsonb_build_object('productType',b.product_type),r.request_id),r.result,
 b.product_type||' compacted correction remains replayable')
from private.purchase_correction_results r join public.rubber_bills b on b.id=r.bill_id;
select extensions.is((select count(*) from private.purchase_correction_results where audit is not null
 or before_bill is not null or after_bill is not null or actor_id is not null),0::bigint,
 'all expired regression details are cleared');

update commands set result=pg_temp.purchase_scenario(payload,120,40,'after-history-expiry');
select extensions.is(result->>'status','approved',product||' further correction still succeeds after old detail expiry') from commands;

select * from extensions.finish();
rollback;
