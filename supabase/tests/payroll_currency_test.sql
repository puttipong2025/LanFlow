begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

insert into public.locations (id, name, code, is_active) values
  ('81000000-0000-4000-8000-000000000001', 'Currency Payroll Fixture A', 'PBB1', true),
  ('81000000-0000-4000-8000-000000000002', 'Currency Payroll Fixture B', 'PBB2', true);
insert into public.profiles (id, phone, name, role, is_active, can_manage_time_payroll,
  can_access_money_transfer, daily_wage) values
  ('82000000-0000-4000-8000-000000000001', '0898200001', 'Balance Manager', 'admin', true, true, true, 500),
  ('82000000-0000-4000-8000-000000000002', '0898200002', 'Balance Employee', 'user', true, false, false, 500);
insert into public.user_locations (user_id, location_id, is_primary) values
  ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001', true),
  ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000002', false),
  ('82000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000001', true);
set constraints all immediate;
select set_config('request.jwt.claim.sub', '82000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"82000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- Full source totals are still operating costs. The balance and today's cash
-- expense must independently use the branch portion, including zero.
insert into public.payroll_slips (id, profile_id, month, gross_pay, total_deductions, net_pay,
  total_days, daily_wage, status, created_by, approved_by, approved_at, expense_location_id)
values ('84000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000002',
  '2026-09', 11000, 1000, 10000, 32, 500, 'APPROVED',
  '82000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001',
  now(), '81000000-0000-4000-8000-000000000001');

update public.locations set show_kip_ui=true,kip_exchange_rate=650,kip_ui_revision=1 where id='81000000-0000-4000-8000-000000000001';
insert into private.kip_rate_history(location_id,revision,rate) values('81000000-0000-4000-8000-000000000001',1,650);
create function pg_temp.payment(b numeric,k numeric,d numeric) returns jsonb language sql as $$
 select jsonb_build_object('channel','branch_and_transfer','expenseLocationId','81000000-0000-4000-8000-000000000001','transferAmount',0,'expectedSourceAmount',10000,
 'currencyPayment',jsonb_build_object('kind','bill','mode','mixed','rate',650,'rateRevision',1,'kipRoundingStep',5000,'baht',b,'kip',k,'kipBeforeRounding',k-d,'roundingDifference',d));
$$;
select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(4000,3900000,0));
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-4000::numeric,'native THB');
select extensions.is((public.get_dashboard_overview('81000000-0000-4000-8000-000000000001',null,null,10)#>>'{summary,netCashFlow}')::numeric,-4000::numeric,'legacy overview agrees with native cash');

select extensions.is((select (r#>>'{cashEffects,expenseBaht}')::numeric from jsonb_array_elements(public.get_income_expense_operational_feed('81000000-0000-4000-8000-000000000001','latest','',null)->'rows') r where r->>'relationSourceId'='84000000-0000-4000-8000-000000000001'),4000::numeric,'operational feed THB');
select extensions.is((select (r#>>'{cashEffects,expenseKip}')::numeric from jsonb_array_elements(public.get_income_expense_operational_feed('81000000-0000-4000-8000-000000000001','latest','',null)->'rows') r where r->>'relationSourceId'='84000000-0000-4000-8000-000000000001'),3900000::numeric,'operational feed LAK');
select extensions.ok((public.decide_time_tracking_approval_with_payment('payroll_slip','84000000-0000-4000-8000-000000000001','APPROVED',null,pg_temp.payment(4000,3900000,0))->>'replayed')::boolean,'same native approval replays');
select extensions.throws_ok($q$select public.decide_time_tracking_approval_with_payment('payroll_slip','84000000-0000-4000-8000-000000000001','APPROVED',null,pg_temp.payment(3950,3935000,2500))$q$,'P0001','PAYMENT_ALREADY_DECIDED','changed native allocation is not a replay');

select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-3900000::numeric,'native LAK');
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'operatingExpenseAccumulated')::numeric,10000::numeric,'cost remains THB');
select extensions.throws_ok($q$select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(3950,3935000,2500))$q$,'P0001','PAYMENT_REVISION_CHANGED','old client cannot overwrite kip');
select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(3950,3935000,2500)||jsonb_build_object('expectedPaymentRevision',1),'audit rounding change');
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-3935000::numeric,'rounding affects actual LAK');
select extensions.is((select (old_data#>>'{currencyPayment,kip}')::numeric from public.time_tracking_audit_logs where record_id='84000000-0000-4000-8000-000000000001' and comment='audit rounding change'),3900000::numeric,'audit change retains its own prior cash');
select extensions.is((select (new_data->>'paymentRevision')::integer from public.time_tracking_audit_logs where record_id='84000000-0000-4000-8000-000000000001' and comment='audit rounding change'),2,'audit revision belongs to the correct change at the same transaction timestamp');
update public.payroll_slips set cancelled_at=clock_timestamp() where id='84000000-0000-4000-8000-000000000001';
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,0::numeric,'cancel reverses actual LAK');
update public.payroll_slips set cancelled_at=null where id='84000000-0000-4000-8000-000000000001';

select extensions.throws_ok($q$select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(4000,3900000,0)||jsonb_build_object('expectedPaymentRevision',1))$q$,'P0001','PAYMENT_REVISION_CHANGED','stale manager rejected');
select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',jsonb_build_object('channel','outside_system','expenseLocationId',null,'transferAmount',null,'expectedSourceAmount',10000,'expectedPaymentRevision',2));
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,0::numeric,'outside reverses LAK');
select extensions.is((select count(*) from public.money_transfers where payroll_slip_id='84000000-0000-4000-8000-000000000001'),0::bigint,'no bank transfer');

select extensions.throws_ok($q$select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(4000,3900001,1)||jsonb_build_object('expectedPaymentRevision',3))$q$,'P0001',null,'malformed actual kip rejected');
update public.locations set kip_exchange_rate=700,kip_ui_revision=2 where id='81000000-0000-4000-8000-000000000001';
select extensions.throws_ok($q$select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(4000,3900000,0)||jsonb_build_object('expectedPaymentRevision',3))$q$,'P0001','PAYMENT_RATE_CHANGED','rate changed before confirmation');
update public.locations set kip_exchange_rate=650,kip_ui_revision=1 where id='81000000-0000-4000-8000-000000000001';

