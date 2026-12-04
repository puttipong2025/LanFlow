-- Telegram now reports only fresh branch cash alerts using the in-app cash groups.
-- Keep the existing destination, Vault secrets, schedule, claims and retries.

CREATE OR REPLACE FUNCTION "public"."save_telegram_badge_config"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  current_settings public.telegram_badge_settings%rowtype;
  next_enabled boolean;
  next_chat_id text;
  next_start_time time;
  next_end_time time;
  next_interval integer;
  token_value text;
  actor_name text;
  actor_phone text;
  schedule_changed boolean;
begin
  perform private.telegram_badge_require_manager();

  select * into strict current_settings
  from public.telegram_badge_settings
  where id = true
  for update;

  next_enabled := coalesce((payload->>'enabled')::boolean, current_settings.enabled);
  next_chat_id := nullif(btrim(coalesce(payload->>'chatId', current_settings.chat_id)), '');
  next_start_time := coalesce(nullif(payload->>'startTime', '')::time, current_settings.start_time);
  next_end_time := coalesce(nullif(payload->>'endTime', '')::time, current_settings.end_time);
  next_interval := coalesce((payload->>'intervalMinutes')::integer, current_settings.interval_minutes);
  token_value := nullif(btrim(payload->>'botToken'), '');

  if next_start_time >= next_end_time then raise exception 'เวลาเริ่มต้องน้อยกว่าเวลาสิ้นสุด'; end if;
  if next_interval not between 10 and 240 then raise exception 'ระยะห่างต้องอยู่ระหว่าง 10 ถึง 240 นาที'; end if;
  if next_enabled and next_chat_id is null then raise exception 'กรุณาระบุ Chat ID'; end if;
  if next_enabled and current_settings.bot_token_secret_id is null and token_value is null then
    raise exception 'กรุณาระบุ Bot Token';
  end if;

  schedule_changed :=
    next_start_time is distinct from current_settings.start_time
    or next_end_time is distinct from current_settings.end_time
    or next_interval is distinct from current_settings.interval_minutes;
  if token_value is not null then
    if current_settings.bot_token_secret_id is null then
      current_settings.bot_token_secret_id := vault.create_secret(
        token_value,
        'lanflow_telegram_badge_bot_token',
        'Telegram Bot Token for the LanFlow badge digest'
      );
    else
      perform vault.update_secret(
        current_settings.bot_token_secret_id,
        token_value,
        'lanflow_telegram_badge_bot_token',
        'Telegram Bot Token for the LanFlow badge digest'
      );
    end if;
  end if;

  select p.name, p.phone into actor_name, actor_phone
  from public.profiles p where p.id = auth.uid();

  update public.telegram_badge_settings
  set enabled = next_enabled,
      chat_id = next_chat_id,
      start_time = next_start_time,
      end_time = next_end_time,
      interval_minutes = next_interval,
      bot_token_secret_id = current_settings.bot_token_secret_id,
      initial_attempt_at = case
        when next_enabled and not current_settings.enabled then now() + interval '10 minutes'
        when not next_enabled then null
        when schedule_changed then null
        else initial_attempt_at
      end,
      retry_at = case when not next_enabled or schedule_changed then null else retry_at end,
      pending_slot_at = case when not next_enabled or schedule_changed then null else pending_slot_at end,
      claim_token = case when not next_enabled or schedule_changed then null else claim_token end,
      claimed_at = case when not next_enabled or schedule_changed then null else claimed_at end,
      last_completed_slot_at = case
        when next_enabled and current_settings.enabled and schedule_changed
          then private.telegram_badge_latest_slot(now(), next_start_time, next_end_time, next_interval)
        else last_completed_slot_at
      end,
      last_error = case when not next_enabled then null else last_error end,
      updated_by_user_id = auth.uid(),
      updated_by_name = actor_name,
      updated_by_phone = actor_phone,
      updated_at = now()
  where id = true;

  return public.get_telegram_badge_config();
end;
$$;

create or replace function public.get_telegram_badge_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare settings public.telegram_badge_settings%rowtype;
begin
  perform private.telegram_badge_require_manager();
  select * into strict settings from public.telegram_badge_settings where id = true;
  return jsonb_build_object(
    'enabled', settings.enabled,
    'chatId', coalesce(settings.chat_id, ''),
    'startTime', to_char(settings.start_time, 'HH24:MI'),
    'endTime', to_char(settings.end_time, 'HH24:MI'),
    'intervalMinutes', settings.interval_minutes,
    'tokenConfigured', settings.bot_token_secret_id is not null,
    'lastAttemptAt', settings.last_attempt_at,
    'lastSuccessAt', settings.last_success_at,
    'lastError', settings.last_error,
    'updatedAt', settings.updated_at,
    'updatedByName', settings.updated_by_name
  );
end $$;

create function public.get_telegram_cash_alerts()
returns table (
  location_id uuid, branch_name text, current_value numeric,
  minimum_value numeric, calculated_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  with measured as (
    select l.id, l.name, g.threshold_amount, s.calculated_at,
      case when jsonb_typeof(s.summary -> 'netCashFlow') = 'number'
        then (s.summary ->> 'netCashFlow')::numeric end as value
    from public.cash_alert_groups g
    join public.cash_alert_group_locations m on m.group_id = g.id
    join public.locations l on l.id = m.location_id and l.is_active
    join public.dashboard_branch_snapshots s on s.location_id = l.id
    where s.status = 'ready' and s.calculated_at is not null
      and s.snapshot_version = s.source_version
  )
  select id, name, value, threshold_amount, calculated_at
  from measured where value < threshold_amount
  order by name, id;
$$;

revoke all on function public.get_telegram_cash_alerts() from public, anon, authenticated;
grant execute on function public.get_telegram_cash_alerts() to service_role;
revoke all on function public.get_telegram_badge_config() from public, anon;
revoke all on function public.save_telegram_badge_config(jsonb) from public, anon;
grant execute on function public.get_telegram_badge_config() to authenticated;
grant execute on function public.save_telegram_badge_config(jsonb) to authenticated;

-- These aggregates and catalog have no remaining runtime consumer. No CASCADE:
-- an unexpected dependency must stop migration rather than remove shared data.
drop function public.get_dashboard_alerts_for_telegram();
drop function public.get_telegram_badge_counts();
drop function public.get_telegram_badge_counts_before_branch_receipt();
drop function public.get_telegram_badge_counts_before_payment_bundles();
drop table public.telegram_badge_catalog;
alter table public.telegram_badge_settings drop column enabled_badge_keys;

notify pgrst, 'reload schema';
