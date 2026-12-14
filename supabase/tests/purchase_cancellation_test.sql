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
savepoint trader_snapshot;
insert into public.customers(id,main_name,class,default_location_id,created_by_user_id,created_by_name,created_by_phone)
values('a1320000-0000-4000-8000-000000000009','Trader fixture','สาขาใหญ่จ่าย',
 'a1320000-0000-4000-8000-000000000001','a1320000-0000-4000-8000-000000000002','Correction manager','0891320002');
update public.rubber_bills set customer_id='a1320000-0000-4000-8000-000000000009' where id in (select (result->>'id')::uuid from commands);
create temp table trader_cancel as select product,public.get_purchase_cancellation_review((result->>'id')::uuid) review,
 null::jsonb request from commands;
update trader_cancel set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'cancel trader purchase',review->>'fingerprint');
select public.approve_rubber_bill_approval_request((request->>'requestId')::uuid) from trader_cancel;
select extensions.is(c.before_bill->>'customer_class','สาขาใหญ่จ่าย',t.product||' cancellation snapshot preserves the trader class')
from trader_cancel t join private.purchase_cancellations c on c.bill_id=(t.review->>'billId')::uuid;
rollback to trader_snapshot;
savepoint native_cash;
update public.locations set show_kip_ui=true,kip_exchange_rate=600,kip_ui_revision=1 where id='a1320000-0000-4000-8000-000000000001';
insert into private.kip_rate_history(location_id,revision,rate,actor_id) values
 ('a1320000-0000-4000-8000-000000000001',1,600,'a1320000-0000-4000-8000-000000000002');
update commands set payload=payload||jsonb_build_object('clientTempId','native-cancel-'||product,
 'idempotencyKey','native-cancel-'||product,'localBillNo','NATIVE-CANCEL-'||product,
 'currencyPayment',jsonb_build_object('kind','bill','mode',case when product='cassava' then 'mixed' else 'kip' end,
 'rate',600,'rateRevision',1,'baht',case when product='cassava' then 1000 else 0 end,
 'kip',case when product='cassava' then 1800000 else 2400000 end,
 'kipBeforeRounding',case when product='cassava' then 1800000 else 2400000 end,'roundingDifference',0));
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','synced',product||' native cash fixture created') from commands;
create temp table native_cancel as select product,public.get_purchase_cancellation_review((result->>'id')::uuid) review,null::jsonb request from commands;
update native_cancel set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'native cash cancellation',review->>'fingerprint');
select public.approve_rubber_bill_approval_request((request->>'requestId')::uuid) from native_cancel;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,
 0::numeric,'native kip balances return to original amount');
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,
 -12000::numeric,'mixed cash cancellation preserves independent baht balance');
rollback to native_cash;

savepoint bank_cases;
insert into public.money_transfers(id,location_id,customer_name,net_amount_to_pay,branch_paid_amount,transfer_type,transfer_method,
 transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000001','Fixture customer',4000,
 case when product='cassava' then 1000 else 0 end,'customer','bank',
 case when product='cassava' then 'branch_and_transfer' else 'paid' end,'synced','active',1,
 'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Fixture customer',4000 from commands;
insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
select (result->>'id')::uuid,case when product='cassava' then 3000 else 4000 end,now() from commands;
savepoint ambiguous_cash;
update public.money_transfer_items set transfer_id=(select (result->>'id')::uuid from commands where product='cassava')
 where source_id=(select (result->>'id')::uuid from commands where product='rubber');
select extensions.ok((public.get_purchase_cancellation_review((result->>'id')::uuid)->>'blockReason') like '%ระบุเงินสด%',
 'a combined payment with unassigned cash is blocked') from commands where product='cassava';
rollback to ambiguous_cash;
savepoint partial_bank;
update public.money_transfer_slips set amount=1000;
update public.money_transfers set branch_paid_amount=0;
create temp table partial_cancellations as select product,public.get_purchase_cancellation_review((result->>'id')::uuid) review,
 null::jsonb request from commands;
update partial_cancellations set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'cancel partially paid bill',review->>'fingerprint');
select public.approve_rubber_bill_approval_request((request->>'requestId')::uuid) from partial_cancellations;
select extensions.is((review->>'bankPaid')::numeric,1000::numeric,product||' partial payment preserves only actual paid bank amount') from partial_cancellations;
select extensions.is((select sum(amount) from public.money_transfer_slips),3000::numeric,'unpaid portion creates no extra bank money');
rollback to partial_bank;
savepoint changed_bank_evidence;
create temp table changed_bank_requests as select product,
 public.get_purchase_cancellation_review((result->>'id')::uuid) review,null::jsonb request from commands;
