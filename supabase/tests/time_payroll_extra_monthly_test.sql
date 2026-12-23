begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active) values ('ae000000-0000-4000-8000-000000000001','Extra Test','EXTPAY',true);
insert into public.profiles(id,phone,name,role,is_active,can_manage_time_payroll,can_access_super_admin_features,daily_wage) values
('ae100000-0000-4000-8000-000000000001','0898800001','System','admin',true,false,true,0),
('ae100000-0000-4000-8000-000000000002','0898800002','Staff','user',true,false,false,0),
('ae100000-0000-4000-8000-000000000003','0898800003','Branch','admin',true,true,false,0);
insert into public.user_locations(user_id,location_id,is_primary)
 select id,'ae000000-0000-4000-8000-000000000001',true from public.profiles where id::text like 'ae10%';
insert into public.financial_transactions(id,profile_id,type,amount,status,remaining_amount,effective_date,approved_by,approved_at) values
('ae200000-0000-4000-8000-000000000001','ae100000-0000-4000-8000-000000000002','DEBT',500,'APPROVED',500,current_date-2,'ae100000-0000-4000-8000-000000000001',now()),
('ae200000-0000-4000-8000-000000000002','ae100000-0000-4000-8000-000000000002','WITHDRAWAL',700,'APPROVED',700,current_date-1,'ae100000-0000-4000-8000-000000000001',now());
set local role authenticated;
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000003',true);
select extensions.throws_ok($$select public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',500)$$,'P0001','Forbidden','branch wage changes denied');
select extensions.throws_ok($$select public.time_payroll_extra('list','ae100000-0000-4000-8000-000000000002','{}')$$,'P0001','Forbidden','branch extra management denied');
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000001',true);
select extensions.throws_ok($$select public.create_time_tracking_transaction(
  'ae100000-0000-4000-8000-000000000002','DEBT',10.129,current_date,'fractional satang',null,null)$$,
  'P0001','INVALID_AMOUNT','debt creation cannot silently drop fractional satang');
select extensions.throws_ok($$select public.create_time_tracking_withdrawal_with_payment(
  'ae100000-0000-4000-8000-000000000002',10.129,current_date,null,
  '{"channel":"outside_system","expenseLocationId":null,"transferAmount":null,"expectedSourceAmount":10.12}',null)$$,
  'P0001','INVALID_AMOUNT','manager withdrawal rejects fractional satang before applying a payment');
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select public.request_time_tracking_withdrawal(10.129)$$,
  'P0001','INVALID_AMOUNT','employee withdrawal rejects fractional satang');
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000001',true);
create temp table ex as select public.time_payroll_extra('list','ae100000-0000-4000-8000-000000000002','{}') j;
select extensions.is((select (j->>'balance')::numeric from ex),1200::numeric,'two source balance');
create function pg_temp.list_ex() returns jsonb language sql as $$select public.time_payroll_extra('list','ae100000-0000-4000-8000-000000000002','{}')$$;
create function pg_temp.create_ex(gross numeric,rid uuid default gen_random_uuid()) returns jsonb language sql as $$
 select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',jsonb_build_object('requestId',rid,'version',pg_temp.list_ex()->>'version','amount',gross,'payment',case when gross>(pg_temp.list_ex()->>'balance')::numeric then jsonb_build_object('channel','outside_system','expectedSourceAmount',gross-(pg_temp.list_ex()->>'balance')::numeric,'transferAmount',null,'expenseLocationId',null) end))$$;
create function pg_temp.preview_ex() returns jsonb language sql as $$select public.time_payroll_extra('preview_delete','ae100000-0000-4000-8000-000000000002',jsonb_build_object('id',pg_temp.list_ex()#>>'{items,0,id}'))$$;
create function pg_temp.delete_ex(p jsonb) returns jsonb language sql as $$select public.time_payroll_extra('delete','ae100000-0000-4000-8000-000000000002',jsonb_build_object('requestId',gen_random_uuid(),'id',p->>'id','version',p->>'version'))$$;

create temp table create_command as select jsonb_build_object('requestId',gen_random_uuid(),'amount',400,'version',j->>'version','payment',null) payload from ex;
select extensions.throws_ok($$select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',
  payload||jsonb_build_object('comment',repeat('x',501))) from create_command$$,
  'P0001','EXTRA_INVALID','reject long notes before the audit trail can truncate them');
select extensions.throws_ok($$select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',
  payload||jsonb_build_object('comment',123)) from create_command$$,
  'P0001','EXTRA_INVALID','reject non-text notes');
