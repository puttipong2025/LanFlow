begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(10);

insert into public.locations (id, name, code, is_active) values
  ('ad210000-0000-4000-8000-000000000001', 'Dashboard receipt active', 'DRACT', true),
  ('ad210000-0000-4000-8000-000000000002', 'Dashboard receipt inactive', 'DRINA', false);
insert into public.profiles (id, phone, name, role, is_active, can_access_super_admin_features) values
  ('ad210000-0000-4000-8000-000000000003', '0899812103', 'Dashboard receipt manager', 'admin', true, true),
  ('ad210000-0000-4000-8000-000000000004', '0899812104', 'Dashboard receipt user', 'user', true, false);
insert into public.dashboard_refresh_settings (id, interval_minutes) values (true, 10)
on conflict (id) do update set interval_minutes = excluded.interval_minutes;
update public.dashboard_branch_snapshots
set status = 'dirty', summary = '{}'::jsonb, calculated_at = now(), pending_since = now() - interval '20 minutes'
where location_id = 'ad210000-0000-4000-8000-000000000001';
set constraints all immediate;

select extensions.ok(not has_function_privilege('anon',
  'public.save_dashboard_manager_config_with_snapshot(uuid,integer,numeric,numeric,jsonb)', 'execute'),
  'anonymous role cannot execute the save wrapper');
select set_config('request.jwt.claim.sub', 'ad210000-0000-4000-8000-000000000004', true);
select set_config('request.jwt.claims', '{"sub":"ad210000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;
select extensions.throws_ok($q$ select public.save_dashboard_manager_config_with_snapshot(
  'ad210000-0000-4000-8000-000000000001', 45, null, 5000, '[]') $q$,
  'P0001', 'ไม่มีสิทธิ์จัดการ Dashboard', 'a regular user cannot save configuration');

reset role;
select set_config('request.jwt.claim.sub', 'ad210000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"ad210000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
create temporary table saved_dashboard_config as
select public.save_dashboard_manager_config_with_snapshot(
  'ad210000-0000-4000-8000-000000000001', 45, null, 5000, '[]') as receipt;
select extensions.is((select (receipt #>> '{settings,intervalMinutes}')::int from saved_dashboard_config),
  45, 'receipt includes saved interval');
select extensions.is((select (receipt #>> '{thresholds,netCashMin}')::numeric from saved_dashboard_config),
  5000::numeric, 'receipt includes saved branch thresholds');
select extensions.is((select (receipt #>> '{snapshot,nextCheckAt}')::timestamptz from saved_dashboard_config),
  now() + interval '25 minutes', 'snapshot deadline uses the newly saved interval');
select extensions.ok(exists (
  select 1 from saved_dashboard_config cross join lateral jsonb_array_elements(receipt->'locations') l
  where l->>'id' = 'ad210000-0000-4000-8000-000000000001'
), 'receipt includes the active branch');
select extensions.ok(not exists (
  select 1 from saved_dashboard_config cross join lateral jsonb_array_elements(receipt->'locations') l
  where l->>'id' = 'ad210000-0000-4000-8000-000000000002'
), 'receipt excludes inactive branches');

reset role;
-- Inject a dependent read failure in this rolled-back test transaction.
create or replace function public.get_dashboard_snapshot(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  raise exception 'test snapshot unavailable';
end;
$$;
set local role authenticated;
select extensions.throws_ok($q$ select public.save_dashboard_manager_config_with_snapshot(
  'ad210000-0000-4000-8000-000000000001', 60, 43, 8000, '[]') $q$,
  'P0001', 'test snapshot unavailable', 'a dependent read failure aborts the save');
reset role;
select extensions.is((select interval_minutes from public.dashboard_refresh_settings where id),
  45, 'interval is rolled back');
select extensions.is((select net_cash_min from public.dashboard_alert_thresholds
  where location_id = 'ad210000-0000-4000-8000-000000000001'),
  5000::numeric, 'branch threshold is rolled back');

select * from extensions.finish();
rollback;