update changed_bank_requests set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'bank evidence changed while awaiting approval',review->>'fingerprint');
update public.money_transfer_slips set amount=amount+100;
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L)',request->>'requestId'),
 '%เปลี่ยนหลังส่งคำขอ%',product||' a changed bank slip invalidates the pending cancellation') from changed_bank_requests;
select extensions.is((select count(*) from private.purchase_cancellations),0::bigint,
 'a stale bank preview creates no cancellation effects');
rollback to changed_bank_evidence;
create temp table bank_cancellations as select product,public.get_purchase_cancellation_review((result->>'id')::uuid) review,
 null::jsonb request,null::jsonb approved from commands;
update bank_cancellations set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'bank bill duplicate',review->>'fingerprint');
update bank_cancellations set approved=public.approve_rubber_bill_approval_request((request->>'requestId')::uuid);
select extensions.is(t.transfer_status,'advance_payment',b.product||' cancellation creates advance using actual bank amount')
from bank_cancellations b join public.money_transfers t on t.id=(b.review->>'billId')::uuid;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,
 0::numeric,'mixed transfer cash refund retains original cash expense');
select extensions.is((select sum(amount) from public.money_transfer_slips),11000::numeric,'all real bank slips retained');
select extensions.is(public.get_money_transfer_detail((review->>'billId')::uuid)->>'has_purchase_cancellation',
 'true',product||' detail exposes protected cancellation payment evidence') from bank_cancellations;
select extensions.is(item->>'has_purchase_cancellation','true',c.product||' transfer list exposes cancellation evidence for its actions')
from jsonb_array_elements(public.get_money_transfer_list('a1320000-0000-4000-8000-000000000001')->'rows') item
join bank_cancellations c on c.review->>'billId'=item->>'id';
select extensions.throws_like(format('delete from public.money_transfer_slips where transfer_id=%L',review->>'billId'),
 '%หลักฐาน%',product||' cancelled bill bank evidence cannot be deleted') from bank_cancellations;
select extensions.throws_like(format('update public.money_transfers set branch_paid_amount=0 where id=%L',review->>'billId'),
 '%เงินสดเดิม%',product||' historical cash payment cannot disappear after its refund') from bank_cancellations where product='cassava';
select extensions.throws_like(format('select public.apply_purchase_advance(%L,null,array[%L]::uuid[])',
 review->>'billId',review->>'billId'),'%เปลี่ยนแล้ว%',product||' advance requires an exact expected revision') from bank_cancellations;
update commands set payload=payload||jsonb_build_object('clientTempId','replacement-'||product,
 'idempotencyKey','replacement-'||product,'localBillNo','REPLACEMENT-'||product);
update commands set result=pg_temp.purchase_call(payload);
select extensions.is(result->>'status','synced',product||' replacement source created') from commands;
select public.apply_purchase_advance(t.id,t.revision_no,array[(c.result->>'id')::uuid])
from bank_cancellations old join commands c using(product) join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
select extensions.is(t.transfer_status,case when old.product='cassava' then 'partial' else 'paid' end,
 old.product||' advance binds selected bill without counting returned cash as payment')
from bank_cancellations old join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
savepoint replacement_correction;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','correct-replacement-'||product,'weight',75,'netWeight',75,'rubberValue',3000,'netRubberValue',3000,
 'netTotal',3000,'payableBeforeRounding',3000,'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1',
 'inWeight',75,'outWeight',0,'netWeight',75,'unitPrice',40,'totalAmount',3000,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(t.transfer_status,case when old.product='cassava' then 'paid' else 'overpaid' end,
 old.product||' correction of reused advance excludes cash already refunded')
from bank_cancellations old join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
rollback to replacement_correction;
savepoint bank_advance_supplement;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','increase-replacement-'||product,'weight',125,'netWeight',125,'rubberValue',5000,'netRubberValue',5000,
 'netTotal',5000,'payableBeforeRounding',5000,'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1',
 'inWeight',125,'outWeight',0,'netWeight',125,'unitPrice',40,'totalAmount',5000,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
