begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active,show_kip_ui,kip_exchange_rate,kip_ui_revision) values
 ('74300000-0000-4000-8000-000000000001','Currency source fixture','KIPS',true,true,600,1),
 ('74300000-0000-4000-8000-000000000009','Currency foreign fixture','KIPF',true,false,null,0);
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('74300000-0000-4000-8000-000000000002','0897430002','Currency source actor','admin',true,false),
 ('74300000-0000-4000-8000-000000000003','0897430003','Currency source manager','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('74300000-0000-4000-8000-000000000002','74300000-0000-4000-8000-000000000001',true);
insert into private.kip_rate_history(location_id,revision,rate,actor_id) values
 ('74300000-0000-4000-8000-000000000001',1,600,'74300000-0000-4000-8000-000000000003');
insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;
update public.income_expense_approval_keywords set is_active=false;
insert into public.stock_products(id,name,unit,is_active) values('74300000-0000-4000-8000-000000000004','Currency stock fixture','ชิ้น',true);
insert into public.income_sale_items(id,name,stock_product_id,is_active) values('74300000-0000-4000-8000-000000000005','Currency sale fixture','74300000-0000-4000-8000-000000000004',true);
insert into public.stock_entries(id,server_bill_no,tx_date,product_id,product_name,quantity_delta,amount,location_id,tx_type,record_status,created_by_user_id,created_by_name,created_by_phone)
values('74300000-0000-4000-8000-000000000006','KIP-STOCK',current_date,'74300000-0000-4000-8000-000000000004','Currency stock fixture',100,0,'74300000-0000-4000-8000-000000000001','receive','active','74300000-0000-4000-8000-000000000002','Currency source actor','0897430002');
create temp table source_command(payload jsonb,result jsonb);
grant all on source_command to authenticated;
-- RPC requests are separate transactions in production. Restore the legacy
-- sale approval flag between calls inside this single rolled-back test.
create function pg_temp.currency_income_sync(p jsonb) returns jsonb language plpgsql as $$
declare result jsonb; previous text:=current_setting('app.bypass_income_expense_approval',true);
begin
 result:=public.sync_income_expense(p);
 perform set_config('app.bypass_income_expense_approval',coalesce(previous,'false'),true);
 return result;
end $$;
insert into source_command(payload) values(jsonb_build_object('operation','create','expectedRevisionNo',0,'clientTempId','currency-sale-source',
 'idempotencyKey','create:currency-sale-source:0','locationId','74300000-0000-4000-8000-000000000001','recordStatus','active',
 'localBillNo','LOCAL-KIP-SALE','txDate',(now() at time zone 'Asia/Bangkok')::date,'type','income','title','Sale source','cost',10000,'billOption','บิลขาย',
 'clientRecordedAt',now(),'clientCreatedAt',now(),'saleLines',jsonb_build_array(jsonb_build_object('incomeSaleItemId','74300000-0000-4000-8000-000000000005','quantity',10,'unitPrice',1000,'sequenceNo',1))));
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000002',true);
set local role authenticated;
update source_command set result=pg_temp.currency_income_sync(payload);
select extensions.is((select result->>'status' from source_command),'synced','sale source syncs before currency selection');
reset role;
select extensions.is((select sum(quantity_delta) from public.acid_stock_movements where product_id='74300000-0000-4000-8000-000000000004'),90::numeric,'sale deducts stock once');
select extensions.is((select currency_payment from public.income_expense where client_temp_id='currency-sale-source'),null::jsonb,'unselected sale keeps legacy baht');
update source_command set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','update:currency-sale-source:1','currencyPayment',
 jsonb_build_object('kind','bill','mode','mixed','rate',600,'rateRevision',1,'baht',4000,'kip',3600000,'kipBeforeRounding',3600000,'roundingDifference',0));
set local role authenticated;
update source_command set result=pg_temp.currency_income_sync(payload);
select extensions.is((select result->>'status' from source_command),'synced','sale payment updates original source');
select extensions.is((select pg_temp.currency_income_sync(payload)->>'status' from source_command),'synced','sale payment exact retry succeeds');
reset role;
select extensions.is((select sum(quantity_delta) from public.acid_stock_movements where product_id='74300000-0000-4000-8000-000000000004'),90::numeric,'payment and replay do not deduct stock again');
select extensions.is((select count(*) from public.income_expense where client_temp_id='currency-sale-source'),1::bigint,'payment does not duplicate sale income');
select extensions.is((select cost from public.income_expense where client_temp_id='currency-sale-source'),10000::numeric,'payment preserves sale business value');
update public.income_expense_approval_settings set approval_min_amount=1,applies_to='both';
update source_command set payload=jsonb_set(jsonb_set(jsonb_set(payload,'{expectedRevisionNo}','2'),'{idempotencyKey}','"update:currency-sale-source:2"'),'{saleLines,0,quantity}','12');
-- A source total change with the prior allocation must fail atomically.
set local role authenticated;
update source_command set result=pg_temp.currency_income_sync(payload);
reset role;
select extensions.ok((select result->>'status' in ('failed','pending_approval') from source_command),'source amount change is rejected or queued for approval');
select extensions.is((select cost from public.income_expense where client_temp_id='currency-sale-source'),10000::numeric,'unapproved source total remains original');
select extensions.is((select (currency_payment->>'kip')::numeric from public.income_expense where client_temp_id='currency-sale-source'),3600000::numeric,'unapproved currency amount remains original');
select extensions.is((select sum(quantity_delta) from public.acid_stock_movements where product_id='74300000-0000-4000-8000-000000000004'),90::numeric,'unapproved source edit keeps stock');

