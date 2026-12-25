begin;
\ir support/branch-settings.inc
set local timezone='Asia/Bangkok';
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into auth.users(id,aud,role) values('fc170000-0000-4000-8000-000000000002','authenticated','authenticated');
insert into public.locations(id,name,code) values('fc170000-0000-4000-8000-000000000001','FSC test','FC17');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
('fc170000-0000-4000-8000-000000000002','0899170002','FSC manager','admin',true,true),
('fc170000-0000-4000-8000-000000000003','0899170003','Ordinary','admin',true,false);
insert into public.rubber_bill_approval_settings(product_type,max_price_allowance,central_price,configured_price,ungrouped_price_allowance)
values('rubber',1,19,20,1) on conflict(id,product_type) do update set max_price_allowance=1,central_price=19,configured_price=20,ungrouped_price_allowance=1;
select set_config('request.jwt.claim.sub','fc170000-0000-4000-8000-000000000002',true);
update public.rubber_bill_approval_settings set non_current_date_requires_approval=true where product_type='rubber';
create temp table fsc_test(p jsonb);
insert into fsc_test values(jsonb_build_object(
 'operation','create','formulaVersion',2,'expectedRevisionNo',0,'clientTempId','fsc-test-17',
 'idempotencyKey','create:fsc-test-17','locationId','fc170000-0000-4000-8000-000000000001',
 'billDate',current_date,'localBillNo','FSC-TEST-17','recordStatus','active','customerName','Example',
 'billType','บิลเครื่องชั่งเล็ก','deductWeight',0,'weight',1000,'netWeight',1000,
 'rubberValue',21500,'netRubberValue',21500,'averagePrice',21.5,'netTotal',21500,
 'deductionTotal',0,'payableBeforeRounding',21500,'acidPackCount',0,'priceAdjustmentTarget',0,
 'createdByUserId','fc170000-0000-4000-8000-000000000002','createdByName','FSC manager','createdByPhone','0899170002',
 'clientRecordedAt',now(),'clientCreatedAt',now(),
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',1000,'outWeight',0,'netWeight',1000,'unitPrice',21.5,'totalAmount',21500,'sequenceNo',1)),
 'purchaseFsc',jsonb_build_object('kind','fsc','contactPhone','0800000000','documents',jsonb_build_array(3,4),'sixCuts',true,'basePrice',20,'rate',1.5,'price',21.5,'settingsRevision',1,
 'notice',jsonb_build_object('headline','สมัคร','intro','เตรียมเอกสาร','documents','เอกสาร','note','ข้อ 1–2','deadline','20 ธันวาคม 2569'))));