select extensions.is(t.transfer_status,'partial',old.product||' reused advance remains partial when the replacement costs more')
from bank_cancellations old join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
select public.append_purchase_transfer_slip(t.id,t.revision_no,jsonb_build_object('id',gen_random_uuid(),
 'amount',case when old.product='cassava' then 2000 else 1000 end,'fee',0,'transactionDate',now(),'inputMethod','manual'))
from bank_cancellations old join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
select extensions.is(t.transfer_status,'paid',old.product||' a supplemental slip completes a reused advance')
from bank_cancellations old join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
select extensions.is((select sum(amount) from public.money_transfer_slips),15000::numeric,
 'supplementing the replacement keeps the original bank slips and pays exactly the three new bills');
select extensions.is((select count(*) from private.purchase_transfer_supplements),3::bigint,
 'each replacement receives one supplemental slip through the existing payment RPC');
rollback to bank_advance_supplement;
select extensions.throws_like(format('select public.apply_purchase_advance(%L,1,array[%L]::uuid[])',
 t.id,c.result->>'id'),'%เปลี่ยนแล้ว%',old.product||' stale credit cannot be reused')
from bank_cancellations old join commands c using(product) join public.money_transfers t on t.id=(old.review->>'billId')::uuid;
select extensions.is((public.get_purchase_cancellation_review((c.result->>'id')::uuid)->>'cashBaht')::numeric,
 0::numeric,c.product||' reused advance never refunds the historical cash again') from commands c;
create temp table second_bank_cancellation as select product,public.get_purchase_cancellation_review((result->>'id')::uuid) review,
 null::jsonb request from commands;
update second_bank_cancellation set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'cancel replacement',review->>'fingerprint');
select public.approve_rubber_bill_approval_request((request->>'requestId')::uuid) from second_bank_cancellation;
select extensions.is((select sum(cost) from public.income_expense where type='income'),1000::numeric,
 'second cancellation returns no cash beyond the original 1000');
rollback to bank_cases;

savepoint bundle_cases;
insert into public.customers(id,main_name,default_location_id,created_by_user_id,created_by_name,created_by_phone,client_temp_id,idempotency_key)
values('a1320000-0000-4000-8000-000000000007','Bundle customer','a1320000-0000-4000-8000-000000000001',
 'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002','cancel-bundle-customer','cancel-bundle-customer');
insert into public.customer_bank_accounts(customer_id,bank_name,account_name,account_number,is_primary)
values('a1320000-0000-4000-8000-000000000007','Fixture bank','Bundle customer','132-1',true);
insert into public.money_transfers(id,location_id,customer_id,customer_name,account_number,account_name,bank_name,
 net_amount_to_pay,transfer_type,transfer_method,transfer_status,sync_status,record_status,revision_no,created_by_user_id)
select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000001','a1320000-0000-4000-8000-000000000007',
 'Bundle customer','132-1','Bundle customer','Fixture bank',4000,'customer','bank','pending','synced','active',1,
 'a1320000-0000-4000-8000-000000000002' from commands;
insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Fixture customer',4000 from commands;
insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
select (result->>'id')::uuid,1000,now() from commands;
select public.create_or_update_payment_bundle('a1320000-0000-4000-8000-000000000001','customer',
 'a1320000-0000-4000-8000-000000000007','132-1');
select public.save_payment_bundle(id,revision_no,jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),
 'amount',9000,'fee',0,'transactionDate',now(),'inputMethod','manual')),false) from public.money_transfers where is_payment_bundle;
-- Simulate evidence created in an earlier transaction before the cancellation.
select set_config('app.payment_bundle_mutation','on',true);
update public.money_transfer_slips set updated_at=now()-interval '1 minute';
select set_config('app.payment_bundle_mutation','off',true);
create function pg_temp.save_current_bundle(id uuid,amount_change numeric default 0) returns jsonb language sql as $$
 select public.save_payment_bundle(t.id,t.revision_no,(select jsonb_agg(jsonb_build_object(
  'id',s.id,'amount',s.amount+$2,'fee',s.fee,'referenceNumber',s.reference_number,
  'transactionDate',s.transaction_date,'inputMethod',s.input_method,'sortOrder',s.sort_order))
  from public.money_transfer_slips s where s.transfer_id=t.id),false)
 from public.money_transfers t where t.id=$1;
