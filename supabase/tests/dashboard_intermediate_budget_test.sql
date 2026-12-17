begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(3);
insert into auth.users(id,aud,role) values('71710000-0000-4000-8000-000000000001','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active) values
  ('71710000-0000-4000-8000-000000000001','0897171001','Dashboard budget actor','admin',true);
insert into public.locations(id,name,code,is_active) values
  ('71720000-0000-4000-8000-000000000001','Dashboard budget branch','DBUD',true);

-- Nonfinancial bill metadata must not inflate the financial intermediates.
-- Incompressible text keeps this resource regression deterministic under TOAST.
insert into public.rubber_bills(
 id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,sync_status,record_status,
 location_id,bill_no,bill_date,customer_name,bill_type,weight,rubber_value,average_price,
 deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone
)
select gen_random_uuid(),'BUD-'||i,'BUD-'||i,'BUD-'||i,'BUD-'||i,'synced','active',
 '71720000-0000-4000-8000-000000000001','BUD-'||i,(now() at time zone 'Asia/Bangkok')::date,
 (select string_agg(md5(i::text||':'||j::text),'') from generate_series(1,30) j),
 'weighing',1,10,10,0,10,'71710000-0000-4000-8000-000000000001','Budget actor','0897171001'
from generate_series(1,2000) i;
set local work_mem='1MB';
create temporary table dashboard_budget_result(summary jsonb,execution_plan jsonb);
do $$ declare result jsonb; begin
 execute 'explain(analyze,buffers,format json) select private.calculate_dashboard_summary_before_currency(''71720000-0000-4000-8000-000000000001''::uuid)' into result;
 insert into dashboard_budget_result values(
   private.calculate_dashboard_summary_before_currency('71720000-0000-4000-8000-000000000001'),result);
end $$;
select extensions.is((select (summary#>>'{purchaseToday,billCount}')::int from dashboard_budget_result),2000,
  'all branch bills remain in the daily summary');
select extensions.is((select (summary#>>'{purchaseToday,netWeight}')::numeric from dashboard_budget_result),2000::numeric,
  'narrow intermediates preserve the total financial weight');
select extensions.is((select (execution_plan#>>'{0,Plan,Temp Written Blocks}')::bigint from dashboard_budget_result),0::bigint,
  'unneeded bill metadata does not spill Dashboard intermediates to disk at a fixed memory budget');
select * from extensions.finish();
rollback;
