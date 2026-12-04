begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.history_retention_settings(singleton,retention_days) values(true,15)
  on conflict(singleton) do update set retention_days=15;
insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
insert into public.locations(id,name,code) values('ec150000-0000-4000-8000-000000000001','REX retention','RR15');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
  ('ec150000-0000-4000-8000-000000000002','0899915002','Retention manager','admin',true,true),
  ('ec150000-0000-4000-8000-000000000003','0899915003','Retention payer','admin',true,false);
insert into public.user_locations(user_id,location_id,is_primary)
  values('ec150000-0000-4000-8000-000000000003','ec150000-0000-4000-8000-000000000001',true);
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,
  paid_total,rubber_value_total,average_price,work_total,expense_destination,created_by_user_id,created_by_name,created_by_phone,
  age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,current_weight,work_rate,verified_by_user_id,verified_at)
values('ec150000-0000-4000-8000-000000000004','REX-RETENTION',current_date,1,
  'ec150000-0000-4000-8000-000000000001','verified',100,1000,1000,10,50,'branch',
  'ec150000-0000-4000-8000-000000000003','Retention payer','0899915003',now(),0,0,0,90,0.5,
  'ec150000-0000-4000-8000-000000000003',now());
insert into public.rubber_export_payments(export_id,location_id,payment_status,revision,pending_at,paid_at,paid_by_user_id,paid_by_name)
values('ec150000-0000-4000-8000-000000000004','ec150000-0000-4000-8000-000000000001','paid',2,now(),now(),
  'ec150000-0000-4000-8000-000000000003','Retention payer');
create temp table rex_retention_clock as select
  private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok' cutoff;
create function pg_temp.rex_history(n integer,state text,finished timestamptz) returns uuid language plpgsql as $$
declare result uuid:=('ec150000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
begin
  insert into public.rubber_export_payment_cancel_requests(id,export_id,location_id,export_no,amount,payment_revision,
    request_status,requested_by_user_id,requested_by_name,created_at,decided_by_user_id,decided_by_name,decided_at)
  values(result,case when state='pending' then 'ec150000-0000-4000-8000-000000000004'::uuid end,
    'ec150000-0000-4000-8000-000000000001','REX-RETENTION',50,2,state,
    'ec150000-0000-4000-8000-000000000003','Retention payer',now()-interval '400 days',
    case when state<>'pending' then 'ec150000-0000-4000-8000-000000000002'::uuid end,
    case when state<>'pending' then 'Retention manager' end,finished);
  return result;
end $$;
select pg_temp.rex_history(101,'approved',cutoff-interval '1 second') from rex_retention_clock;
select pg_temp.rex_history(102,'rejected',cutoff-interval '1 second') from rex_retention_clock;
select pg_temp.rex_history(103,'approved',cutoff) from rex_retention_clock;
select pg_temp.rex_history(104,'rejected',now());
select pg_temp.rex_history(105,'pending',null);
select set_config('request.jwt.claim.sub','ec150000-0000-4000-8000-000000000002',true);
select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
  where group_key='rubber_export_payment_cancel_requests'),2::bigint,'only terminal decisions older than cutoff qualify');
select extensions.is((select oldest_date from private.history_retention_preview_rows(15)
  where group_key='rubber_export_payment_cancel_requests'),(select (cutoff at time zone 'Asia/Bangkok')::date-1 from rex_retention_clock),'oldest date uses Bangkok decision date');
select extensions.ok(private.history_retention_has_work(15),'new group is found by work detection');
select extensions.is((select eligible_count from private.history_retention_preview_rows(365)
  where group_key='rubber_export_payment_cancel_requests'),0::bigint,'age starts at decision rather than old creation');
set local role authenticated;
select extensions.is((select count(*) from public.rubber_export_payment_cancel_requests where id::text like 'ec150000%'),3::bigint,'RLS immediately hides expired terminal details but retains pending');
reset role;
select extensions.ok(not has_table_privilege('authenticated','private.rex_payment_cancel_results','SELECT'),'result identities are not client-readable');
select extensions.ok(not has_function_privilege('authenticated','private.cleanup_rex_payment_cancel_history(integer,integer)','EXECUTE'),'cleanup is private');
select extensions.ok(not has_function_privilege('service_role','private.cleanup_rex_payment_cancel_history(integer,integer)','EXECUTE'),'service client cannot call helper');
select extensions.is((select count(*) from information_schema.columns where table_schema='private' and table_name='rex_payment_cancel_results'),3::bigint,'permanent result keeps only request, branch and decision');
select extensions.throws_ok($$select private.cleanup_rex_payment_cancel_history(null,1)$$,'P0001','HISTORY_RETENTION_INVALID','invalid policy rejected');
select extensions.throws_ok($$select private.cleanup_rex_payment_cancel_history(15,0)$$,'P0001','HISTORY_RETENTION_BATCH_INVALID','invalid batch rejected');