$$;
create function pg_temp.cancel_now(id uuid) returns jsonb language plpgsql as $$
declare review jsonb; request jsonb;
begin
 review:=public.get_purchase_cancellation_review(id);
 request:=public.request_purchase_cancellation(id,(review->>'revisionNo')::integer,'cancel bundle source',review->>'fingerprint');
 return public.approve_rubber_bill_approval_request((request->>'requestId')::uuid);
end $$;
select pg_temp.cancel_now((result->>'id')::uuid) from commands;
select extensions.is(t.transfer_status,'advance_payment','fully cancelled bundle retains bank advance') from public.money_transfers t where t.is_payment_bundle;
select extensions.is(private.payment_bundle_summary(t.id)->>'status','advance_payment','bundle summary and filters expose the same advance status')
from public.money_transfers t where t.is_payment_bundle;
savepoint save_cancelled_bundle;
select extensions.lives_ok(format('select pg_temp.save_current_bundle(%L)',id),
 'saving unchanged cancellation evidence succeeds without rewriting historical slips')
from public.money_transfers where is_payment_bundle;
select extensions.is(transfer_status,'advance_payment','saving a cancelled bundle retains the advance status')
from public.money_transfers where is_payment_bundle;
rollback to save_cancelled_bundle;
update commands set payload=payload||jsonb_build_object('clientTempId','bundle-replacement-'||product,
 'idempotencyKey','bundle-replacement-'||product,'localBillNo','BUNDLE-REPLACEMENT-'||product);
update commands set result=pg_temp.purchase_call(payload);
select public.apply_purchase_advance(t.id,t.revision_no,(select array_agg((result->>'id')::uuid) from commands))
from public.money_transfers t where t.is_payment_bundle;
select extensions.is(t.transfer_status,'paid','bundle advance pays selected replacement bills') from public.money_transfers t where t.is_payment_bundle;
select extensions.lives_ok(format('select pg_temp.save_current_bundle(%L)',id),
 'saving a reused bundle accepts unchanged historical slips') from public.money_transfers where is_payment_bundle;
select extensions.is(transfer_status,'paid','saving a reused bundle retains cancelled-child bank credit')
from public.money_transfers where is_payment_bundle;
select extensions.is((select count(*) from public.money_transfer_slips where updated_at<>now()-interval '1 minute'),
 0::bigint,'no-op bundle saves preserve the original slip timestamps');
select extensions.throws_like(format('select pg_temp.save_current_bundle(%L,1)',id),
 '%หลักฐานโอนเดิม%', 'a real change to the historical bank amount is still blocked')
from public.money_transfers where is_payment_bundle;
select extensions.is((select sum(amount) from public.money_transfer_slips),12000::numeric,'bundle reuse keeps original paid amount');
rollback to bundle_cases;

savepoint previous_correction;
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,created_by_user_id,created_by_name,created_by_phone)
values('a1320000-0000-4000-8000-000000000003','RPT-CANCEL',current_date,1,
 'a1320000-0000-4000-8000-000000000001',clock_timestamp(),'a1320000-0000-4000-8000-000000000002','Correction manager','0891320002');
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select 'a1320000-0000-4000-8000-000000000003','a1320000-0000-4000-8000-000000000001','rubber_bill',(result->>'id')::uuid,clock_timestamp() from commands;
savepoint export_dependency;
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

select extensions.ok(public.get_purchase_cancellation_review((result->>'id')::uuid)->>'blockReason' is not null,
 product||' source with an active export cannot be cancelled, including received and onward exports') from commands;
select extensions.throws_like(format('select public.request_purchase_cancellation(%L,1,%L,%L)',
 result->>'id','cancel while exported',public.get_purchase_cancellation_review((result->>'id')::uuid)->>'fingerprint'),
 '%เที่ยวส่งออก%',product||' export dependency is enforced at submission') from commands;
select extensions.ok(exists(select 1 from jsonb_array_elements(public.get_rubber_bill_operational_feed_v2(
 'a1320000-0000-4000-8000-000000000001')->'rows') item where item->>'purchase_locked'='true'),
 'operational feed carries the locked source flag for the folded actions');