-- Branch access remains a database rule even when a payment is otherwise valid.
set local role authenticated;
select extensions.is((select pg_temp.currency_income_sync(payload||jsonb_build_object('clientTempId','foreign-currency-source','idempotencyKey','create:foreign-currency-source:0','operation','create','expectedRevisionNo',0,'locationId','74300000-0000-4000-8000-000000000009'))->>'status' from source_command),'failed','cross-branch currency command denied');
reset role;
select extensions.is((select count(*) from public.income_expense where client_temp_id='foreign-currency-source'),0::bigint,'cross-branch denial creates no source');
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000003',true);
select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'rejected','Currency invalid allocation test') from source_command where result ? 'requestId';
select extensions.is((select cost from public.income_expense where client_temp_id='currency-sale-source'),10000::numeric,'rejection keeps original sale');
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000002',true);
update source_command set payload=jsonb_set(payload||'{"idempotencyKey":"update:currency-sale-source:2-reconfirmed","cost":12000}'::jsonb,'{currencyPayment}',
 '{"kind":"bill","mode":"mixed","rate":600,"rateRevision":1,"baht":4000,"kip":4800000,"kipBeforeRounding":4800000,"roundingDifference":0}'::jsonb);
set local role authenticated;
update source_command set result=public.create_income_expense_approval_request(payload);
select extensions.is((select result->>'status' from source_command),'pending','reconfirmed sale edit enters normal approval');
reset role;
select extensions.is((select cost from public.income_expense where client_temp_id='currency-sale-source'),10000::numeric,'approval preflight keeps original sale amount');
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000003',true);
select extensions.is((select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'approved',null)->>'status' from source_command),'approved','approval accepts normalized sale and currency snapshot');
select extensions.is((select cost from public.income_expense where client_temp_id='currency-sale-source'),12000::numeric,'approved sale total changed');
select extensions.is((select (currency_payment->>'kip')::numeric from public.income_expense where client_temp_id='currency-sale-source'),4800000::numeric,'approved sale money changed with source');
select extensions.is((select sum(quantity_delta) from public.acid_stock_movements where product_id='74300000-0000-4000-8000-000000000004'),88::numeric,'approved quantity changes stock once');
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000002',true);
set local role authenticated;
select extensions.is((select pg_temp.currency_income_sync(jsonb_set(payload||jsonb_build_object('operation','create','clientTempId','currency-stock-shortage','idempotencyKey','create:currency-stock-shortage:0','expectedRevisionNo',0,'cost',100000,
 'currencyPayment',jsonb_build_object('kind','bill','mode','kip','rate',600,'rateRevision',1,'baht',0,'kip',60000000,'kipBeforeRounding',60000000,'roundingDifference',0)),
 '{saleLines,0,quantity}','100'))->>'status' from source_command),'failed','currency sale still obeys authoritative stock shortage');
reset role;
select extensions.is((select count(*) from public.income_expense where client_temp_id='currency-stock-shortage'),0::bigint,'stock shortage creates no currency source');
select extensions.is((select sum(quantity_delta) from public.acid_stock_movements where product_id='74300000-0000-4000-8000-000000000004'),88::numeric,'stock shortage changes neither stock nor payment');
-- The three purchase products retain their own source owner and daily grouping.
update public.rubber_bill_approval_settings set product_ready=true,central_price=10,configured_price=10,
 max_price_allowance=0,non_current_date_requires_approval=false;
create function pg_temp.currency_purchase_sync(p jsonb) returns jsonb language plpgsql as $$
declare result jsonb; previous text:=current_setting('request.headers',true); prior_product text:=current_setting('lanflow.purchase_product',true);
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 result:=public.sync_rubber_bill(p);
 perform set_config('lanflow.purchase_product',coalesce(prior_product,''),true);
 perform set_config('request.headers',coalesce(previous,'{}'),true);
 return result;
