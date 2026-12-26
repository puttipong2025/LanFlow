begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(2);
select extensions.is((select count(*) from public.branch_settings_defaults),1::bigint,
 'migration and normal seeding retain the shared ungrouped policy');
select extensions.is((select count(*) from public.locations l
 where not exists(select 1 from public.branch_settings_group_locations m where m.location_id=l.id)
 and private.branch_settings_values(l) is distinct from
  (select settings from public.branch_settings_defaults where singleton)),0::bigint,
 'ungrouped seed branches agree with the shared policy after trigger-disabled loading');
select * from extensions.finish();
rollback;
