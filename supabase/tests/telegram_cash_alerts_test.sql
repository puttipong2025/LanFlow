begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

select extensions.ok(not has_function_privilege('anon','public.get_telegram_cash_alerts()','execute'), 'anonymous cannot read cash alerts');
select extensions.ok(not has_function_privilege('authenticated','public.get_telegram_cash_alerts()','execute'), 'browser cannot aggregate global cash alerts');
select extensions.ok(has_function_privilege('service_role','public.get_telegram_cash_alerts()','execute'), 'dispatcher can read cash alerts');
select extensions.ok(to_regprocedure('public.get_telegram_badge_counts()') is null, 'pending aggregate removed');
select extensions.ok(to_regprocedure('public.get_dashboard_alerts_for_telegram()') is null, 'mixed Dashboard aggregate removed');
select extensions.ok(to_regclass('public.telegram_badge_catalog') is null, 'retired catalog removed');
select extensions.ok(not exists(select 1 from information_schema.columns where table_schema='public' and table_name='telegram_badge_settings' and column_name='enabled_badge_keys'), 'retired category setting removed');

insert into public.locations(id,name,code,is_active)
select ('71000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'Telegram fixture ' || n, 'TGC' || n, n <> 8
from generate_series(1,11) n;
insert into public.cash_alert_groups(id,threshold_amount) values('72000000-0000-4000-8000-000000000001',10000);
insert into public.cash_alert_group_locations(group_id,location_id)
select '72000000-0000-4000-8000-000000000001',id from public.locations
where code like 'TGC%' and code <> 'TGC7';
insert into public.dashboard_branch_snapshots(location_id,status,source_version,snapshot_version,summary,calculated_at)
select id, case code when 'TGC4' then 'dirty' when 'TGC5' then 'failed' else 'ready' end,
  1, case code when 'TGC11' then 0 else 1 end,
  case code when 'TGC2' then '{"netCashFlow":10000}'::jsonb
    when 'TGC3' then '{"netCashFlow":10001}'::jsonb
    when 'TGC6' then '{"netCashFlow":"invalid"}'::jsonb
    when 'TGC9' then null
    when 'TGC10' then '{}'::jsonb
    else '{"netCashFlow":9999.99}'::jsonb end,
  case when code='TGC9' then null else now() end
from public.locations where code like 'TGC%'
on conflict(location_id) do update set status=excluded.status,source_version=excluded.source_version,
  snapshot_version=excluded.snapshot_version,summary=excluded.summary,calculated_at=excluded.calculated_at;
-- The previous per-branch Telegram threshold must no longer override the group.
insert into public.dashboard_alert_thresholds(location_id,net_cash_min,is_configured)
values('71000000-0000-4000-8000-000000000001',1,true)
on conflict(location_id) do update set net_cash_min=1,is_configured=true;
set constraints all immediate;
set constraints all deferred;
set local role service_role;
select extensions.is((select count(*)::integer from public.get_telegram_cash_alerts() where location_id::text like '71000000-%'),1,'only active grouped fresh numeric below-threshold branch is delivered');
select extensions.is((select current_value from public.get_telegram_cash_alerts() where location_id='71000000-0000-4000-8000-000000000001'),9999.99::numeric,'exact accumulated net flow');
select extensions.is((select minimum_value from public.get_telegram_cash_alerts() where location_id='71000000-0000-4000-8000-000000000001'),10000::numeric,'shared group threshold overrides retired Telegram threshold');
reset role;
update public.cash_alert_groups set threshold_amount=10002 where id='72000000-0000-4000-8000-000000000001';
select extensions.is((select count(*)::integer from public.get_telegram_cash_alerts() where location_id::text like '71000000-%'),3,'group threshold edit applies on next read');
delete from public.cash_alert_group_locations where location_id='71000000-0000-4000-8000-000000000001';
select extensions.is((select count(*)::integer from public.get_telegram_cash_alerts() where location_id::text like '71000000-%'),2,'membership removal applies on next read');
update public.cash_alert_groups set threshold_amount=10000 where id='72000000-0000-4000-8000-000000000001';
select extensions.is((select count(*)::integer from public.get_telegram_cash_alerts() where location_id::text like '71000000-%'),0,'no eligible branches produces no rows');

insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('73000000-0000-4000-8000-000000000001','0897300001','Telegram fixture manager','admin',true,true),
('73000000-0000-4000-8000-000000000002','0897300002','Telegram fixture admin','admin',true,false);
select set_config('request.jwt.claim.sub','73000000-0000-4000-8000-000000000002',true);
set local role authenticated;
select extensions.throws_ok($$select public.get_telegram_badge_config()$$,'P0001','ไม่มีสิทธิ์จัดการ Telegram Badge','ordinary admin cannot read config');
reset role;
select set_config('request.jwt.claim.sub','73000000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.ok(not (public.get_telegram_badge_config() ?| array['enabledBadgeKeys','catalog','botToken']), 'public config has no retired fields or token');
select extensions.ok((public.save_telegram_badge_config('{"enabled":true,"chatId":"-1000000000000","botToken":"local-test-placeholder","startTime":"00:00","endTime":"23:59","intervalMinutes":10}') ->> 'tokenConfigured')::boolean, 'can save cash-only config with no category fields');
reset role;
select extensions.ok((select initial_attempt_at=now()+interval '10 minutes' from public.telegram_badge_settings), 'enabling retains ten-minute initial delay');
select extensions.ok((select interval_minutes=10 and start_time='00:00'::time and end_time='23:59'::time from public.telegram_badge_settings), 'schedule retained');
create temp table telegram_token_before as select bot_token_secret_id from public.telegram_badge_settings;
set local role authenticated;
select extensions.ok((public.save_telegram_badge_config('{"enabled":false}') ->> 'tokenConfigured')::boolean, 'disabling preserves token');
reset role;
select extensions.ok((select bot_token_secret_id from telegram_token_before)=(select bot_token_secret_id from public.telegram_badge_settings), 'save without token preserves Vault reference');
select extensions.ok((select interval_minutes=10 and chat_id='-1000000000000' and start_time='00:00'::time and end_time='23:59'::time from public.telegram_badge_settings), 'disabling preserves destination and schedule');
select * from extensions.finish();
rollback;
