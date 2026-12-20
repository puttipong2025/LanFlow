begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
set local timezone = 'UTC';
select pg_advisory_xact_lock(hashtextextended('history-retention-cleanup', 0));
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
  ('64000000-0000-4000-8000-000000002123','0896402123','Retention manager','admin',true,true),
  ('64000000-0000-4000-8000-000000002124','0896402124','Other admin','admin',true,false);
update public.history_retention_settings set retention_days=15 where singleton;
select extensions.ok(not has_function_privilege('anon',
  'public.save_history_retention_settings(integer,timestamptz,date)','execute'),'anonymous save denied');
set local request.jwt.claim.sub='64000000-0000-4000-8000-000000002123';
set local role authenticated;
create temporary table preview as
select (data->>'updatedAt')::timestamptz as version, (data->>'cutoffDate')::date as cutoff,
  (select count(*) from public.history_cleanup_runs) as runs
from (select public.get_history_retention_overview(7) as data) p;
select extensions.throws_like($q$select public.save_history_retention_settings(7, version, cutoff - 1)
  from preview$q$, 'HISTORY_RETENTION_CONFLICT%', 'yesterday cannot authorize an extra day of cleanup');
select extensions.throws_like($q$select public.save_history_retention_settings(7, version, null)
  from preview$q$, 'HISTORY_RETENTION_CONFLICT%', 'missing cutoff cannot confirm a preview');
select extensions.throws_like($q$select public.save_history_retention_settings(7, version - interval '1 second', cutoff)
  from preview$q$, 'HISTORY_RETENTION_CONFLICT%', 'same date still requires the saved version');
set local request.jwt.claim.sub='64000000-0000-4000-8000-000000002124';
select extensions.throws_like($q$select public.save_history_retention_settings(7, version, cutoff)
  from preview$q$, 'FORBIDDEN%', 'matching dates do not grant manager rights');
set local request.jwt.claim.sub='64000000-0000-4000-8000-000000002123';
select extensions.ok((select retention_days=15 and updated_at=version from public.history_retention_settings, preview
  where singleton), 'rejected saves preserve settings');
select extensions.is((select count(*) from public.history_cleanup_runs),(select runs from preview),
  'rejected saves do not queue a cleanup');
select extensions.is((select count(*) from public.history_retention_change_audits where actor_user_id=auth.uid()),
  0::bigint,'rejected saves leave no change audit');
select extensions.is((select public.save_history_retention_settings(7, version, cutoff)->>'cutoffDate' from preview),
  (select cutoff::text from preview), 'a current preview saves its own proposed cutoff');
select extensions.is((select retention_days from public.history_retention_settings where singleton),7,
  'saving uses the proposed duration rather than the old one');
reset role;
select * from extensions.finish();
rollback;