select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001','{"channel":"branch_and_transfer","expenseLocationId":"81000000-0000-4000-8000-000000000001","transferAmount":10000,"expectedSourceAmount":10000,"expectedPaymentRevision":3}');
select extensions.is((select count(*) from public.money_transfers where payroll_slip_id='84000000-0000-4000-8000-000000000001'),1::bigint,'full bank transfer created');
select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',pg_temp.payment(4000,3900000,0)||jsonb_build_object('expectedPaymentRevision',4));
select extensions.is((select count(*) from public.money_transfers where payroll_slip_id='84000000-0000-4000-8000-000000000001'),0::bigint,'bank to mixed removes unpaid transfer');
update public.locations set show_kip_ui=true,kip_exchange_rate=700,kip_ui_revision=1 where id='81000000-0000-4000-8000-000000000002';
insert into private.kip_rate_history(location_id,revision,rate) values('81000000-0000-4000-8000-000000000002',1,700);
select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001',
jsonb_set(pg_temp.payment(4000,3900000,0)||jsonb_build_object('expectedPaymentRevision',5,'expenseLocationId','81000000-0000-4000-8000-000000000002'),'{currencyPayment}',
'{"kind":"bill","mode":"mixed","rate":700,"rateRevision":1,"kipRoundingStep":5000,"baht":4000,"kip":4200000,"kipBeforeRounding":4200000,"roundingDifference":0}'));
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,0::numeric,'moving restores original branch LAK');
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000002')->>'netCashFlowKip')::numeric,-4200000::numeric,'moving uses new branch rate');
select public.change_time_tracking_payment('payroll_slip','84000000-0000-4000-8000-000000000001','{"channel":"outside_system","expenseLocationId":null,"transferAmount":null,"expectedSourceAmount":10000,"expectedPaymentRevision":6}');