create temp table original as select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',payload) receipt from create_command;
select extensions.is((select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',payload) from create_command),(select receipt from original),'zero payment replay is identical');
select extensions.is((pg_temp.list_ex()->>'balance')::numeric,800::numeric,'partial offset with no payout');
select extensions.is((select remaining_amount from public.financial_transactions where id='ae200000-0000-4000-8000-000000000001'),100::numeric,'oldest source first');
select extensions.throws_ok($$select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',payload||jsonb_build_object('requestId',gen_random_uuid())) from create_command$$,'P0001','EXTRA_STALE','stale source confirmation rejected');
create temp table earlier as select pg_temp.preview_ex() j;
select extensions.is((pg_temp.create_ex(800)->>'net')::numeric,0::numeric,'exact offset');
select extensions.throws_ok($$select pg_temp.delete_ex(j) from earlier$$,'P0001','EXTRA_NOT_LATEST','newer approval invalidates open reversal');
select extensions.is((pg_temp.create_ex(300)->>'net')::numeric,300::numeric,'no debt pays full amount outside system');
create temp table deletion as select jsonb_build_object('id',j->>'id','version',j->>'version','requestId',gen_random_uuid()) cmd from (select pg_temp.preview_ex() j) d;
select extensions.is((select public.time_payroll_extra('delete','ae100000-0000-4000-8000-000000000002',cmd)->>'status' from deletion),'deleted','latest deleted');
select extensions.is((select public.time_payroll_extra('delete','ae100000-0000-4000-8000-000000000002',cmd)->>'status' from deletion),'deleted','retry does not remove next item');
select extensions.is(jsonb_array_length(pg_temp.list_ex()->'items'),2,'two remain');
select extensions.is((pg_temp.delete_ex(pg_temp.preview_ex())->>'after')::numeric,800::numeric,'restore across both sources');
select extensions.is((pg_temp.delete_ex(pg_temp.preview_ex())->>'after')::numeric,1200::numeric,'restore remaining source');

select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',jsonb_build_object('requestId',gen_random_uuid(),'amount',1500,'version',pg_temp.list_ex()->>'version','payment',jsonb_build_object('channel','branch_and_transfer','transferAmount',100,'expenseLocationId','ae000000-0000-4000-8000-000000000001','expectedSourceAmount',300))) from ex;

create temp table split as select pg_temp.preview_ex() j;
select extensions.is((select (j->>'transfer')::numeric from split),100::numeric,'transfer is 100');
select extensions.is((select (j->>'net')::numeric-(j->>'transfer')::numeric from split),200::numeric,'branch pays only 200');
select extensions.is((select (j->>'restore')::numeric from split),1200::numeric,'gross minus net is settled');
reset role;
create function pg_temp.fail_reversal() returns trigger language plpgsql as $$begin raise exception 'SIMULATED_FAILURE'; end$$;
create trigger fail_reversal before delete on public.money_transfers for each row execute function pg_temp.fail_reversal();
set local role authenticated;
select extensions.throws_ok($$select pg_temp.delete_ex(j) from split$$,'P0001','SIMULATED_FAILURE','transfer failure rolls back restoration');
select extensions.is((pg_temp.list_ex()->>'balance')::numeric,0::numeric,'rollback leaves deductions intact');
reset role;
drop trigger fail_reversal on public.money_transfers;
set local role authenticated;
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000003',true);
select extensions.throws_ok($$select public.change_time_tracking_payment('transaction',(j->>'id')::uuid,'{}',null) from split$$,'P0001','Forbidden','branch cannot change approved extra');
select extensions.throws_ok($$select pg_temp.delete_ex(j) from split$$,'P0001','Forbidden','branch cannot reverse extra');
select extensions.throws_ok($$select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',payload) from create_command$$,'P0001','Forbidden','no replay after loss of privilege');
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000001',true);
select extensions.is(public.change_time_tracking_payment('transaction',(pg_temp.list_ex()#>>'{items,0,id}')::uuid,
 '{"channel":"outside_system","expectedPaymentRevision":1,"expectedSourceAmount":300,"transferAmount":null,"expenseLocationId":null}',null)->>'status','updated','change only the payment method');
select extensions.throws_ok($$select pg_temp.delete_ex(j) from split$$,'P0001','EXTRA_STALE','a payment change invalidates the delete preview');
select extensions.is((pg_temp.delete_ex(pg_temp.preview_ex())->>'after')::numeric,1200::numeric,'change did not deduct twice');

-- Mid-month start and two consecutive months use distinct divisors.
savepoint calendar;
reset role;
insert into public.time_payroll_active_periods(profile_id,start_on,end_on,created_by,updated_by)
  values('ae100000-0000-4000-8000-000000000002','2025-12-17','2026-02-28',auth.uid(),auth.uid());
set local role authenticated;
create temp table old_basis as select public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,false) j;
select public.commit_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,
  public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,true)->>'digest',true)->>'newWage';
select extensions.throws_ok($$select public.commit_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,j->>'digest',false) from old_basis$$,'P0001','WAGE_PREVIEW_STALE','changed basis invalidates a preview');
select extensions.is(public.get_time_payroll_attendance_month('ae100000-0000-4000-8000-000000000002','2025-12')#>>'{summary,grossPay}','4838.70','15 paid days in first month across year boundary');
select extensions.is(public.get_time_payroll_attendance_month('ae100000-0000-4000-8000-000000000002','2026-01')#>>'{summary,grossPay}','10000.00','January full');
select extensions.is(public.get_time_payroll_attendance_month('ae100000-0000-4000-8000-000000000002','2026-02')#>>'{summary,grossPay}','10000.00','28-day February full');
select extensions.lives_ok($$select public.commit_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',350,
  public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',350,false)->>'digest',false)$$,'switch back to daily');
select extensions.is(public.get_time_payroll_attendance_month('ae100000-0000-4000-8000-000000000002','2026-02')#>>'{summary,grossPay}','9800.00','daily basis after switch');
rollback to calendar;
savepoint more;

-- A change made while a preview was open must not be allowed to use an old grant.
create temp table revoke_preview as select public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',8000,true) j;
reset role;
update public.profiles set can_access_super_admin_features=false, can_manage_time_payroll=true where id=auth.uid();
set local role authenticated;
select extensions.throws_ok($$select public.commit_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',8000,j->>'digest',true) from revoke_preview$$,
 'P0001','Forbidden','manager lost system rights after wage preview');
select extensions.throws_ok($$select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',payload) from create_command$$,'P0001','Forbidden','lost grant blocks retries');
reset role;
update public.profiles set can_access_super_admin_features=true where id=auth.uid();
set local role authenticated;
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',payload) from create_command$$,'P0001','Forbidden','employee cannot submit for self');
select extensions.throws_ok($$select public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,true)$$,'P0001','Forbidden','employee cannot change own wage');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select extensions.lives_ok($$select public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,true)$$,'super admin can preview');
select set_config('request.jwt.claim.sub','ae100000-0000-4000-8000-000000000001',true);
reset role;
update public.locations set show_kip_ui=true,kip_exchange_rate=650,kip_ui_revision=1 where id='ae000000-0000-4000-8000-000000000001';
insert into private.kip_rate_history(location_id,revision,rate) values('ae000000-0000-4000-8000-000000000001',1,650);
set local role authenticated;
select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',jsonb_build_object('requestId',gen_random_uuid(),'amount',1500,'version',pg_temp.list_ex()->>'version','payment',jsonb_build_object('channel','branch_and_transfer','transferAmount',0,'currencyPayment','{"kind":"bill","mode":"mixed","rate":650,"baht":100,"kip":130000,"kipBeforeRounding":130000,"roundingDifference":0,"kipRoundingStep":5000,"rateRevision":1}'::jsonb,'expenseLocationId','ae000000-0000-4000-8000-000000000001','expectedSourceAmount',300))) from ex;

select extensions.is((pg_temp.list_ex()#>>'{items,0,currency_payment,kip}')::numeric,130000::numeric,'mixed cash kip portion');
select extensions.is((pg_temp.list_ex()#>>'{items,0,currency_payment,baht}')::numeric,100::numeric,'mixed cash baht portion');
select extensions.is((pg_temp.delete_ex(pg_temp.preview_ex())->>'after')::numeric,1200::numeric,'mixed cash reversal');
select public.time_payroll_extra('create','ae100000-0000-4000-8000-000000000002',jsonb_build_object('requestId',gen_random_uuid(),'amount',1500,'version',pg_temp.list_ex()->>'version','payment',jsonb_build_object('channel','branch_and_transfer','transferAmount',100,'expenseLocationId','ae000000-0000-4000-8000-000000000001','expectedSourceAmount',300))) from ex;

reset role;
create temp table report as select (private.create_report_batch_at('ae000000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 second',auth.uid())->>'id')::uuid id;

select extensions.is((select sum(amount) from private.report_income_expense_period_rows((select id from report)) where entry_type='expense'),200::numeric,'report includes only branch cash');
select extensions.is((select closing_balance from public.report_batches where id=(select id from report)),-200::numeric,'saved report balance excludes transfer');
select extensions.throws_like($$select pg_temp.preview_ex()$$,'REPORT_LOCKED:%','approved report prevents delete');
select extensions.is((pg_temp.list_ex()->>'balance')::numeric,0::numeric,'locked deletion has no side effects');

rollback to more;
reset role;
update public.financial_transactions set effective_date='2024-02-01' where profile_id='ae100000-0000-4000-8000-000000000002';
insert into public.time_payroll_active_periods(profile_id,start_on,end_on,created_by,updated_by) values('ae100000-0000-4000-8000-000000000002','2024-02-01','2024-02-29',auth.uid(),auth.uid());
set local role authenticated;
select pg_temp.create_ex(300);
create temp table p as select public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,true) j;
select public.commit_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,(select j->>'digest' from p),true)->>'newWage';
select extensions.is((select (j#>>'{totals,newDeduction}')::numeric from p),900::numeric,'planner excludes extra');
select extensions.is(public.get_time_payroll_attendance_month('ae100000-0000-4000-8000-000000000002','2024-02')#>>'{summary,grossPay}','10000.00','29-day February pays full wage');
select extensions.is((public.get_time_payroll_user_totals('ae100000-0000-4000-8000-000000000002','2024-02')->>'usedThisMonth')::numeric,900::numeric,'open allocation excludes settled extra');
select extensions.is(public.preview_time_tracking_payroll_slip('ae100000-0000-4000-8000-000000000002','2024-02')->>'netPay','9100','preview deducts once');
select extensions.throws_ok($$select public.update_time_tracking_wage('ae100000-0000-4000-8000-000000000002',500)$$,'P0001','DEDUCTION_WAGE_LOCKED','old client cannot overwrite a monthly basis');
select extensions.ok((public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,true)->>'noOp')::boolean,'same basis is no-op');
select extensions.ok(not (public.preview_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,false)->>'noOp')::boolean,'basis change at same amount is a change');
select extensions.throws_ok($$select public.commit_time_tracking_wage_recalculation('ae100000-0000-4000-8000-000000000002',10000,false::text,false)$$,'P0001',null,'invalid digest rejected');
create temp table slip as select public.create_time_tracking_payroll_slip_with_payment('ae100000-0000-4000-8000-000000000002','2024-02',false,'{"channel":"outside_system","expectedSourceAmount":9100,"expenseLocationId":null,"transferAmount":null}',null,9100) j;

select extensions.is((select slip_data->>'monthlyWage' from public.payroll_slips where profile_id='ae100000-0000-4000-8000-000000000002'),'10000','new slip retains monthly basis');
select extensions.is((select (slip_data#>>'{outstandingAdjustments,beforeDeductions}')::numeric from public.payroll_slips where profile_id='ae100000-0000-4000-8000-000000000002'),900::numeric,'snapshot excludes the settled extra');
select extensions.throws_ok($$select public.update_time_tracking_wage('ae100000-0000-4000-8000-000000000002',500)$$,'P0001','WAGE_PREVIEW_REQUIRED','legacy update cannot overwrite even after close');
select extensions.throws_like($$select pg_temp.preview_ex()$$,'MONTH_CLOSED:2024-02:%','closed slip prevents reversal');
select public.delete_time_tracking_payroll_slip_checked(id,jsonb_build_object(
  'month',month,'status',status,'net_pay',net_pay,'payment_revision',payment_revision,'expense_location_id',expense_location_id))
from public.payroll_slips where id=(select (j->>'id')::uuid from slip);
select public.replace_time_payroll_attendance_exceptions('ae100000-0000-4000-8000-000000000002','2024-02','[{"date":"2024-02-01","status":"HALF_DAY"}]',public.get_time_payroll_attendance_month('ae100000-0000-4000-8000-000000000002','2024-02')->>'revision')->'summary';

select extensions.is(public.preview_time_tracking_payroll_slip('ae100000-0000-4000-8000-000000000002','2024-02')->>'grossPay','9827.58','half-day is rounded only on total');
select extensions.is(public.preview_time_tracking_payroll_slip('ae100000-0000-4000-8000-000000000002','2024-02')->>'netPay','8928','net rounded separately after reopen');
savepoint issue_again;
select extensions.lives_ok($$select public.create_time_tracking_payroll_slip_with_payment('ae100000-0000-4000-8000-000000000002','2024-02',false,
 '{"channel":"outside_system","expectedSourceAmount":8928,"expenseLocationId":null,"transferAmount":null}',null,8928)$$,
 'reissue the reopened period after changing attendance');
select extensions.is((select gross_pay from public.payroll_slips where profile_id='ae100000-0000-4000-8000-000000000002'),9827.58::numeric,'reissued gross matches calendar and preview');
select extensions.is((select total_deductions from public.payroll_slips where profile_id='ae100000-0000-4000-8000-000000000002'),900::numeric,'reissued slip excludes the 300 already settled');
rollback to issue_again;
select extensions.is((pg_temp.preview_ex()->>'allocated')::numeric,300::numeric,'reversal preview includes new allocation');
select extensions.is((pg_temp.delete_ex(pg_temp.preview_ex())->>'after')::numeric,0::numeric,'new allocation absorbs restored debt');
select extensions.is((public.get_time_payroll_user_totals('ae100000-0000-4000-8000-000000000002','2024-02')->>'usedThisMonth')::numeric,1200::numeric,'original amounts fully allocated');
reset role;
select extensions.ok(not has_column_privilege('authenticated','public.profiles','daily_wage','update') and not has_column_privilege('authenticated','public.profiles','monthly_wage','update'),'no direct wage writes');
select extensions.ok(not has_table_privilege('authenticated','private.payroll_extras','update') and not has_table_privilege('authenticated','private.payroll_extra_sources','insert'),'no direct extra writes');
select extensions.is(private.payroll_gross(10000,true,days,d),10000::numeric,'full month '||d) from (values
 (28,date '2025-02-01'),(29,date '2024-02-01'),(30,date '2025-04-01'),(31,date '2025-12-01'),(31,date '2026-01-01')) as months(days,d);
select extensions.is(private.payroll_gross(10000,true,14,'2025-02-01'),5000::numeric,'half a February');
select extensions.is(private.payroll_gross(0,true,31,'2025-01-01'),0::numeric,'zero monthly wage');
set constraints all immediate;
select * from extensions.finish();
rollback;