select extensions.is(pg_temp.save_fsc_coupon_settings('fc170000-0000-4000-8000-000000000001',false,0,'choice',1.5,
 (select p#>'{purchaseFsc,notice}' from fsc_test))->>'mode','choice','manager sets branch mode');
select extensions.is((private.rubber_bill_submission_decision(p)->>'effectivePriceCap')::numeric,20::numeric,'real cap remains 20') from fsc_test;
select extensions.is(private.rubber_bill_submission_decision(p)->>'disposition','direct','exact FSC price eligible') from fsc_test;
select extensions.lives_ok($q$select private.assert_fsc_purchase(p #- '{purchaseFsc,contactPhone}') from fsc_test$q$,'old callers without a phone remain valid');
select extensions.throws_ok(format('select private.assert_fsc_purchase(jsonb_set(p,''{purchaseFsc,contactPhone}'',%L::jsonb)) from fsc_test',v::text),
 'P0001','FSC_INVALID','invalid contact phone rejected: '||v::text)
from (values ('null'::jsonb),('1234567890'::jsonb),('"123"'::jsonb),('"08000000000"'::jsonb),('"080000000a"'::jsonb),('"0800000000\n"'::jsonb)) phones(v);
select extensions.is(private.rubber_bill_submission_decision(p-'purchaseFsc')->>'disposition','approval_required','normal price still needs approval') from fsc_test;
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{purchaseFsc,documents}','[1,1]')) from fsc_test$q$,'P0001','FSC_DOCUMENTS_INVALID','duplicate documents fail');
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{items,0,unitPrice}','22')) from fsc_test$q$,'P0001','FSC_PRICE_INVALID','forged price fails');
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{purchaseFsc,settingsRevision}','0')) from fsc_test$q$,'P0001','FSC_SETTINGS_CHANGED','stale settings fail');
select extensions.is(private.rubber_bill_submission_decision(jsonb_set(p,'{billDate}',to_jsonb((current_date-1)::text)))->>'disposition','approval_required','date rule retained') from fsc_test;
create temp table fsc_queue as select public.submit_rubber_queue(p || jsonb_build_object(
 'centralQueue',true,'contractVersion',2,'commandId','fc170000-0000-4000-8000-000000000010',
 'idempotencyKey','fc170000-0000-4000-8000-000000000010','expectedCommandGeneration',0,'expectedQueueVersion',0)) result from fsc_test;
select extensions.is((select result->>'state' from fsc_queue),'queued','FSC enters existing central queue');
select extensions.is((select policy#>>'{fsc,revision}' from private.rubber_queue_jobs
 where command_id='fc170000-0000-4000-8000-000000000010'),'1','queue freezes FSC revision');
select pg_temp.save_fsc_coupon_settings('fc170000-0000-4000-8000-000000000001',false,1,'normal',2);
select private.process_rubber_queue(20);
select extensions.is((select result->>'status' from private.rubber_queue_jobs
 where command_id='fc170000-0000-4000-8000-000000000010'),'synced','accepted FSC executes after settings change');
select extensions.is((select purchase_fsc#>>'{price}' from public.rubber_bills where client_temp_id='fsc-test-17'),'21.5','bill persists original FSC price');
select extensions.is((select purchase_fsc->>'contactPhone' from public.rubber_bills where client_temp_id='fsc-test-17'),'0800000000','queue persists leading zero');
select extensions.is((select public.get_rubber_bill_cache_rows(location_id,array[id])#>>'{0,purchase_fsc,contactPhone}' from public.rubber_bills where client_temp_id='fsc-test-17'),'0800000000','cache returns contact phone');
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{purchaseFsc,contactPhone}','"0800000001"')) from fsc_test$q$,'P0001','FSC_SNAPSHOT_IMMUTABLE','saved phone is immutable');
select extensions.is((select (public.get_rubber_bill_cache_rows(location_id,array[id])#>>'{0,purchase_fsc,price}') from public.rubber_bills where client_temp_id='fsc-test-17'),'21.5','cache receipt retains FSC snapshot');
select extensions.is(public.submit_rubber_queue(p || jsonb_build_object(
 'centralQueue',true,'contractVersion',2,'commandId','fc170000-0000-4000-8000-000000000010',
 'idempotencyKey','fc170000-0000-4000-8000-000000000010','expectedCommandGeneration',0,'expectedQueueVersion',0))->>'state',
 'done','retry after settings change returns original result') from fsc_test;
select extensions.throws_ok($q$select private.assert_fsc_purchase(p||'{"clientTempId":"new-stale"}'::jsonb) from fsc_test$q$,'P0001','FSC_SETTINGS_CHANGED','new stale bill is rejected');
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{purchaseFsc,rate}','2')) from fsc_test$q$,'P0001','FSC_SNAPSHOT_IMMUTABLE','existing FSC cannot change its rate');
select extensions.ok(private.assert_fsc_purchase(p||'{"operation":"update"}'::jsonb),'existing FSC keeps its original formula after settings change') from fsc_test;
select set_config('lanflow.purchase_product','cassava',true);
select extensions.throws_ok($q$select private.assert_fsc_purchase(p) from fsc_test$q$,'P0001','FSC_INVALID','FSC cannot be used in the cassava context');
select set_config('lanflow.purchase_product','rubber',true);
update fsc_test set p=p || jsonb_build_object('operation','update','expectedRevisionNo',1,'weight',900,'netWeight',900,
 'rubberValue',19350,'netRubberValue',19350,'deductionTotal',350,'payableBeforeRounding',19000,'netTotal',19000,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',900,'outWeight',0,'netWeight',900,'unitPrice',21.5,'totalAmount',19350,'sequenceNo',1),
 jsonb_build_object('itemType','debt','title','หักเงิน','totalAmount',350,'sequenceNo',2)));
select public.submit_rubber_queue(p||jsonb_build_object(
 'centralQueue',true,'contractVersion',2,'commandId','fc170000-0000-4000-8000-000000000011',
 'idempotencyKey','fc170000-0000-4000-8000-000000000011','expectedCommandGeneration',1,'expectedQueueVersion',1)) from fsc_test;
select private.process_rubber_queue(20);
select extensions.is((select net_total from public.rubber_bills where client_temp_id='fsc-test-17'),19000::numeric,'FSC edit recomputes 900kg less 350 to 19000 without extra FSC');
select extensions.is((select purchase_fsc->>'contactPhone' from public.rubber_bills where client_temp_id='fsc-test-17'),'0800000000','edit retains phone');
select extensions.throws_ok($q$select pg_temp.save_fsc_coupon_settings('fc170000-0000-4000-8000-000000000001',true,0)$q$,'40001','BRANCH_SETTINGS_CONFLICT','CAS enforced');
select extensions.throws_ok($q$select private.assert_fsc_purchase(p || jsonb_build_object('clientTempId','bad-normal','operation','create','purchaseFsc',jsonb_set(jsonb_set(p->'purchaseFsc','{kind}','"normal"'),'{price}','"broken"'))) from fsc_test$q$,
 'P0001','FSC_INVALID','normal metadata must pass the same structural validation');
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_build_object('operation','create','locationId','fc170000-0000-4000-8000-000000000001','clientTempId','bad-legacy','purchaseFsc',jsonb_build_object('kind','legacy'))) $q$,
 'P0001','FSC_INVALID','legacy metadata cannot bypass structural validation');
select extensions.lives_ok($q$select private.assert_fsc_purchase(jsonb_build_object('operation','create','locationId','fc170000-0000-4000-8000-000000000001','clientTempId','old-null','purchaseFsc',null))$q$,
 'legacy JSON null is treated as absent metadata');
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{purchaseFsc}','null')) from fsc_test$q$,
 'P0001','FSC_SNAPSHOT_IMMUTABLE','JSON null cannot erase a saved FSC entitlement');
select extensions.is(private.assert_fsc_purchase(p || jsonb_build_object('clientTempId','valid-normal','operation','create',
 'purchaseFsc',jsonb_set(jsonb_set(p->'purchaseFsc','{kind}','"normal"'),'{documents}','[]'))),false,'valid normal metadata does not grant an FSC exemption') from fsc_test;
select extensions.throws_ok($q$select public.submit_rubber_queue(p||jsonb_build_object('operation','create','expectedRevisionNo',0,
 'clientTempId','bad-normal-public-rpc','centralQueue',true,'contractVersion',2,
 'commandId','fc170000-0000-4000-8000-000000000012','idempotencyKey','fc170000-0000-4000-8000-000000000012',
 'expectedCommandGeneration',0,'expectedQueueVersion',0,
 'purchaseFsc',jsonb_set(jsonb_set(p->'purchaseFsc','{kind}','"normal"'),'{price}','1e308'))) from fsc_test$q$,
 'P0001','FSC_INVALID','public queue RPC rejects malformed normal metadata before admission');
select pg_temp.save_fsc_coupon_settings('fc170000-0000-4000-8000-000000000001',false,2,'choice',1.5);
create temp table empty_notice_purchase as select jsonb_set(jsonb_set(p || jsonb_build_object(
 'operation','create','expectedRevisionNo',0,'clientTempId','fsc-empty-notice','idempotencyKey','fsc-empty-notice','localBillNo','FSC-EMPTY-NOTICE'),
 '{purchaseFsc,settingsRevision}','3'),'{purchaseFsc,notice}',
 '{"headline":"","intro":"","documents":"","note":"","deadline":""}') p from fsc_test;
select extensions.lives_ok($q$select private.assert_fsc_purchase(p) from empty_notice_purchase$q$,'empty notice passes FSC validation');
create temp table empty_notice_queue as select public.submit_rubber_queue(p || jsonb_build_object(
 'centralQueue',true,'contractVersion',2,'commandId','fc170000-0000-4000-8000-000000000012',
 'idempotencyKey','fc170000-0000-4000-8000-000000000012','expectedCommandGeneration',0,'expectedQueueVersion',0)) result from empty_notice_purchase;
select extensions.is((select result->>'state' from empty_notice_queue),'queued','empty notice admitted');
select public.save_receipt_spacing(20,0);
select extensions.is((select fsc_coupon_revision from public.locations where id='fc170000-0000-4000-8000-000000000001'),3,'spacing preserves FSC revision');
select private.process_rubber_queue(20);
select extensions.is((select result->>'status' from private.rubber_queue_jobs where command_id='fc170000-0000-4000-8000-000000000012'),'synced','empty notice syncs after spacing change');
select extensions.is((select purchase_fsc#>>'{notice,deadline}' from public.rubber_bills where client_temp_id='fsc-empty-notice'),'','empty deadline remains empty');
select set_config('request.jwt.claim.sub','fc170000-0000-4000-8000-000000000003',true);
select extensions.throws_ok($q$select pg_temp.save_fsc_coupon_settings('fc170000-0000-4000-8000-000000000001',true,1)$q$,'42501','BRANCH_SETTINGS_FORBIDDEN','ordinary user cannot change settings');
select extensions.throws_ok($q$select private.assert_fsc_purchase(p) from fsc_test$q$,'P0001','FSC_FORBIDDEN','unassigned branch cannot get FSC');
select * from extensions.finish();
rollback;
