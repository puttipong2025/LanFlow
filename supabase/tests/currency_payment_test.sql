begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values('74100000-0000-4000-8000-000000000001','Currency fixture','KIPT',true);
insert into public.profiles(id,phone,name,role,is_active) values
 ('74100000-0000-4000-8000-000000000002','0897410002','Currency actor','admin',true),
 ('74100000-0000-4000-8000-000000000003','0897410003','Currency manager','admin',true);
update public.profiles set can_access_super_admin_features=true where id='74100000-0000-4000-8000-000000000003';
insert into public.user_locations(user_id,location_id,is_primary) values('74100000-0000-4000-8000-000000000002','74100000-0000-4000-8000-000000000001',true);
insert into public.income_expense_approval_settings(id) values(true) on conflict(id) do nothing;
update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;
update public.income_expense_approval_keywords set is_active=false;
select set_config('request.jwt.claim.sub','74100000-0000-4000-8000-000000000003',true);
select extensions.is((pg_temp.save_kip_settings('74100000-0000-4000-8000-000000000001',true,600,0)->>'revision')::integer,1,'manager saves branch rate and revision');
select extensions.throws_ok($$select pg_temp.save_kip_settings('74100000-0000-4000-8000-000000000001',true,600,0)$$,'40001',null,'stale settings cannot overwrite');
select set_config('request.jwt.claim.sub','74100000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select pg_temp.save_kip_settings('74100000-0000-4000-8000-000000000001',true,600,1)$$,'42501',null,'ordinary admin cannot set master rate');
create temp table currency_state(payload jsonb,result jsonb);
grant all on currency_state to authenticated;
insert into currency_state(payload) values(jsonb_build_object('operation','create','expectedRevisionNo',0,'clientTempId','currency-fixture',
 'idempotencyKey','create:currency-fixture:0','locationId','74100000-0000-4000-8000-000000000001','recordStatus','active',
 'localBillNo','LOCAL-KIP','txDate',(now() at time zone 'Asia/Bangkok')::date,'type','expense','title','จ่ายผสม','cost',10000,'billOption','ค่าใช้จ่าย',
 'clientRecordedAt',now(),'clientCreatedAt',now(),'currencyPayment',jsonb_build_object('kind','direct','mode','mixed','rate',600,'rateRevision',1,
 'baht',4000,'kip',3600000,'kipBeforeRounding',3600000,'roundingDifference',0)));
set local role authenticated;
update currency_state set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from currency_state),'synced','real sync creates mixed source');
select extensions.is((select (currency_payment->>'kip')::numeric from public.income_expense where client_temp_id='currency-fixture'),3600000::numeric,'source stores actual kip');
select extensions.is((select revision_no from public.income_expense where client_temp_id='currency-fixture'),1,'one source revision');
select extensions.is((select public.sync_income_expense(payload)->>'status' from currency_state),'synced','retry source returns success');
reset role;
select extensions.is((private.calculate_dashboard_summary('74100000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-4000::numeric,'dashboard uses actual baht not source cost');
select extensions.is((private.calculate_dashboard_summary('74100000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-3600000::numeric,'dashboard native kip');
select extensions.is((private.calculate_dashboard_summary('74100000-0000-4000-8000-000000000001')->>'operatingExpenseAccumulated')::numeric,10000::numeric,'ordinary source remains business expense');
select extensions.throws_ok($$select private.validate_currency_payment('{"kind":"bill","mode":"kip","rate":600.25,"rateRevision":1,"baht":0,"kip":600500,"kipBeforeRounding":600250,"roundingDifference":250}',1000,'74100000-0000-4000-8000-000000000001','expense',true,null)$$,'P0001',null,'unregistered rate cannot bypass branch settings');
set local role authenticated;
update currency_state set payload=payload||jsonb_build_object('operation','update','expectedRevisionNo',1,'idempotencyKey','update:currency-fixture:1','cost',11000);
update currency_state set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from currency_state),'failed','changed source cannot keep inconsistent payment');
reset role;
select extensions.is((select cost from public.income_expense where client_temp_id='currency-fixture'),10000::numeric,'invalid mutation did not partly change source');
select extensions.is((select (currency_payment->>'baht')::numeric from public.income_expense where client_temp_id='currency-fixture'),4000::numeric,'invalid mutation did not partly change money');
select extensions.is((private.income_expense_operational_row('74100000-0000-4000-8000-000000000001','actual',
 (select id from public.income_expense where client_temp_id='currency-fixture'),null)#>>'{cashEffects,expenseKip}')::numeric,3600000::numeric,'operational owner exposes native cash effects');
update public.income_expense_approval_settings set approval_min_amount=1,applies_to='both';
update currency_state set payload=payload||jsonb_build_object('cost',10000,'currencyPayment',jsonb_build_object('kind','direct','mode','baht','rate',600,'rateRevision',1,'baht',10000,'kip',0,'kipBeforeRounding',0,'roundingDifference',0));
set local role authenticated;
update currency_state set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from currency_state),'pending_approval','payment change uses ordinary approval: '||(select result::text from currency_state));
reset role;
select extensions.is((select (currency_payment->>'kip')::numeric from public.income_expense where client_temp_id='currency-fixture'),3600000::numeric,'pending approval keeps prior kip');
select extensions.is((select (currency_payment->>'baht')::numeric from public.income_expense where client_temp_id='currency-fixture'),4000::numeric,'pending approval keeps prior baht');
select set_config('request.jwt.claim.sub','74100000-0000-4000-8000-000000000003',true);
select pg_temp.save_kip_settings('74100000-0000-4000-8000-000000000001',true,700,1);
select extensions.is((select public.decide_income_expense_approval_request((result->>'requestId')::uuid,'approved',null)->>'status' from currency_state),'approved','ordinary manager approves complete currency payload');
select extensions.is((select (currency_payment->>'rate')::numeric from public.income_expense where client_temp_id='currency-fixture'),600::numeric,'approval keeps submitted historic rate after settings change');
select extensions.is((select (currency_payment->>'kip')::numeric from public.income_expense where client_temp_id='currency-fixture'),0::numeric,'approval changes kip with baht atomically');
select extensions.is((select (currency_payment->>'baht')::numeric from public.income_expense where client_temp_id='currency-fixture'),10000::numeric,'approval changes baht with kip atomically');
update public.income_expense_approval_settings set approval_min_amount=null;
select set_config('request.jwt.claim.sub','74100000-0000-4000-8000-000000000002',true);
update currency_state set payload=payload||jsonb_build_object('operation','create','clientTempId','currency-exchange','idempotencyKey','create:currency-exchange:0','expectedRevisionNo',0,
 'title','แลกบาทเป็นกีบ','cost',15000,'currencyPayment',jsonb_build_object('kind','exchange','mode','mixed','rate',635,'baht',15000,'kip',9525000,
 'kipBeforeRounding',9525000,'roundingDifference',0,'exchangeDirection','to_kip'));
set local role authenticated;
update currency_state set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from currency_state),'synced','exchange allows explicit transaction rate');
select extensions.is((select public.sync_income_expense(payload||jsonb_build_object('currencyPayment',payload->'currencyPayment'||'{"rate":636}'::jsonb))->>'status' from currency_state),'conflict','same command with changed rate is not a replay');
reset role;
select extensions.is((private.calculate_dashboard_summary('74100000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-25000::numeric,'exchange actual baht counted once');
select extensions.is((private.calculate_dashboard_summary('74100000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,9525000::numeric,'exchange opposite kip leg enters');
select extensions.is((private.calculate_dashboard_summary('74100000-0000-4000-8000-000000000001')->>'operatingExpenseAccumulated')::numeric,10000::numeric,'exchange excluded from operating expense');
select extensions.is((select count(*) from private.branch_bonus_source_rows where location_id='74100000-0000-4000-8000-000000000001' and label='แลกบาทเป็นกีบ'),0::bigint,'exchange excluded from bonus expense source');
select set_config('request.jwt.claim.sub','74100000-0000-4000-8000-000000000003',true);
select public.create_report_batch('74100000-0000-4000-8000-000000000001');
select extensions.is((select sum((x->>'income_kip')::numeric) from public.report_batches b cross join lateral jsonb_array_elements(public.get_report_income_expense_rows_json(b.id)) x
 where b.location_id='74100000-0000-4000-8000-000000000001'),9525000::numeric,'report has actual exchange kip in original ledger');
select extensions.is((select sum((x->>'expense_baht')::numeric) from public.report_batches b cross join lateral jsonb_array_elements(public.get_report_income_expense_rows_json(b.id)) x
 where b.location_id='74100000-0000-4000-8000-000000000001'),25000::numeric,'report actual baht shares source rows');
select public.start_cash_count_session('74100000-0000-4000-8000-000000000001');
select extensions.is((select system_balance_kip from public.cash_count_sessions where location_id='74100000-0000-4000-8000-000000000001'),9525000::numeric,'cash count captures canonical native kip balance');
select public.submit_cash_count_v3((select id from public.cash_count_sessions where location_id='74100000-0000-4000-8000-000000000001'),
 '{"1":0,"2":0,"5":0,"10":0,"20":0,"50":0,"100":0,"500":0,"1000":25,"kip_500":0,"kip_1000":0,"kip_2000":0,"kip_5000":5,"kip_10000":0,"kip_20000":0,"kip_50000":0,"kip_100000":95}',array[]::uuid[]);
select extensions.is((select actual_total_kip from public.cash_counts where location_id='74100000-0000-4000-8000-000000000001'),9525000::numeric,'cash count totals kip namespace');
select extensions.is((select actual_total from public.cash_counts where location_id='74100000-0000-4000-8000-000000000001'),25000::numeric,'kip is not accidentally summed into baht cash');
select extensions.is((select difference_total_kip from public.cash_counts where location_id='74100000-0000-4000-8000-000000000001'),0::numeric,'cash count has separate kip difference');
select * from extensions.finish();
rollback;
