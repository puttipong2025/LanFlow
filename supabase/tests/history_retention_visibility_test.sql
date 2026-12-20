begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
set local timezone = 'UTC';

-- Keep the worker out of this rolled-back interval between expiry and deletion.
select pg_advisory_xact_lock(hashtextextended('history-retention-cleanup', 0));
update public.history_retention_settings set retention_days = 15 where singleton;
delete from public.history_cleanup_runs;
insert into public.locations(id, name, code)
values ('63000000-0000-4000-8000-000000002331', 'Retention fixture', 'RTV1');
insert into public.profiles(id, phone, name, role, is_active, can_access_super_admin_features) values
  ('62000000-0000-4000-8000-000000002331','0896102331','Manager','admin',true,true),
  ('62000000-0000-4000-8000-000000002332','0896102332','Requester','user',true,false),
  ('62000000-0000-4000-8000-000000002333','0896102333','Other user','user',true,false);

create temporary table bounds as
select ((now() at time zone 'Asia/Bangkok')::date - 14)::timestamp at time zone 'Asia/Bangkok' as cutoff;
insert into public.branch_transfer_delete_requests(
  location_id, location_name, transfer_display_no, amount, received_at, request_status,
  requested_by_user_id, requested_by_name, requested_by_phone, decided_by_user_id, decided_at, created_at
)
select '63000000-0000-4000-8000-000000002331','Test',label,1,cutoff - interval '2 days',state,
  '62000000-0000-4000-8000-000000002332','Requester','0896102332',
  case when state <> 'pending' then '62000000-0000-4000-8000-000000002331'::uuid end,
  cutoff + delta, cutoff - interval '1 day'
from bounds cross join (values
  ('expired','approved',interval '-1 microsecond'),
  ('boundary','rejected',interval '0'),
  ('pending','pending',null::interval)
) fixtures(label,state,delta);
insert into public.history_cleanup_runs(retention_days,cutoff_date,status,started_at,completed_at)
select 15, current_date-30, 'succeeded', cutoff - interval '1 day', cutoff - interval '1 microsecond' from bounds;

set local request.jwt.claim.sub = '62000000-0000-4000-8000-000000002332';
set local role authenticated;
select extensions.is(
  (select array_agg(transfer_display_no order by transfer_display_no) from public.branch_transfer_delete_requests),
  array['boundary','pending'], 'requester sees pending and decisions since Bangkok midnight only');
set local request.jwt.claim.sub = '62000000-0000-4000-8000-000000002333';
select extensions.is((select count(*) from public.branch_transfer_delete_requests),0::bigint,
  'other users cannot see these requests');
set local request.jwt.claim.sub = '62000000-0000-4000-8000-000000002331';
select extensions.is(
  (select array_agg(transfer_display_no order by transfer_display_no) from public.branch_transfer_delete_requests
   where location_id = '63000000-0000-4000-8000-000000002331'),
  array['boundary','pending'], 'manager has the same cutoff as the requester');
select extensions.is((select count(*) from public.history_cleanup_runs),0::bigint,
  'direct reads exclude expired completed runs');
select extensions.is(public.get_history_cleanup_status()->'lastCleanup','null'::jsonb,
  'polling hides an expired latest run before physical cleanup');
select extensions.is(public.get_history_retention_overview()->'lastCleanup','null'::jsonb,
  'overview hides the same expired run');
select extensions.is(public.get_history_retention_overview(30)->'lastCleanup','null'::jsonb,
  'an unsaved longer preview cannot expose hidden history');
reset role;
select extensions.is((select count(*) from public.branch_transfer_delete_requests
  where location_id = '63000000-0000-4000-8000-000000002331'),3::bigint,
  'expired decisions still exist before the worker runs');
select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
  where group_key='cleanup_run_history'),1::bigint,'preview still counts hidden cleanup history');

insert into public.history_cleanup_runs(retention_days,cutoff_date,status,started_at,completed_at)
select 15, current_date-30, 'failed', cutoff - interval '2 days', cutoff from bounds;
set local role authenticated;
select extensions.is(public.get_history_cleanup_status()#>>'{lastCleanup,status}','failed',
  'completion exactly at Bangkok midnight stays visible despite an older start');
select extensions.is(public.get_history_retention_overview(1)#>>'{lastCleanup,status}','failed',
  'a shorter preview does not hide results still inside the saved window');
set local request.jwt.claim.sub = '62000000-0000-4000-8000-000000002332';
select extensions.is((select count(*) from public.history_cleanup_runs),0::bigint,
  'requesters cannot read manager cleanup history');
reset role;

insert into public.history_cleanup_runs(retention_days,cutoff_date,status,started_at)
select 15, current_date-30, 'running', cutoff - interval '3 days' from bounds;
set local request.jwt.claim.sub = '62000000-0000-4000-8000-000000002331';
set local role authenticated;
select extensions.is((select count(*) from public.history_cleanup_runs),2::bigint,
  'manager retains the boundary result and an old running job');
select extensions.is(public.get_history_cleanup_status()#>>'{lastCleanup,status}','running',
  'a running job takes priority over completed history even if started earlier');
select extensions.is(public.get_history_retention_overview()#>>'{lastCleanup,status}','running',
  'overview also reports active progress');
reset role;

-- Compare actual worker output with the preview, excluding the independent scheduler.
create temporary table visibility_batch as select private.cleanup_history_retention(1000) as result;
select extensions.is(
  (select array_agg(k order by k) from visibility_batch, jsonb_object_keys(result->'deletedCounts') as keys(k)),
  (select array_agg(group_key order by group_key) from private.history_retention_preview_rows(15)
   where group_key <> 'scheduler_run_history'),
  'every app group in the preview has a matching cleanup count and vice versa');
select extensions.is((select array_agg(transfer_display_no order by transfer_display_no)
  from public.branch_transfer_delete_requests where location_id = '63000000-0000-4000-8000-000000002331'),
  array['boundary','pending'], 'physical cleanup preserves the same visible requests');
select * from extensions.finish();
rollback;