end $$;
create temp table purchase_command(product text,payload jsonb,result jsonb);
insert into purchase_command(product,payload)
select product,jsonb_build_object('operation','create','formulaVersion',2,'expectedRevisionNo',0,'clientTempId','currency-purchase-'||product,
 'idempotencyKey','create:currency-purchase-'||product||':0','productType',product,'locationId','74300000-0000-4000-8000-000000000001',
 'recordStatus','active','localBillNo','LOCAL-KIP-'||product,'billDate',(now() at time zone 'Asia/Bangkok')::date,
 'customerName','Currency customer','billType','บิลเครื่องชั่งเล็ก','deductWeight',0,'weight',1000,'netWeight',1000,'rubberValue',10000,
 'netRubberValue',10000,'averagePrice',10,'deductionTotal',0,'payableBeforeRounding',10000,'netTotal',10000,'acidPackCount',0,
 'configuredPriceSnapshot',10,'priceAdjustmentTarget',0,'clientRecordedAt',now(),'clientCreatedAt',now(),
 'createdByUserId','74300000-0000-4000-8000-000000000002','createdByName','Currency source actor','createdByPhone','0897430002',
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',1000,'outWeight',0,'netWeight',1000,'unitPrice',10,'totalAmount',10000,'sequenceNo',1)))
from unnest(array['rubber','cassava','dried_cassava']) product;
update purchase_command set result=pg_temp.currency_purchase_sync(payload);
select extensions.is(result->>'status','synced',product||' initial purchase saves: '||result::text) from purchase_command;
update purchase_command set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','update:currency-purchase-'||product||':1',
 'currencyPayment',jsonb_build_object('kind','bill','mode','mixed','rate',600,'rateRevision',1,'baht',4000,'kip',3600000,'kipBeforeRounding',3600000,'roundingDifference',0));
update purchase_command set result=pg_temp.currency_purchase_sync(payload);
select extensions.is(result->>'status','synced',product||' payment changes original purchase: '||result::text) from purchase_command;
select extensions.is(pg_temp.currency_purchase_sync(payload)->>'status','synced',product||' exact payment replay') from purchase_command;
select extensions.is((select count(*) from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),1::bigint,p.product||' no duplicate source') from purchase_command p;
select extensions.is((select (b.currency_payment->>'kip')::numeric from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),3600000::numeric,p.product||' native kip retained') from purchase_command p;
select extensions.is((select b.net_total from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),10000::numeric,p.product||' source value unchanged') from purchase_command p;
create temp table purchase_correction as select product,payload||jsonb_build_object('expectedRevisionNo',2,'idempotencyKey','correct-currency-'||product,
 'currencyPayment',jsonb_build_object('kind','bill','mode','baht','rate',600,'rateRevision',1,'baht',10000,'kip',0,'kipBeforeRounding',0,'roundingDifference',0)) payload,result from purchase_command;
update purchase_correction set result=pg_temp.currency_purchase_sync(payload);
select extensions.is(result->>'status','pending_approval',product||' confirmed currency correction always requires approval') from purchase_correction;
select extensions.is((select (b.currency_payment->>'kip')::numeric from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),3600000::numeric,p.product||' correction pending retains old native legs') from purchase_correction p;
create function pg_temp.currency_purchase_cancel(p jsonb,request_id uuid) returns jsonb language plpgsql as $$
declare result jsonb; previous text:=current_setting('request.headers',true); prior_product text:=current_setting('lanflow.purchase_product',true);
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 perform public.delete_rubber_bill_approval_request(request_id);
 result:=jsonb_build_object('cancelled',not exists(select 1 from public.rubber_bill_approval_requests where id=request_id and request_status='pending'));
 perform set_config('lanflow.purchase_product',coalesce(prior_product,''),true);
 perform set_config('request.headers',coalesce(previous,'{}'),true); return result;
end $$;
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000003',true);
select pg_temp.currency_purchase_cancel(payload,(result->>'requestId')::uuid) from purchase_correction;
select extensions.is((select (b.currency_payment->>'kip')::numeric from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),3600000::numeric,p.product||' cancelled correction retains original payment') from purchase_correction p;
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000002',true);
update purchase_command set payload=jsonb_set(payload||jsonb_build_object('expectedRevisionNo',2,'idempotencyKey','update:currency-purchase-'||product||':2',
 'rubberValue',12000,'netRubberValue',12000,'averagePrice',12,'payableBeforeRounding',12000,'netTotal',12000,
 'currencyPayment',jsonb_build_object('kind','bill','mode','mixed','rate',600,'rateRevision',1,'baht',4000,'kip',4800000,'kipBeforeRounding',4800000,'roundingDifference',0)),
 '{items}',jsonb_build_array(jsonb_build_object('itemType','weigh','title','ชั่ง 1','inWeight',1000,'outWeight',0,'netWeight',1000,'unitPrice',12,'totalAmount',12000,'sequenceNo',1)));
