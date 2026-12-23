begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

insert into public.profiles(id, phone, name, role, is_active, can_access_super_admin_features, daily_wage) values
 ('f6230000-0000-4000-8000-000000000001','0896209901','Confirmation manager','admin',true,true,0),
 ('f6230000-0000-4000-8000-000000000002','0896209902','Confirmation employee','user',true,false,0);
insert into public.financial_transactions(id,profile_id,type,status,amount,remaining_amount,effective_date) values
 ('f6230000-0000-4000-8000-000000000003','f6230000-0000-4000-8000-000000000002','WITHDRAWAL','PENDING',130.25,0,current_date),
 ('f6230000-0000-4000-8000-000000000004','f6230000-0000-4000-8000-000000000002','DEBT','APPROVED',100.25,100.25,current_date);

set local role authenticated;
select set_config('request.jwt.claim.sub','f6230000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select public.delete_time_tracking_transaction_checked(
  'f6230000-0000-4000-8000-000000000004',
  '{"type":"DEBT","status":"APPROVED","amount":100.25,"payment_revision":0,"expense_location_id":null}')
$$,'P0001','Forbidden','an employee cannot remove an approved debt');
select extensions.is(public.delete_time_tracking_transaction_checked(
  'f6230000-0000-4000-8000-000000000003',
  '{"type":"WITHDRAWAL","status":"PENDING","amount":130.25,"payment_revision":0,"expense_location_id":null}')->>'sourceId',
  'f6230000-0000-4000-8000-000000000003','an employee can withdraw their own pending request');

select set_config('request.jwt.claim.sub','f6230000-0000-4000-8000-000000000001',true);
select extensions.throws_ok($$select public.delete_time_tracking_transaction_checked(
  'f6230000-0000-4000-8000-000000000004',
  '{"type":"DEBT","status":"APPROVED","amount":100.24,"payment_revision":0,"expense_location_id":null}')
$$,'P0001','PAYROLL_TRANSACTION_STALE','even a one-satang change requires a fresh confirmation');
select extensions.is((select amount from public.financial_transactions where id='f6230000-0000-4000-8000-000000000004'),
  100.25::numeric,'the debt remains intact');
select extensions.is(public.delete_time_tracking_transaction_checked(
  'f6230000-0000-4000-8000-000000000004',
  '{"type":"DEBT","status":"APPROVED","amount":100.25,"payment_revision":0,"expense_location_id":null}')->>'status',
  'deleted','a manager can delete the confirmed debt');
select extensions.is((select count(*) from public.financial_transactions where profile_id='f6230000-0000-4000-8000-000000000002'),
  0::bigint,'only the two confirmed deletions succeeded');
select * from extensions.finish();
rollback;
