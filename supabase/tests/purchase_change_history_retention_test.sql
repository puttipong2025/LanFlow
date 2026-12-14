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

create temp table correction_replays as select request_id,result from private.purchase_correction_results;
create temp table cancel_commands as select product,public.get_purchase_cancellation_review((result->>'billId')::uuid) review,
 null::jsonb request,null::jsonb result from commands;
update cancel_commands set request=public.request_purchase_cancellation((review->>'billId')::uuid,
 (review->>'revisionNo')::integer,'temporary cancellation reason',review->>'fingerprint');
update cancel_commands set result=public.approve_rubber_bill_approval_request((request->>'requestId')::uuid);
select extensions.is(result->>'status','approved',product||' cancellation fixture approved') from cancel_commands;
insert into public.history_retention_settings(singleton,retention_days) values(true,15)
 on conflict(singleton) do update set retention_days=15;
select extensions.is((select count(*) from private.purchase_correction_results where audit is not null),3::bigint,
 'recent correction details exist before expiry');
select private.cleanup_history_retention(2);
select extensions.is((select count(*) from private.purchase_correction_results where audit is not null),3::bigint,
 'worker retains unexpired details');
-- Long-lived pending requests are current work, including their full proposal.
create temp table pending_work as select pg_temp.purchase_call(payload||jsonb_build_object(
 'operation','create','clientTempId','retention-pending','idempotencyKey','retention-pending','expectedRevisionNo',0,
 'localBillNo','RET-PENDING','billDate',current_date,'rubberValue',19000,'netRubberValue',19000,
 'averagePrice',200,'netTotal',19000,'payableBeforeRounding',19000,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',95,
   'outWeight',0,'netWeight',95,'unitPrice',200,'totalAmount',19000,'sequenceNo',1)))) result from commands where product='rubber';
select extensions.is(result->>'status','pending_approval','high-price proposal remains pending') from pending_work;
update public.rubber_bill_approval_requests set requested_at=clock_timestamp()-interval '40 days'
 where id=(select (result->>'requestId')::uuid from pending_work);
create temp table pending_before as select to_jsonb(r) value from public.rubber_bill_approval_requests r
 where id=(select (result->>'requestId')::uuid from pending_work);
savepoint exact_cutoff;
update private.purchase_correction_results set created_at=private.history_retention_cutoff_date(15)::timestamp at time zone 'Asia/Bangkok';
update private.purchase_cancellations set cancelled_at=private.history_retention_cutoff_date(15)::timestamp at time zone 'Asia/Bangkok';
select extensions.is(private.compact_purchase_change_history(15,10),0::bigint,'exact Bangkok cutoff is retained');
update private.purchase_correction_results set created_at=created_at-interval '1 microsecond';
select extensions.is(private.compact_purchase_change_history(15,1),1::bigint,'one-microsecond-before cutoff expires within one-row budget');
select extensions.is((select count(*) from private.purchase_correction_results where history_purged_at is not null),1::bigint,
 'one batch cannot purge all eligible results');
rollback to exact_cutoff;
savepoint expired_review;
select set_config('app.history_retention_cleanup','on',true);
update public.rubber_bill_approval_requests set approved_at=clock_timestamp()-interval '40 days'
 where request_status='approved';
select set_config('app.history_retention_cleanup','',true);
select extensions.ok(public.get_purchase_correction_review(request_id) is null,
 'expired correction review is hidden before physical cleanup') from correction_replays;
select extensions.ok(public.get_purchase_correction_review((request->>'requestId')::uuid) is null,
 product||' expired cancellation review is hidden before physical cleanup') from cancel_commands;
rollback to expired_review;
-- Remove the requests first, as older deployments may already have done.
select set_config('app.history_retention_cleanup','on',true);
delete from public.rubber_bill_approval_requests where request_status='approved';
select set_config('app.history_retention_cleanup','',true);
update private.purchase_correction_results set created_at=clock_timestamp()-interval '40 days';
update private.purchase_cancellations set cancelled_at=clock_timestamp()-interval '40 days';
update public.history_retention_settings set retention_days=60;
select extensions.is((select eligible_count from private.history_retention_preview_rows(60)
 where group_key='purchase_change_history'),0::bigint,'increasing days protects old details that have not been purged');
select extensions.is(private.compact_purchase_change_history(60,10),0::bigint,'compactor follows the longer retention window');
update public.history_retention_settings set retention_days=15;
-- A failed cancellation compaction must roll back correction compaction too.
create function pg_temp.fail_retention() returns trigger language plpgsql as $$begin raise exception 'RETENTION_TEST_FAILURE'; end $$;
create trigger retention_test_failure before update on private.purchase_cancellations
 for each row execute function pg_temp.fail_retention();
select extensions.throws_ok($$select private.compact_purchase_change_history(15,20)$$,'P0001','RETENTION_TEST_FAILURE',
 'a failure rolls back the complete compaction statement');
select extensions.is((select count(*) from private.purchase_correction_results where audit is not null),3::bigint,
 'failed cancellation compaction does not leave corrections partially purged');
drop trigger retention_test_failure on private.purchase_cancellations;
create temp table business_before as select
 (select jsonb_agg(to_jsonb(b) order by id) from public.rubber_bills b) bills,
 (select jsonb_agg(to_jsonb(i) order by id) from public.income_expense i) money,
 private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001') dashboard,
 public.get_purchase_cancellation_report('a1320000-0000-4000-8000-000000000003') report;