create temporary table withdrawal_receipt as
 select public.create_time_tracking_withdrawal_with_payment('82000000-0000-4000-8000-000000000002',10000,(now() at time zone 'Asia/Bangkok')::date,'currency retry',
 pg_temp.payment(4000,3900000,0)||jsonb_build_object('requestId','85000000-0000-4000-8000-000000000001'),null) receipt;
select extensions.is(public.create_time_tracking_withdrawal_with_payment('82000000-0000-4000-8000-000000000002',10000,(now() at time zone 'Asia/Bangkok')::date,'currency retry',
 pg_temp.payment(4000,3900000,0)||jsonb_build_object('requestId','85000000-0000-4000-8000-000000000001'),null),(select receipt from withdrawal_receipt),'committed create replay is identical');
select extensions.throws_ok($q$select public.create_time_tracking_withdrawal_with_payment('82000000-0000-4000-8000-000000000002',10000,(now() at time zone 'Asia/Bangkok')::date,'currency retry',
 pg_temp.payment(3950,3935000,2500)||jsonb_build_object('requestId','85000000-0000-4000-8000-000000000001'),null)$q$,'P0001','PAYMENT_REQUEST_CHANGED','same request cannot change cash split');
select extensions.is((select count(*) from public.financial_transactions where type='WITHDRAWAL' and description='currency retry'),1::bigint,'withdrawal created only once');
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-4000::numeric,'withdrawal native THB');
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-3900000::numeric,'withdrawal native LAK');




select extensions.ok((select show_kip_ui from public.get_time_payroll_payment_locations() where id='81000000-0000-4000-8000-000000000001'),'payment RPC includes branch rate');
create temporary table currency_report as select (private.create_report_batch_at('81000000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 second','82000000-0000-4000-8000-000000000001')->>'id')::uuid id;
select extensions.is((select sum(expense_baht) from private.report_native_currency_rows((select id from currency_report))),4000::numeric,'report native THB');
select extensions.is((select sum(expense_kip) from private.report_native_currency_rows((select id from currency_report))),3900000::numeric,'report native LAK');
select extensions.is((select closing_balance from public.report_batches where id=(select id from currency_report)),-4000::numeric,'saved report cash balance');



select public.request_time_tracking_withdrawal_adjustment((select (receipt->>'id')::uuid from withdrawal_receipt),10500,'81000000-0000-4000-8000-000000000001','native parent adjustment');
-- The report fixture uses a future cutoff inside this transaction. Place the
-- subsequent adjustment after that cutoff, matching separate real requests.
update public.financial_transactions set approved_at=(select cutoff_at+interval '2 seconds' from public.report_batches where id=(select id from currency_report)) where type='ADJUSTMENT' and parent_debt_id=(select (receipt->>'id')::uuid from withdrawal_receipt);
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-3900000::numeric,'baht adjustment preserves original kip payment');
select extensions.is((private.calculate_dashboard_summary('81000000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-4500::numeric,'legacy adjustment adds only baht delta');
select public.start_cash_count_session('81000000-0000-4000-8000-000000000001');
select extensions.is((select system_balance_kip from public.cash_count_sessions where location_id='81000000-0000-4000-8000-000000000001'),-3900000::numeric,'cash count captures payroll native balance');

select extensions.is((private.validate_time_payroll_payment(jsonb_set(pg_temp.payment(0,6500000,0),'{currencyPayment,mode}','"kip"'),10000)#>>'{currencyPayment,kip}')::numeric,6500000::numeric,'full kip uses source total');
select extensions.throws_ok($q$select private.validate_time_payroll_payment(pg_temp.payment(9999,0,-650),10000)$q$,'P0001','ยอดกีบหลังปัดต้องมากกว่า 0','zero rounded kip is blocked');
select extensions.is((private.validate_time_payroll_payment('{"channel":"branch_and_transfer","expenseLocationId":"81000000-0000-4000-8000-000000000001","transferAmount":0,"expectedSourceAmount":10000}',10000)->>'branchPaidAmount')::numeric,10000::numeric,'baht only needs no currency allocation');
select * from extensions.finish();
rollback;
