-- Recover a crashed Telegram sender without waiting for the next Bangkok day.
create or replace function public.claim_telegram_badge_dispatch()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.telegram_badge_settings%rowtype;
  now_at timestamptz := now();
  latest_slot timestamptz;
  due_slot timestamptz;
  next_claim_token uuid;
  local_today date := (now_at at time zone 'Asia/Bangkok')::date;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service_role required';
  end if;

  select * into strict settings
  from public.telegram_badge_settings
  where id = true
  for update;

  if not settings.enabled then
    return jsonb_build_object('claimed', false, 'reason', 'disabled');
  end if;

  latest_slot := private.telegram_badge_latest_slot(
    now_at,
    settings.start_time,
    settings.end_time,
    settings.interval_minutes
  );
  if latest_slot is null then
    return jsonb_build_object('claimed', false, 'reason', 'outside_window');
  end if;

  if settings.claim_token is not null
    and settings.claimed_at > now_at - interval '5 minutes'
  then
    return jsonb_build_object('claimed', false, 'reason', 'already_claimed');
  end if;

  if settings.pending_slot_at is not null
    and (settings.pending_slot_at at time zone 'Asia/Bangkok')::date <> local_today
  then
    settings.pending_slot_at := null;
    settings.retry_at := null;
  end if;

  if settings.pending_slot_at is not null
    and settings.retry_at is not null
    and settings.retry_at <= now_at
  then
    due_slot := settings.pending_slot_at;
  elsif settings.pending_slot_at is not null
    and settings.retry_at is null
    and settings.claim_token is not null
    and settings.claimed_at <= now_at - interval '5 minutes'
  then
    -- A worker may die before complete() can record success or a retry.
    due_slot := settings.pending_slot_at;
  elsif settings.initial_attempt_at is not null
    and settings.initial_attempt_at <= now_at
  then
    due_slot := latest_slot;
  elsif settings.initial_attempt_at is null
    and settings.pending_slot_at is null
    and (
      settings.last_completed_slot_at is null
      or latest_slot > settings.last_completed_slot_at
    )
  then
    due_slot := latest_slot;
  else
    return jsonb_build_object('claimed', false, 'reason', 'not_due');
  end if;

  next_claim_token := extensions.gen_random_uuid();
  update public.telegram_badge_settings
  set pending_slot_at = due_slot,
      claim_token = next_claim_token,
      claimed_at = now_at,
      initial_attempt_at = null,
      last_attempt_at = now_at,
      updated_at = now_at
  where id = true;

  return jsonb_build_object(
    'claimed', true,
    'claimToken', next_claim_token,
    'slotAt', due_slot
  );
end;
$$;

revoke all on function public.claim_telegram_badge_dispatch() from public, anon, authenticated;
grant execute on function public.claim_telegram_badge_dispatch() to service_role;