-- A real pending decision still works, and is retained for a full window.
select extensions.is(public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000105','approved')->>'status','approved','live pending workflow still decides');
select extensions.is((select payment_status||':'||revision from public.rubber_export_payments where export_id='ec150000-0000-4000-8000-000000000004'),'pending:3','live decision changes payment exactly once');
-- Start a new real payment cycle; replaying an old cancellation must not touch it.
select set_config('request.jwt.claim.sub','ec150000-0000-4000-8000-000000000003',true);
select public.confirm_rubber_export_payment('ec150000-0000-4000-8000-000000000004',3);
select set_config('request.jwt.claim.sub','ec150000-0000-4000-8000-000000000002',true);
select pg_temp.rex_history(106,'pending',null);

create temp table rex_business_before as select
  (select jsonb_agg(to_jsonb(t)) from public.rubber_exports t) exports,
  (select jsonb_agg(to_jsonb(t)) from public.rubber_export_payments t) payments,
  (select jsonb_agg(to_jsonb(t)) from public.income_expense t) income,
  (select jsonb_agg(to_jsonb(t)) from public.report_batches t) reports,
  (select jsonb_agg(to_jsonb(t)) from public.cash_counts t) counts,
  (select jsonb_agg(to_jsonb(t)) from public.branch_bonuses t) bonuses;
savepoint retention_rollback;
do $$ begin
  assert private.cleanup_rex_payment_cancel_history(15,1)=1, 'one-item batch is bounded';
  assert (select count(*) from private.rex_payment_cancel_results)=1, 'result saved in same transaction';
end $$;
rollback to retention_rollback;
select extensions.is((select count(*) from private.rex_payment_cancel_results),0::bigint,'rollback removes the result');
select extensions.is((select count(*) from public.rubber_export_payment_cancel_requests where id in
  ('ec150000-0000-4000-8000-000000000101','ec150000-0000-4000-8000-000000000102')),2::bigint,'rollback restores details');

-- Cleanup of history is safe while a real cash count protects financial writes.
insert into public.cash_count_sessions(id,location_id,status,cutoff_at,expires_at,started_by_user_id,started_by_name,started_by_phone,system_balance)
values('ec150000-0000-4000-8000-000000000200','ec150000-0000-4000-8000-000000000001','active',now(),now()+interval '30 minutes',
  'ec150000-0000-4000-8000-000000000003','Retention payer','0899915003',0);
select extensions.throws_like($$delete from public.rubber_export_payment_cancel_requests where id='ec150000-0000-4000-8000-000000000101'$$,'CASH_COUNT_ACTIVE:%','ordinary terminal delete still uses financial guard');
create temp table rex_worker_result as select private.cleanup_history_retention(10) result;
select extensions.is((select (result#>>'{deletedCounts,rubber_export_payment_cancel_requests}')::integer from rex_worker_result),2,'shared worker cleans expired history during count');
select extensions.is((select count(*) from private.rex_payment_cancel_results),2::bigint,'both terminal results survive');
select extensions.ok(not private.history_retention_has_work(15),'pending and fresh history do not keep cleanup running');
select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
  where group_key='rubber_export_payment_cancel_requests'),0::bigint,'preview agrees after cleanup');
select extensions.is((select count(*) from public.rubber_export_payment_cancel_requests where id='ec150000-0000-4000-8000-000000000106'),1::bigint,'old pending survives shared worker');
select extensions.throws_like($$update public.rubber_export_payments set revision=revision+1 where export_id='ec150000-0000-4000-8000-000000000004'$$,'CASH_COUNT_ACTIVE:%','payment writes remain blocked during count');
select extensions.is(public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000101','approved')->>'status','approved','expired approved decision replays');
select extensions.is(public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000102','rejected')->>'status','rejected','expired rejected decision replays');
select extensions.throws_like($$select public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000101','rejected')$$,'REX_CONFLICT:%','opposing decision remains conflict');
select extensions.throws_like($$select public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000102','approved')$$,'REX_CONFLICT:%','rejected result cannot later approve');
select extensions.is(private.cleanup_rex_payment_cancel_history(15,10),0::bigint,'cleanup retry is a no-op');
select extensions.is(coalesce(current_setting('app.rex_cancel_history_cleanup',true),''),'','maintenance flag does not leak');
select set_config('request.jwt.claim.sub','ec150000-0000-4000-8000-000000000003',true);
select extensions.throws_like($$select public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000101','approved')$$,'REX_FORBIDDEN:%','payer cannot read result by replay');
select set_config('request.jwt.claim.sub','ec150000-0000-4000-8000-000000000002',true);
select extensions.throws_like($$select public.decide_rubber_export_payment_cancel('ec150000-0000-4000-8000-000000000101','bogus')$$,'REX_INVALID:%','invalid decision rejected after expiry');
update public.history_retention_settings set retention_days=365;
set local role authenticated;
select extensions.is((select count(*) from public.rubber_export_payment_cancel_requests where id in
  ('ec150000-0000-4000-8000-000000000101','ec150000-0000-4000-8000-000000000102')),0::bigint,'increased days never restores deleted details');
reset role;
select extensions.ok((select exports is not distinct from (select jsonb_agg(to_jsonb(t)) from public.rubber_exports t)
  and payments is not distinct from (select jsonb_agg(to_jsonb(t)) from public.rubber_export_payments t)
  and income is not distinct from (select jsonb_agg(to_jsonb(t)) from public.income_expense t)
  and reports is not distinct from (select jsonb_agg(to_jsonb(t)) from public.report_batches t)
  and counts is not distinct from (select jsonb_agg(to_jsonb(t)) from public.cash_counts t)
  and bonuses is not distinct from (select jsonb_agg(to_jsonb(t)) from public.branch_bonuses t)
  from rex_business_before),'all business snapshots unchanged by cleanup and replay');
select * from extensions.finish();
rollback;
