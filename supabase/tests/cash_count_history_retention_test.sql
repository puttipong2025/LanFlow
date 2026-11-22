begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

insert into public.history_retention_settings(singleton,retention_days) values(true,15)
on conflict(singleton) do update set retention_days=15;
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('cc550000-0000-4000-8000-000000000001','0899955001','Retention fixture','admin',true,true);
insert into public.locations(id,name,code)
select ('cc550000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Retention '||n,'CR55-'||n
from generate_series(11,20) n;
select set_config('request.jwt.claim.sub','cc550000-0000-4000-8000-000000000001',true);

create function pg_temp.retention_round(p_id integer,p_branch integer,p_status text,p_end timestamptz)
returns uuid language plpgsql as $$
declare result uuid := ('cc550000-0000-4000-8000-'||lpad(p_id::text,12,'0'))::uuid;
begin
  insert into public.cash_count_sessions(id,location_id,status,cutoff_at,expires_at,started_at,ended_at,
    started_by_user_id,started_by_name,started_by_phone,system_balance)
  values(result,('cc550000-0000-4000-8000-'||lpad(p_branch::text,12,'0'))::uuid,p_status,
    p_end-interval '30 minutes',p_end,p_end-interval '30 minutes',
    case when p_status='active' then null else p_end end,
    'cc550000-0000-4000-8000-000000000001','Retention fixture','0899955001',0);
  return result;
end $$;
create temp table retention_fixture as select
  private.history_retention_cutoff_date(15)::timestamp at time zone 'Asia/Bangkok' cutoff;
select pg_temp.retention_round(101,11,'cancelled',cutoff-interval '1 second') from retention_fixture;
select pg_temp.retention_round(102,11,'expired',cutoff-interval '1 second') from retention_fixture;
-- Delayed discovery must use expires_at, not the recent ended_at.
update public.cash_count_sessions set ended_at=now() where id='cc550000-0000-4000-8000-000000000102';
select pg_temp.retention_round(103,12,'active',now()-interval '1 minute');
select pg_temp.retention_round(104,13,'active',now()+interval '20 minutes');
select pg_temp.retention_round(105,14,'active',cutoff-interval '1 day') from retention_fixture;
select pg_temp.retention_round(106,15,'cancelled',cutoff) from retention_fixture;
select pg_temp.retention_round(107,15,'expired',cutoff-interval '2 days') from retention_fixture;
select pg_temp.retention_round(108,16,'active',now()-interval '1 minute');
insert into public.cash_count_bank_evidence(session_id,owner_user_id,image_sha256,amount,balance_kind)
select ('cc550000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'cc550000-0000-4000-8000-000000000001',repeat('a',64),100,'balance' from unnest(array[107,108]) n;
-- An old submitted round remains protected even when no document is present.
select pg_temp.retention_round(109,17,'submitted',cutoff-interval '1 day') from retention_fixture;

select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
  where group_key='abandoned_cash_count_rounds'),3::bigint,'preview counts only old unreferenced rounds, including an elapsed active round');
