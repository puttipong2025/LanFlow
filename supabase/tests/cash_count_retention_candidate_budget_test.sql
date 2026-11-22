begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(4);

insert into public.profiles(id,phone,name,role,is_active)
values('cc590000-0000-4000-8000-000000000001','0899959001','Retention budget','admin',true);
insert into public.locations(id,name,code)
values('cc590000-0000-4000-8000-000000000011','Retention budget','CR59');
delete from private.cash_count_retention_scan;

-- Durable rows sort before the eligible round. They must not be read as
-- candidates on every bounded tick simply because the outer query lacks status.
insert into public.cash_count_sessions(id,location_id,status,cutoff_at,expires_at,ended_at,
  started_by_user_id,started_by_name,started_by_phone,system_balance)
select ('cc590000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'cc590000-0000-4000-8000-000000000011','submitted',now()-interval '400 days 30 minutes',
  now()-interval '400 days',now()-interval '400 days',
  'cc590000-0000-4000-8000-000000000001','Retention budget','0899959001',0
from generate_series(100,20100) n;
insert into public.cash_count_sessions(id,location_id,status,cutoff_at,expires_at,ended_at,
  started_by_user_id,started_by_name,started_by_phone,system_balance)
values('cc590000-0000-4000-8000-000000090000',
  'cc590000-0000-4000-8000-000000000011','cancelled',now()-interval '400 days 30 minutes',
  now()-interval '400 days',now()-interval '400 days',
  'cc590000-0000-4000-8000-000000000001','Retention budget','0899959001',0);
analyze public.cash_count_sessions;

-- Warm function plans separately so the budget measures a recurring worker
-- tick, not first-call catalog/PLpgSQL planning. No elapsed-time assertion.
select extensions.is(private.cleanup_abandoned_cash_count_rounds(15,1),1::bigint,
  'one-row warm-up deletes the first eligible round');
insert into public.cash_count_sessions(id,location_id,status,cutoff_at,expires_at,ended_at,
  started_by_user_id,started_by_name,started_by_phone,system_balance)
values('cc590000-0000-4000-8000-000000090001',
  'cc590000-0000-4000-8000-000000000011','cancelled',now()-interval '400 days 30 minutes',
  now()-interval '400 days',now()-interval '400 days',
  'cc590000-0000-4000-8000-000000000001','Retention budget','0899959001',0);
create function pg_temp.retention_candidate_plan() returns jsonb language plpgsql as $$
declare result jsonb;
begin
  execute 'explain(analyze,buffers,format json) select private.cleanup_abandoned_cash_count_rounds(15,1)'
    into result;
  return result;
end $$;
create temp table retention_candidate_plan as select pg_temp.retention_candidate_plan() result;
select extensions.ok(
  (select coalesce((result#>>'{0,Plan,Shared Hit Blocks}')::bigint,0)
    +coalesce((result#>>'{0,Plan,Shared Read Blocks}')::bigint,0)<256 from retention_candidate_plan),
  'recurring one-row batch avoids scanning 20001 durable submitted rounds');
select extensions.ok(not exists(select 1 from public.cash_count_sessions
  where id='cc590000-0000-4000-8000-000000090001'),'measured tick deletes the next eligible round');
select extensions.is((select count(*) from public.cash_count_sessions
  where location_id='cc590000-0000-4000-8000-000000000011' and status='submitted'),20001::bigint,
  'every durable submitted round survives the measured worker');
select * from extensions.finish();
rollback;
