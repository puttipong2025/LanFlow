begin;
\ir support/branch-settings.inc
set local timezone='Asia/Bangkok';
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values('cf200000-0000-4000-8000-000000000001','Kip rounding','KR20',true);
insert into auth.users(id,aud,role) values('cf200000-0000-4000-8000-000000000002','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('cf200000-0000-4000-8000-000000000002','0899200002','Kip manager','admin',true,true);
select set_config('request.jwt.claim.sub','cf200000-0000-4000-8000-000000000002',true);
select pg_temp.save_kip_settings('cf200000-0000-4000-8000-000000000001',true,700,0);
create temp table kip_payment(p jsonb);
insert into kip_payment values('{"kind":"bill","mode":"kip","baht":0,"kip":3500000,"rate":700,"rateRevision":1,"kipBeforeRounding":3499300,"roundingDifference":700,"kipRoundingStep":5000}');
select extensions.is((private.validate_purchase_currency_payment(p,4999,'cf200000-0000-4000-8000-000000000001','expense',true,null,true)->>'kip')::numeric,3500000::numeric,'new purchase rounds 5000') from kip_payment;
select extensions.throws_ok($q$select private.validate_purchase_currency_payment(p,4999,'cf200000-0000-4000-8000-000000000001','income',true,null,false) from kip_payment$q$,'P0001',null,'sale cannot claim purchase rounding');
select extensions.throws_ok($q$select private.validate_purchase_currency_payment(p,4999,'cf200000-0000-4000-8000-000000000001','expense',false,null,false) from kip_payment$q$,'P0001',null,'direct entries cannot claim purchase rounding');
select extensions.throws_ok($q$select private.validate_purchase_currency_payment(jsonb_set(p,'{kip}','3499500'),4999,'cf200000-0000-4000-8000-000000000001','expense',true,null,true) from kip_payment$q$,'P0001',null,'wrong actual amount rejected');
select extensions.throws_ok($q$select private.validate_purchase_currency_payment(jsonb_set(p,'{roundingDifference}','0'),4999,'cf200000-0000-4000-8000-000000000001','expense',true,null,true) from kip_payment$q$,'P0001',null,'wrong difference rejected');
select extensions.throws_ok(format($q$select private.validate_purchase_currency_payment(jsonb_set(p,'{kipRoundingStep}',%L::jsonb),4999,'cf200000-0000-4000-8000-000000000001','expense',true,null,true) from kip_payment$q$,v),'P0001',null,'invalid marker rejected')
from (values ('null'::jsonb),('"5000"'::jsonb),('500'::jsonb)) markers(v);
select extensions.throws_ok($q$select private.validate_purchase_currency_payment(p,1,'cf200000-0000-4000-8000-000000000001','expense',true,null,true) from kip_payment$q$,'P0001','ยอดกีบหลังปัดต้องมากกว่า 0','zero rounded amount rejected');
select extensions.throws_ok($q$select private.validate_purchase_currency_payment(p,4999,'cf200000-0000-4000-8000-000000000003','expense',true,null,true) from kip_payment$q$,'P0001',null,'another branch cannot use the rate');
select extensions.is((private.validate_purchase_currency_payment((p-'kipRoundingStep')||'{"kip":3499500,"roundingDifference":200}',4999,'cf200000-0000-4000-8000-000000000001','expense',true,null,true)->>'kip')::numeric,3499500::numeric,'legacy command remains 500') from kip_payment;
select extensions.throws_ok($q$select private.validate_purchase_currency_payment((p-'kipRoundingStep')||'{"kip":3499500,"roundingDifference":200}',4999,'cf200000-0000-4000-8000-000000000001','expense',true,p,true) from kip_payment$q$,'P0001',null,'new stored receipt cannot silently downgrade') ;
-- Compare SQL half-up with the TS acceptance vectors, using a local rate snapshot.
insert into private.kip_rate_history(location_id,revision,rate) values('cf200000-0000-4000-8000-000000000001',99,1);
select extensions.is((private.validate_purchase_currency_payment(jsonb_build_object('kind','bill','mode','kip','baht',0,'rate',1,'rateRevision',99,'kipRoundingStep',5000,'kip',expected,'kipBeforeRounding',before_k,'roundingDifference',expected-before_k),before_k,'cf200000-0000-4000-8000-000000000001','expense',true,null,true)->>'kip')::numeric,expected,'half-up vector '||before_k)
from (values(2500::numeric,5000::numeric),(5000,5000),(7499,5000),(7500,10000)) vectors(before_k,expected);
-- Exercise the real source RPC, its write trigger, cache, replay and approval.
insert into public.rubber_bill_approval_settings(product_type,central_price,configured_price,max_price_allowance,ungrouped_price_allowance,non_current_date_requires_approval)
values('rubber',50,50,0,0,false) on conflict(id,product_type) do update set central_price=50,configured_price=50,ungrouped_price_allowance=0,non_current_date_requires_approval=false;
create temp table kip_source(p jsonb,result jsonb);
insert into kip_source(p) select jsonb_build_object('operation','create','formulaVersion',2,'expectedRevisionNo',0,
 'clientTempId','kip-rounding-20','idempotencyKey','create:kip-rounding-20','locationId','cf200000-0000-4000-8000-000000000001',
 'billDate',current_date,'localBillNo','KIP-20','recordStatus','active','customerName','Kip example','billType','บิลเครื่องชั่งเล็ก',
 'deductWeight',0,'weight',123.45,'netWeight',123.45,'rubberValue',4999,'netRubberValue',4999,'averagePrice',40.49,'netTotal',4999,
 'deductionTotal',0,'payableBeforeRounding',4999,'acidPackCount',0,'priceAdjustmentTarget',0,
 'createdByUserId','cf200000-0000-4000-8000-000000000002','createdByName','Kip manager','createdByPhone','0899200002',
 'clientRecordedAt',now(),'clientCreatedAt',now(),'currencyPayment',p,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',123.45,'outWeight',0,'netWeight',123.45,'unitPrice',40.5,'totalAmount',4999,'sequenceNo',1))) from kip_payment;
update kip_source set result=public.sync_rubber_bill(p);
select extensions.is(result->>'status','synced','real purchase stores new rounded payment') from kip_source;
select extensions.is((select net_total from public.rubber_bills where client_temp_id='kip-rounding-20'),4999::numeric,'source baht stays unchanged');
select extensions.is((select average_price from public.rubber_bills where client_temp_id='kip-rounding-20'),40.49::numeric,'average stays unchanged');
select extensions.is((select i.price from public.rubber_bill_items i join public.rubber_bills b on b.id=i.bill_id where b.client_temp_id='kip-rounding-20' and i.item_type='weigh'),40.5::numeric,'row price stays unchanged');
select extensions.is((select currency_payment->>'kipRoundingStep' from public.rubber_bills where client_temp_id='kip-rounding-20'),'5000','marker persists');
select extensions.is((public.sync_rubber_bill(p)->>'status'),'synced','same command replay succeeds') from kip_source;
select extensions.is((select revision_no from public.rubber_bills where client_temp_id='kip-rounding-20'),1,'replay does not add revision');
update kip_source set p=p||jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','update:kip-rounding-20','currencyPayment',jsonb_build_object('kind','bill','mode','mixed','rate',700,'rateRevision',1,'baht',1,'kip',3500000,'kipBeforeRounding',3498600,'roundingDifference',1400,'kipRoundingStep',5000));
update kip_source set result=public.sync_rubber_bill(p);
select extensions.is(result->>'status','pending_approval','currency correction still requires approval') from kip_source;
select extensions.is((select (currency_payment->>'baht')::numeric from public.rubber_bills where client_temp_id='kip-rounding-20'),0::numeric,'pending request keeps actual cash unchanged');
select extensions.is((select (proposed_payload#>>'{currencyPayment,kipRoundingStep}') from public.rubber_bill_approval_requests where client_temp_id='kip-rounding-20'),'5000','approval retains marker');
select extensions.ok(not has_function_privilege('authenticated','private.validate_purchase_currency_payment(jsonb,numeric,uuid,text,boolean,jsonb,boolean)','execute'),'validator is not directly executable by client');
select pg_temp.save_kip_settings('cf200000-0000-4000-8000-000000000001',true,800,1);
select extensions.is((public.approve_rubber_bill_approval_request((result->>'requestId')::uuid)->>'status'),'approved','approval succeeds after branch rate changes') from kip_source;
select extensions.is((select (currency_payment->>'rate')::numeric from public.rubber_bills where client_temp_id='kip-rounding-20'),700::numeric,'approved correction retains historic rate');
select extensions.is((select (currency_payment->>'baht')::numeric from public.rubber_bills where client_temp_id='kip-rounding-20'),1::numeric,'approval changes actual baht exactly once');
select extensions.is((select net_total from public.rubber_bills where client_temp_id='kip-rounding-20'),4999::numeric,'approval does not change source value');
-- FSC admission still validates the exact formula while its cash result rounds.
select pg_temp.seed_branch_policy('cf200000-0000-4000-8000-000000000001','fscSettings','{"mode":"choice","rate":1.5}'::jsonb);
create temp table kip_fsc as select p||jsonb_build_object('operation','create','expectedRevisionNo',0,'clientTempId','kip-fsc-20','localBillNo','KIP-FSC-20','idempotencyKey','create:kip-fsc-20',
 'weight',100,'netWeight',100,'rubberValue',5150,'netRubberValue',5150,'averagePrice',51.5,'netTotal',5150,'payableBeforeRounding',5150,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','FSC','inWeight',100,'outWeight',0,'netWeight',100,'unitPrice',51.5,'totalAmount',5150,'sequenceNo',1)),
 'purchaseFsc',jsonb_build_object('kind','fsc','documents',jsonb_build_array(1,2),'sixCuts',true,'basePrice',50,'rate',1.5,'price',51.5,'settingsRevision',(select fsc_coupon_revision from public.locations where id='cf200000-0000-4000-8000-000000000001'),
 'notice',jsonb_build_object('headline','FSC','intro','FSC','documents','FSC','note','FSC','deadline','FSC')),
 'currencyPayment',jsonb_build_object('kind','bill','mode','kip','rate',800,'rateRevision',2,'baht',0,'kip',4120000,'kipBeforeRounding',4120000,'roundingDifference',0,'kipRoundingStep',5000)) p from kip_source;
select extensions.ok(private.assert_fsc_purchase(p),'FSC formula still validates with a purchase cash marker') from kip_fsc;
select extensions.throws_ok($q$select private.assert_fsc_purchase(jsonb_set(p,'{items,0,unitPrice}','51.49')) from kip_fsc$q$,'P0001','FSC_PRICE_INVALID','rounding does not allow changing FSC prices');
select extensions.is(public.sync_rubber_bill(p)->>'status','synced','FSC payment uses existing source owner') from kip_fsc;
select extensions.is((select purchase_fsc->>'price' from public.rubber_bills where client_temp_id='kip-fsc-20'),'51.5','FSC price snapshot is unchanged');
select extensions.is((private.calculate_dashboard_summary('cf200000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-7620000::numeric,'dashboard deducts the two actual kip cash legs exactly once');
select extensions.is((private.calculate_dashboard_summary('cf200000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-1::numeric,'dashboard keeps actual baht distinct from bill value');
select public.start_cash_count_session('cf200000-0000-4000-8000-000000000001');
select extensions.is((select system_balance_kip from public.cash_count_sessions where location_id='cf200000-0000-4000-8000-000000000001'),-7620000::numeric,'cash count uses the same actual kip balance');
select * from extensions.finish();
rollback;