select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
 where group_key='purchase_change_history'),6::bigint,'preview finds six result details without source requests');
select extensions.ok(private.history_retention_has_work(15),'orphaned result history keeps worker active');
select private.cleanup_history_retention(2) from generate_series(1,4);
select extensions.is((select count(*) from private.purchase_correction_results
 where audit is not null or before_bill is not null or after_bill is not null or actor_id is not null),0::bigint,
 'expired correction copies and actors are removed, even without source requests');
select extensions.is((select count(*) from private.purchase_cancellations
 where before_bill ? 'created_by_name' or review ? 'fingerprint'),0::bigint,
 'expired cancellation copies keep only report and cash fields');
select extensions.is((select to_jsonb(r) from public.rubber_bill_approval_requests r
 where id=(select (result->>'requestId')::uuid from pending_work)),(select value from pending_before),
 'old pending request and full payload survive the real worker unchanged');
select extensions.ok(not has_function_privilege('authenticated','private.compact_purchase_change_history(integer,integer)','execute')
 and not has_function_privilege('service_role','private.compact_purchase_change_history(integer,integer)','execute'),
 'compactor is private to the existing worker owner');
select extensions.is((select jsonb_agg(to_jsonb(b) order by id) from public.rubber_bills b),
 (select bills from business_before),'cleanup preserves business bills byte-for-byte');
select extensions.is((select jsonb_agg(to_jsonb(i) order by id) from public.income_expense i),
 (select money from business_before),'cleanup preserves actual money entries byte-for-byte');
select extensions.is(private.calculate_dashboard_summary('a1320000-0000-4000-8000-000000000001'),
 (select dashboard from business_before),'cleanup preserves calculated cash');
select extensions.is(public.get_purchase_cancellation_report('a1320000-0000-4000-8000-000000000003')->0->'bill'->'net_total',
 (select report->0->'bill'->'net_total' from business_before),'cleanup preserves original report total');
grant select on correction_replays,cancel_commands to authenticated;
set local role authenticated;
select extensions.is(public.approve_rubber_bill_approval_request(request_id),result,
 'correction replays after history cleanup') from correction_replays;
select extensions.is(public.approve_rubber_bill_approval_request((request->>'requestId')::uuid),result,
 product||' cancellation replays after history cleanup') from cancel_commands;
reset role;
update public.profiles set can_access_super_admin_features=false
 where id='a1320000-0000-4000-8000-000000000002';
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L)',request_id),
 'PURCHASE_CORRECTION_FORBIDDEN%','removed manager privilege cannot replay compacted correction') from correction_replays;
select extensions.throws_like(format('select public.approve_rubber_bill_approval_request(%L)',request->>'requestId'),
 'PURCHASE_CORRECTION_FORBIDDEN%','removed manager privilege cannot replay compacted cancellation') from cancel_commands;
update public.profiles set can_access_super_admin_features=true
 where id='a1320000-0000-4000-8000-000000000002';
select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
 where group_key='purchase_change_history'),0::bigint,'purged results are no longer counted');
select extensions.is(private.compact_purchase_change_history(365,5000),0::bigint,
 'compaction is idempotent and a longer window never restores purged details');
select extensions.ok((select bool_and(location_id is not null and result is not null) from private.purchase_correction_results),
 'minimal location and replay result remain independent of removed snapshots');
savepoint indexed_backlog;
insert into private.purchase_correction_results(request_id,bill_id,location_id,result,created_at,history_purged_at)
 select gen_random_uuid(),r.bill_id,r.location_id,r.result,clock_timestamp()-interval '40 days',clock_timestamp()
 from (select * from private.purchase_correction_results limit 1) r cross join generate_series(1,12000);
insert into private.purchase_correction_results(request_id,bill_id,location_id,result,created_at,audit)
 select gen_random_uuid(),r.bill_id,r.location_id,r.result,clock_timestamp()-interval '40 days','{"expired":true}'
 from (select * from private.purchase_correction_results limit 1) r cross join generate_series(1,100);
analyze private.purchase_correction_results;
create function pg_temp.retention_plan() returns jsonb language plpgsql as $$
declare plan jsonb;
begin
 execute 'explain (analyze,buffers,format json) select request_id from private.purchase_correction_results
 where history_purged_at is null and created_at<private.history_retention_cutoff_date(15)::timestamp at time zone ''Asia/Bangkok''
 order by created_at,request_id limit 2' into plan;
 return plan;
end $$;
select extensions.ok(((pg_temp.retention_plan()->0->'Plan'->>'Shared Hit Blocks')::integer
 +(pg_temp.retention_plan()->0->'Plan'->>'Shared Read Blocks')::integer)<=64,
 'small batch selection stays within 64 shared blocks despite 12000 already-purged results');
select extensions.is(private.compact_purchase_change_history(15,2),2::bigint,'backlog compacts only two logical results per batch');
select extensions.is((select count(*) from private.purchase_correction_results where history_purged_at is null),98::bigint,
 'backlog remains discoverable without rescanning already-purged details');
rollback to indexed_backlog;
select extensions.is((select count(*) from private.purchase_correction_results),3::bigint,
 'performance fixture rolls back without retaining synthetic result identities');
select extensions.finish();
rollback;
