begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values('74500000-0000-4000-8000-000000000001','Currency exchange fixture','KIPX',true);
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('74500000-0000-4000-8000-000000000002','0897450002','Exchange actor','admin',true,false),
 ('74500000-0000-4000-8000-000000000003','0897450003','Exchange manager','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values('74500000-0000-4000-8000-000000000002','74500000-0000-4000-8000-000000000001',true);
insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
update public.income_expense_approval_settings set approval_min_amount=1,applies_to='both',non_current_date_requires_approval=false;
update public.income_expense_approval_keywords set is_active=false;
create temp table exchange_command(payload jsonb,result jsonb);
grant all on exchange_command to authenticated;
insert into exchange_command(payload) values(jsonb_build_object('operation','create','expectedRevisionNo',0,'clientTempId','currency-exchange-rejected',
 'idempotencyKey','create:currency-exchange-rejected:0','locationId','74500000-0000-4000-8000-000000000001','recordStatus','active',
 'localBillNo','LOCAL-EXCHANGE','txDate',(now() at time zone 'Asia/Bangkok')::date,'type','income','title','แลกกีบเป็นบาท','cost',1000.42,'billOption','รายรับ',
 'clientRecordedAt',now(),'clientCreatedAt',now(),'currencyPayment',jsonb_build_object('kind','exchange','mode','mixed','rate',600,'baht',1000.42,'kip',600250,
 'kipBeforeRounding',600250,'roundingDifference',0,'exchangeDirection','to_baht')));
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000002',true);
set local role authenticated;
update exchange_command set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from exchange_command),'pending_approval','reverse exchange uses normal income approval');
reset role;
select extensions.is((select count(*) from public.income_expense where location_id='74500000-0000-4000-8000-000000000001'),0::bigint,'pending new exchange has neither cash leg');
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000003',true);
select extensions.is((select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'rejected',null)->>'status' from exchange_command),'rejected','reject complete exchange');
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,0::numeric,'rejected exchange has no kip movement');
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000002',true);
update exchange_command set payload=payload||'{"clientTempId":"currency-exchange-approved","idempotencyKey":"create:currency-exchange-approved:0"}'::jsonb;
set local role authenticated;
update exchange_command set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from exchange_command),'pending_approval','reverse exchange can be requested separately');
reset role;
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000003',true);
select extensions.is((select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'approved',null)->>'status' from exchange_command),'approved','approve reverse exchange atomically');
select set_config('app.bypass_income_expense_approval','false',true);
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,1000.42::numeric,'reverse exchange receives only actual baht');
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-600250::numeric,'reverse exchange pays exact actual kip without rounding it');
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'operatingExpenseAccumulated')::numeric,0::numeric,'exchange is not operating expense');
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000002',true);
update exchange_command set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','update:currency-exchange-approved:1','cost',1200.50,
 'currencyPayment',jsonb_build_object('kind','exchange','mode','mixed','rate',500,'baht',1200.50,'kip',600250,'kipBeforeRounding',600250,'roundingDifference',0,'exchangeDirection','to_baht'));
set local role authenticated;
update exchange_command set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from exchange_command),'pending_approval','exchange rate edit uses normal approval');
reset role;
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,1000.42::numeric,'pending exchange edit keeps prior baht');
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000003',true);
select extensions.is((select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'approved',null)->>'status' from exchange_command),'approved','approve manually edited exchange rate');
select set_config('app.bypass_income_expense_approval','false',true);
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,1200.50::numeric,'rate edit updates native baht once');
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-600250::numeric,'rate edit preserves source kip');
select extensions.is((select count(*) from public.income_expense where location_id='74500000-0000-4000-8000-000000000001'),1::bigint,'exchange edits do not add sources');
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000002',true);
update exchange_command set payload=payload||'{"operation":"delete","expectedRevisionNo":2,"recordStatus":"deleted","idempotencyKey":"delete:currency-exchange-approved:2"}'::jsonb;
set local role authenticated;
update exchange_command set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from exchange_command),'pending_approval','exchange deletion follows ordinary approval');
reset role;
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,1200.50::numeric,'pending deletion keeps complete exchange');
select set_config('request.jwt.claim.sub','74500000-0000-4000-8000-000000000003',true);
select extensions.is((select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'approved',null)->>'status' from exchange_command),'approved','exchange deletion approves once');
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,0::numeric,'approved deletion removes baht effect');
select extensions.is((private.calculate_dashboard_summary('74500000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,0::numeric,'approved deletion removes kip effect in same transaction');
select * from extensions.finish();
rollback;