select extensions.is((select status from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000105'),
  'active','preview does not close a round');
create temp table retention_result as select private.cleanup_history_retention(1000) result;
select extensions.is((select result->>'status' from retention_result),'succeeded','app worker completes the new group');
select extensions.is((select count(*) from public.cash_count_sessions where id in
 ('cc550000-0000-4000-8000-000000000101','cc550000-0000-4000-8000-000000000102','cc550000-0000-4000-8000-000000000105')),
  0::bigint,'worker deletes only the three expired unreferenced rounds');
select extensions.is((select (result->'deletedCounts'->>'abandoned_cash_count_rounds')::integer from retention_result),
  3,'deletion counter excludes maintenance-only closures');
select extensions.is((select status from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000103'),
  'expired','recent elapsed round closes inside retention');
select extensions.is((select ended_at=expires_at from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000103'),
  true,'automatic close records actual expiry');
select extensions.is((select status from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000108'),
  'expired','evidence does not prevent closing a recent elapsed round');
select extensions.is((select status from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000104'),
  'active','future active round remains usable');
select extensions.is((select count(*) from public.cash_count_sessions where id in
 ('cc550000-0000-4000-8000-000000000106','cc550000-0000-4000-8000-000000000107','cc550000-0000-4000-8000-000000000109')),
  3::bigint,'exact cutoff, evidence and submitted identities survive');
select extensions.is((select count(*) from public.cash_count_bank_evidence where owner_user_id='cc550000-0000-4000-8000-000000000001'),
  2::bigint,'evidence is never deleted by history cleanup');
select extensions.is((select eligible_count from private.history_retention_preview_rows(15)
  where group_key='abandoned_cash_count_rounds'),0::bigint,'blocked evidence is not counted as deletable');

-- Reuse the current submit path to produce real active and deleted documents.
select pg_temp.retention_round(110,18,'active',now()+interval '10 minutes');
select public.submit_cash_count_v3('cc550000-0000-4000-8000-000000000110',
  '{"1":0,"2":0,"5":0,"10":0,"20":0,"50":0,"100":0,"500":0,"1000":0}',array[]::uuid[]);
select pg_temp.retention_round(111,19,'active',now()+interval '10 minutes');
select public.submit_cash_count_v3('cc550000-0000-4000-8000-000000000111',
  '{"1":0,"2":0,"5":0,"10":0,"20":0,"50":0,"100":0,"500":0,"1000":0}',array[]::uuid[]);
select public.delete_cash_count(id) from public.cash_counts where session_id='cc550000-0000-4000-8000-000000000111';
update public.cash_count_sessions set cutoff_at=now()-interval '400 days 30 minutes',expires_at=now()-interval '400 days'
where id in ('cc550000-0000-4000-8000-000000000110','cc550000-0000-4000-8000-000000000111');
create temp table retention_protected as select md5(jsonb_agg(to_jsonb(c) order by id)::text) fingerprint
from public.cash_counts c where c.location_id::text like 'cc550000%';
select private.cleanup_history_retention(1000);
select extensions.is((select md5(jsonb_agg(to_jsonb(c) order by id)::text) from public.cash_counts c where c.location_id::text like 'cc550000%'),
  (select fingerprint from retention_protected),'real active/deleted documents remain byte-for-byte unchanged');

-- Existing evidence cleanup can unblock a round without a policy change.
delete from public.cash_count_bank_evidence where session_id='cc550000-0000-4000-8000-000000000107';
select private.cleanup_history_retention(1000);
select extensions.ok(not exists(select 1 from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000107'),
  'later tick rediscovers a round after evidence cleanup');

select extensions.is((private.cleanup_history_retention(1000)->>'hasMore')::boolean,false,
  'evidence-blocked terminal rows alone do not keep a job running');
select extensions.ok(not has_function_privilege('authenticated','private.cleanup_abandoned_cash_count_rounds(integer,integer)','execute'),
  'browser cannot invoke the new worker directly');
select extensions.ok(not has_table_privilege('authenticated','private.cash_count_retention_scan','select'),
  'bounded traversal state stays private');
select extensions.ok(not has_table_privilege('anon','private.abandoned_cash_count_rounds','select'),
  'candidate view is not exposed to anonymous callers');
select extensions.throws_ok($$select private.cleanup_abandoned_cash_count_rounds(15,0)$$,
  'P0001','HISTORY_RETENTION_BATCH_INVALID','new helper rejects an unbounded/invalid batch');

-- Shorter/longer policy, multiple batches, and injected rollback share real paths.
select pg_temp.retention_round(112,20,'cancelled',now()-interval '20 days');
update public.history_retention_settings set retention_days=365;
select private.cleanup_history_retention(1000);
select extensions.ok(exists(select 1 from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000112'),
  'increasing retention protects a terminal round in the next batch');
update public.history_retention_settings set retention_days=1;
create function pg_temp.retention_fail_finish() returns trigger language plpgsql as $$
begin raise exception 'retention fixture failure'; end $$;
create trigger retention_fixture_finish before update on public.history_cleanup_runs for each row
when(new.batches>old.batches) execute function pg_temp.retention_fail_finish();
select extensions.is(private.cleanup_history_retention(1)->>'status','failed','failed finish records failure');
select extensions.ok(exists(select 1 from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000112'),
  'failure rolls back session deletion and traversal');
drop trigger retention_fixture_finish on public.history_cleanup_runs;
select private.cleanup_history_retention(1);
select private.cleanup_history_retention(1);
select extensions.ok(not exists(select 1 from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000112'),
  'retry with a one-row batch uses the shortened policy');

-- Maintenance must start with no deletion work and without a manual request.
update public.history_retention_settings set retention_days=365;
select pg_temp.retention_round(113,20,'active',now()-interval '1 minute');
select private.cleanup_history_retention(1000);
select extensions.is((select status from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000000113'),
  'expired','maintenance starts while every round is within retention or evidence-blocked');
select extensions.is((private.cleanup_history_retention(1000)->>'hasMore')::boolean,false,
  'maintenance-only completion returns to idle');

-- A large evidence-blocked prefix must not consume the candidate batch.
select pg_temp.retention_round(1000+n,11,'cancelled',now()-interval '400 days')
from generate_series(1,1001) n;
insert into public.cash_count_bank_evidence(session_id,owner_user_id,image_sha256,amount,balance_kind)
select id,'cc550000-0000-4000-8000-000000000001',repeat('d',64),1,'balance'
from public.cash_count_sessions where id::text like 'cc550000%' and id::text >= 'cc550000-0000-4000-8000-000000001001';
select pg_temp.retention_round(3000,11,'cancelled',now()-interval '400 days');
select private.cleanup_history_retention(1);
select extensions.ok(not exists(select 1 from public.cash_count_sessions where id='cc550000-0000-4000-8000-000000003000'),
  'one-row batch reaches a deletable round beyond 1001 evidence-blocked rows');
select extensions.is((select count(*) from public.cash_count_bank_evidence where image_sha256=repeat('d',64)),
  1001::bigint,'bounded cleanup preserves every blocked evidence row');
select * from extensions.finish();
rollback;