update purchase_command set result=pg_temp.currency_purchase_sync(payload);
select extensions.is(result->>'status','pending_approval',product||' price change requires approval: '||result::text) from purchase_command;
select extensions.is((select b.net_total from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),10000::numeric,p.product||' pending edit keeps source') from purchase_command p;
select extensions.is((select (b.currency_payment->>'kip')::numeric from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),3600000::numeric,p.product||' pending edit keeps both legs') from purchase_command p;
create function pg_temp.currency_purchase_approve(p jsonb,request_id uuid) returns jsonb language plpgsql as $$
declare result jsonb; previous text:=current_setting('request.headers',true); prior_product text:=current_setting('lanflow.purchase_product',true);
begin
 perform set_config('lanflow.purchase_product',p->>'productType',true);
 perform set_config('request.headers',jsonb_build_object('x-lanflow-product',p->>'productType')::text,true);
 result:=public.approve_rubber_bill_approval_request(request_id);
 perform set_config('lanflow.purchase_product',coalesce(prior_product,''),true);
 perform set_config('request.headers',coalesce(previous,'{}'),true);
 return result;
end $$;
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000003',true);
update purchase_command set result=pg_temp.currency_purchase_approve(payload,(result->>'requestId')::uuid);
select extensions.ok(result->>'status' in ('approved','synced'),product||' approval succeeds: '||result::text) from purchase_command;
select extensions.is((select b.net_total from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),12000::numeric,p.product||' approval updates source') from purchase_command p;
select extensions.is((select (b.currency_payment->>'kip')::numeric from public.rubber_bills b where b.client_temp_id='currency-purchase-'||p.product),4800000::numeric,p.product||' approval updates currency atomically') from purchase_command p;
select extensions.is((select row->>'blockReason' from jsonb_array_elements(public.get_money_transfer_sources('74300000-0000-4000-8000-000000000001','rubber_bill')->'rows') row where row->>'sourceId'=p.result->>'billId'),'KIP_PAYMENT_CONFIRMED',p.product||' cannot silently become full-THB bank transfer') from purchase_command p;
select extensions.is((private.income_expense_operational_row('74300000-0000-4000-8000-000000000001',p.product||'_daily',null,(now() at time zone 'Asia/Bangkok')::date)#>>'{cashEffects,expenseBaht}')::numeric,4000::numeric,p.product||' daily aggregate has actual THB only') from purchase_command p;
select extensions.is((private.income_expense_operational_row('74300000-0000-4000-8000-000000000001',p.product||'_daily',null,(now() at time zone 'Asia/Bangkok')::date)#>>'{cashEffects,expenseKip}')::numeric,4800000::numeric,p.product||' daily aggregate has actual kip only') from purchase_command p;
select extensions.is((private.calculate_dashboard_summary('74300000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-8000::numeric,'sale and three purchases net actual THB without adding source value');
select extensions.is((private.calculate_dashboard_summary('74300000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-9600000::numeric,'sale and three purchases net native kip once');
create temp table approved_correction as select payload||jsonb_build_object('expectedRevisionNo',3,'idempotencyKey','approved-correction-rubber',
 'currencyPayment',jsonb_build_object('kind','bill','mode','baht','rate',600,'rateRevision',1,'baht',12000,'kip',0,'kipBeforeRounding',0,'roundingDifference',0)) payload,result
 from purchase_command where product='rubber';
update approved_correction set result=pg_temp.currency_purchase_sync(payload);
select extensions.is((select result->>'status' from approved_correction),'pending_approval','manager currency correction still creates approval request: '||(select result::text from approved_correction));
select extensions.ok((select pg_temp.currency_purchase_approve(payload,(result->>'requestId')::uuid)->>'status'='approved' from approved_correction),'purchase correction approves through same request owner');
select extensions.is((select (currency_payment->>'baht')::numeric from public.rubber_bills where client_temp_id='currency-purchase-rubber'),12000::numeric,'approved correction changes baht leg');
select extensions.is((select (currency_payment->>'kip')::numeric from public.rubber_bills where client_temp_id='currency-purchase-rubber'),0::numeric,'approved correction changes kip leg atomically');
select public.create_report_batch('74300000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','74300000-0000-4000-8000-000000000002',true);
update purchase_command p set payload=payload||jsonb_build_object('expectedRevisionNo',(select revision_no from public.rubber_bills where client_temp_id='currency-purchase-'||p.product),'idempotencyKey','locked-currency-'||product);
update purchase_command set result=pg_temp.currency_purchase_sync(payload);
select extensions.ok(result->>'status' in ('failed','conflict'),product||' currency update cannot bypass report lock') from purchase_command;
select * from extensions.finish();
rollback;