rollback to export_dependency;
update commands set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,
 'idempotencyKey','reduce-'||product,'weight',95,'netWeight',95,'rubberValue',3800,'netRubberValue',3800,
 'netTotal',3800,'payableBeforeRounding',3800,'items',jsonb_build_array(jsonb_build_object(
 'itemType','weigh','title','ชั่ง 1','inWeight',95,'outWeight',0,'netWeight',95,'unitPrice',40,'totalAmount',3800,'sequenceNo',1)));
update commands set result=pg_temp.purchase_call(payload);
update commands set result=pg_temp.purchase_call(payload,(result->>'requestId')::uuid);
create temp table corrected_cancellations as select product,public.get_purchase_cancellation_review((result->>'billId')::uuid) review,
 null::jsonb request from commands;
select extensions.is((review->>'cashBaht')::numeric,3800::numeric,product||' refund deducts the 200 already returned') from corrected_cancellations;
update corrected_cancellations set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'cancel corrected bill',review->>'fingerprint');
select public.approve_rubber_bill_approval_request((request->>'requestId')::uuid) from corrected_cancellations;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,
 0::numeric,'prior correction plus cancellation refunds exactly the original cash');
select extensions.is(jsonb_array_length(public.get_purchase_cancellation_report('a1320000-0000-4000-8000-000000000003')),
 3,'original report exposes three cancellation snapshots');
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000001',clock_timestamp())
 where entity_type='purchase_cancellation'),3::bigint,'current round owns three purchase adjustments');
select extensions.is((select sum(amount) from private.report_income_expense_period_rows('a1320000-0000-4000-8000-000000000003')),
 12000::numeric,'closed report retains original cash expense after cancellation');
select private.next_document_sequence('RPT','a1320000-0000-4000-8000-000000000001',current_date);
create temp table cancellation_adjustment_report as select public.create_report_batch('a1320000-0000-4000-8000-000000000001') result;
select extensions.is((select count(*) from public.report_items where entity_type='purchase_cancellation' and active),3::bigint,
 'report cutoff captures all three purchase adjustments');
select extensions.is((select count(*) from private.reportable_items('a1320000-0000-4000-8000-000000000001',clock_timestamp())
 where entity_type='purchase_cancellation'),0::bigint,'a purchase adjustment is never offered to a second report');
rollback to previous_correction;

savepoint rejection_cases;
savepoint pending_queue;
insert into auth.users(id,aud,role) values('a1320000-0000-4000-8000-000000000002','authenticated','authenticated');
create function pg_temp.enqueue_cancellation_race(p jsonb) returns jsonb language plpgsql as $$
declare context jsonb; command uuid:=gen_random_uuid();
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 context:=public.get_rubber_bill_command_context((p->>'locationId')::uuid,p->>'clientTempId');
 return public.submit_rubber_queue(p||jsonb_build_object('operation','update','centralQueue',true,'contractVersion',2,
   'commandId',command,'idempotencyKey',command,'expectedCommandGeneration',context->'generation',
   'expectedQueueVersion',context->'queueVersion','expectedRevisionNo',context->'revisionNo'));
end $$;
select pg_temp.enqueue_cancellation_race(payload) from commands;
select extensions.throws_like(format('select public.request_purchase_cancellation(%L,1,%L,%L)',
 result->>'id','queue race',public.get_purchase_cancellation_review((result->>'id')::uuid)->>'fingerprint'),
 '%คิวซิงก์%',product||' queued mutation must finish before cancellation is requested') from commands;
rollback to pending_queue;
update public.profiles set can_access_super_admin_features=false,can_approve_rubber_bills=true where id='a1320000-0000-4000-8000-000000000002';
select extensions.throws_like(format('select public.get_purchase_cancellation_review(%L)',result->>'id'),
 'PURCHASE_CORRECTION_FORBIDDEN%',product||' ordinary approver cannot request cancellation') from commands;
rollback to rejection_cases;
select extensions.throws_like(format('select public.request_purchase_cancellation(%L,99,%L,%L)',result->>'id','reason','stale'),
 '%เปลี่ยนแล้ว%',product||' stale preview rejected') from commands;
create temp table cancellations as select product,public.get_purchase_cancellation_review((result->>'id')::uuid) review,null::jsonb request,null::jsonb approved from commands;
select extensions.is((review->>'cashBaht')::numeric,4000::numeric,product||' cash cancellation previews actual payment') from cancellations;
update cancellations set request=public.request_purchase_cancellation((review->>'billId')::uuid,(review->>'revisionNo')::integer,'duplicate bill',review->>'fingerprint');
select extensions.is(public.request_purchase_cancellation((review->>'billId')::uuid,(review->>'revisionNo')::integer,
 'duplicate bill',review->>'fingerprint'),request,product||' retry returns the same pending cancellation') from cancellations;
