begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(17);
select pg_advisory_xact_lock(hashtextextended('history-retention-cleanup', 0));
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values ('64000000-0000-4000-8000-000000003123','0896403123','Retention manager','admin',true,true),
       ('64000000-0000-4000-8000-000000003124','0896403124','Other admin','admin',true,false);
select extensions.ok(not has_table_privilege('authenticated','private.history_cleanup_joined_requests',
  'SELECT,INSERT,UPDATE,DELETE'), 'signed-in clients cannot read or modify joined requests');
select extensions.ok(not has_table_privilege('anon','private.history_cleanup_joined_requests',
  'SELECT,INSERT,UPDATE,DELETE'), 'anonymous clients cannot access joined requests');

set local request.jwt.claim.sub='64000000-0000-4000-8000-000000003123';
set local role authenticated;
create temp table fixture as select updated_at as version, private.history_retention_cutoff_date() as cutoff,
  gen_random_uuid() as first_id, gen_random_uuid() as joined_id, gen_random_uuid() as failed_id
  from public.history_retention_settings where singleton;
create temp table receipt as select public.request_history_retention_cleanup(first_id,version,cutoff) as data from fixture;
select extensions.throws_like($q$select public.request_history_retention_cleanup(joined_id,version,cutoff-1)
  from fixture$q$, 'HISTORY_RETENTION_CONFLICT%', 'stale confirmations cannot join a running job');
select extensions.is((select public.request_history_retention_cleanup(joined_id,version,cutoff) from fixture),
  (select data from receipt), 'second request shares the existing job');
reset role;
select extensions.is(private.cleanup_history_retention(1000)->>'status','succeeded','real worker completes the shared job');
set local role authenticated;
select extensions.is((select public.request_history_retention_cleanup(joined_id,version,cutoff) from fixture),
  (select data || '{"status":"succeeded"}'::jsonb from receipt), 'lost response replays the completed job');
select extensions.is((select count(*) from public.history_cleanup_runs where status='running'),0::bigint,
  'retry does not schedule a second cleanup');
set local request.jwt.claim.sub='64000000-0000-4000-8000-000000003124';
select extensions.throws_like($q$select public.request_history_retention_cleanup(joined_id,version,cutoff)
  from fixture$q$, 'FORBIDDEN%', 'replay still requires manager rights');
reset role;

-- Physical deletion can lag the saved Bangkok cutoff. Both IDs still guard
-- against duplicate commands, but neither may reveal an expired result.
update public.history_cleanup_runs set
  started_at=(private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok') - interval '2 days',
  completed_at=private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok'
where id=(select (data->>'runId')::uuid from receipt);
set local request.jwt.claim.sub='64000000-0000-4000-8000-000000003123';
set local role authenticated;
select extensions.is((select public.request_history_retention_cleanup(joined_id,version,cutoff-1) from fixture),
  (select data || '{"status":"succeeded"}'::jsonb from receipt), 'exact midnight is still replayable with the original confirmation');
reset role;
update public.history_cleanup_runs set completed_at=completed_at-interval '1 microsecond'
where id=(select (data->>'runId')::uuid from receipt);
set local role authenticated;
select extensions.throws_like($q$select public.request_history_retention_cleanup(first_id,version,cutoff-15)
  from fixture$q$, 'HISTORY_RETENTION_CONFLICT%', 'original request cannot expose an expired result');
select extensions.throws_like($q$select public.request_history_retention_cleanup(joined_id,version,cutoff)
  from fixture$q$, 'HISTORY_RETENTION_CONFLICT%', 'current confirmation cannot resurrect an expired joined result');
select extensions.is((select count(*) from public.history_cleanup_runs where status='running'),0::bigint,
  'hidden receipts never start another job');
reset role;

-- Also join an automatic run, then retry after it fails.
insert into public.history_cleanup_runs(retention_days,cutoff_date,status,started_at)
select retention_days,private.history_retention_cutoff_date(),'running',now()-interval '400 days'
from public.history_retention_settings where singleton;
set local request.jwt.claim.sub='64000000-0000-4000-8000-000000003123';
set local role authenticated;
create temp table automatic as select public.request_history_retention_cleanup(failed_id,version,cutoff) as data from fixture;
select extensions.is((select public.request_history_retention_cleanup(failed_id,version,cutoff-1) from fixture),
  (select data from automatic), 'old running job stays replayable');
reset role;
update public.history_cleanup_runs set status='failed',completed_at=clock_timestamp()
where id=(select (data->>'runId')::uuid from automatic);
set local role authenticated;
select extensions.is((select public.request_history_retention_cleanup(failed_id,version,cutoff) from fixture),
  (select data || '{"status":"failed"}'::jsonb from automatic), 'failed automatic job is replayed by ID');
reset role;
update public.history_cleanup_runs set completed_at=null where id=(select (data->>'runId')::uuid from automatic);
set local role authenticated;
select extensions.throws_like($q$select public.request_history_retention_cleanup(failed_id,version,cutoff)
  from fixture$q$, 'HISTORY_RETENTION_CONFLICT%', 'missing completion uses the start date for failed jobs');
reset role;
select extensions.is((select count(*) from private.history_cleanup_joined_requests,fixture
  where request_id in (joined_id,failed_id)),2::bigint,'one link per joined request');
delete from public.history_cleanup_runs where id in
  (select (data->>'runId')::uuid from receipt union all select (data->>'runId')::uuid from automatic);
select extensions.is((select count(*) from private.history_cleanup_joined_requests,fixture
  where request_id in (joined_id,failed_id)),0::bigint,'deleting job history also removes the links');
select * from extensions.finish();
rollback;