select extensions.is(request->>'status','pending_approval',product||' cancellation enters existing approval inbox') from cancellations;
savepoint discard_and_resubmit;
select public.delete_rubber_bill_approval_request((request->>'requestId')::uuid) from cancellations;
select extensions.is((public.request_purchase_cancellation((review->>'billId')::uuid,(review->>'revisionNo')::integer,
 'resubmit after discarding the pending request',review->>'fingerprint')->>'status'),'pending_approval',
 product||' a discarded cancellation can be resubmitted at the same revision') from cancellations;
rollback to discard_and_resubmit;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,
 -12000::numeric,'pending cancellation keeps all original cash payments');
savepoint stale_approval;
update public.rubber_bills set revision_no=revision_no+1 where id in (select (review->>'billId')::uuid from cancellations);
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L)',request->>'requestId'),
 '%เปลี่ยนหลังส่งคำขอ%',product||' changed data stops cancellation atomically') from cancellations;
select extensions.is((select count(*) from private.purchase_cancellations),0::bigint,'stale approvals create no cancellation effects');
rollback to stale_approval;
insert into auth.users(id,aud,role) values('a1320000-0000-4000-8000-000000000002','authenticated','authenticated');
select pg_temp.purchase_approve_enqueue(c.payload,(r.request->>'requestId')::uuid) from cancellations r join commands c using(product);
select private.process_rubber_queue_batch(10,'a1320000-0000-4000-8000-000000000001');
select extensions.is((select count(*) from private.rubber_queue_jobs where result->>'status'='approved'),3::bigint,
 'actual approval worker approves all three cancellation requests');
update cancellations set approved=public.approve_rubber_bill_approval_request((request->>'requestId')::uuid);
select extensions.is(approved->>'status','approved',product||' cancellation approved') from cancellations;
select extensions.is((private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,0::numeric,'cash returns to original balance for all three products');
select extensions.is(public.approve_rubber_bill_approval_request((request->>'requestId')::uuid),approved,product||' approval retry returns durable result') from cancellations;
select extensions.is((select count(*) from private.purchase_correction_settlements),3::bigint,'retry creates no duplicate refunds');
select set_config('app.history_retention_cleanup','on',true);
delete from public.rubber_bill_approval_requests where id in (select (request->>'requestId')::uuid from cancellations);
select set_config('app.history_retention_cleanup','',true);
select extensions.is((select count(*) from public.rubber_bill_approval_requests),0::bigint,
 'temporary cancellation request history can be cleaned without removing durable evidence');
grant select on cancellations to authenticated;
set local role authenticated;
select extensions.is(public.approve_rubber_bill_approval_request((request->>'requestId')::uuid),approved,
 product||' cancellation result remains replayable by its authorized manager after history cleanup') from cancellations;
reset role;
select extensions.is((select count(*) from private.purchase_correction_settlements),3::bigint,
 'replaying a retained cancellation never creates an additional cash refund');
update public.profiles set can_access_super_admin_features=false,can_approve_rubber_bills=true
 where id='a1320000-0000-4000-8000-000000000002';
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L)',request->>'requestId'),
 'PURCHASE_CORRECTION_FORBIDDEN%',product||' a delegated approver cannot read durable cancellation results') from cancellations;
update public.profiles set can_access_super_admin_features=true,is_active=false
 where id='a1320000-0000-4000-8000-000000000002';
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L)',request->>'requestId'),
 'PURCHASE_CORRECTION_FORBIDDEN%',product||' an inactive manager cannot read durable cancellation results') from cancellations;
update public.profiles set can_access_super_admin_features=true,is_active=true,can_approve_rubber_bills=false
 where id='a1320000-0000-4000-8000-000000000002';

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

select extensions.is(public.approve_rubber_bill_approval_request((request->>'requestId')::uuid),approved,
 product||' cancellation regression still replays after its details expire') from cancellations;
select extensions.is((select count(*) from private.purchase_cancel_transfers where snapshot<>'{}'::jsonb),0::bigint,
 'unused transfer snapshots expire without losing their relation');

select extensions.finish();
rollback;
