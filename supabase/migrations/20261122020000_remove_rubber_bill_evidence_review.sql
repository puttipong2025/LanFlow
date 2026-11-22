-- Retire Rubber Bill evidence review; preserve Android completion/OCR/Drive APIs.
-- Deploy the Telegram dispatcher without review delivery and the compatible web
-- release before this migration, so no active server route calls removed RPCs.
-- Review periods, decisions and the rebuildable projection are intentionally removed.
-- Existing evidence files, mappings and business records are retained.
BEGIN;

CREATE OR REPLACE FUNCTION "private"."clear_weight_evidence_completion_on_bill_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if new.revision_no is distinct from old.revision_no
     or new.record_status is distinct from old.record_status then
    delete from public.rubber_bill_item_evidence_files f
    using public.rubber_bill_items i
    where f.bill_item_id = i.id and i.bill_id = old.id;
    new.evidence_completion_id := null;
    new.evidence_manual_correction_count := 0;
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."get_actionable_badge_counts_before_withdrawal_adjustments"() RETURNS TABLE("location_id" "uuid", "module_id" "text", "item_count" bigint)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_can_manage_system boolean;
  v_can_use_money_transfer boolean;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select p.role,
    p.role = 'super_admin' or p.can_access_super_admin_features = true,
    p.role = 'super_admin' or p.can_access_super_admin_features = true or p.can_access_money_transfer = true
  into v_role, v_can_manage_system, v_can_use_money_transfer
  from public.profiles p where p.id = v_user_id and p.is_active = true;
  if v_role is null then raise exception 'Inactive profile'; end if;

  return query
  with accessible_locations as (
    select ul.location_id from public.user_locations ul
    join public.locations l on l.id = ul.location_id and l.is_active = true
    where ul.user_id = v_user_id
  ), scoped_time_requests as (
    select ft.id, ft.profile_id
    from public.financial_transactions ft
    where ft.status = 'PENDING'
      and ft.cancelled_at is null
      and ft.type in ('DEBT', 'WITHDRAWAL')
    union all
    select ps.id, ps.profile_id
    from public.payroll_slips ps
    where ps.status = 'PENDING'
      and ps.cancelled_at is null
  ), counts as (
    select al.location_id, 'rubber'::text module_id, count(distinct w.work_identity)::bigint item_count
    from accessible_locations al
    cross join lateral private.rubber_bill_current_work_items(al.location_id) w
    where w.work_kind = 'unpriced' or (v_can_manage_system and w.work_kind = 'pending_approval')
    group by al.location_id

    union all
    select t.target_location_id, 'cash', count(*)::bigint
    from public.money_transfer_cash_details d
    join public.money_transfers t on t.id = d.transfer_id
    join accessible_locations al on al.location_id = t.target_location_id
    where d.cash_status = 'pending_receipt' and t.record_status <> 'deleted'
    group by t.target_location_id

    union all
    select r.location_id, 'cash', count(*)::bigint
    from public.income_expense_approval_requests r
    join accessible_locations al on al.location_id = r.location_id
    where v_can_manage_system and r.request_status = 'pending'
    group by r.location_id

    union all
    select r.source_location_id, 'cash', count(*)::bigint
    from public.cash_transfer_delete_requests r
    join accessible_locations al on al.location_id = r.source_location_id
    where v_can_manage_system and r.request_status = 'pending'
    group by r.source_location_id

    union all
    select t.location_id, 'money-transfer', count(*)::bigint
    from public.money_transfers t
    join accessible_locations al on al.location_id = t.location_id
    where v_can_use_money_transfer and t.transfer_method = 'bank'
      and t.transfer_status in ('pending', 'partial', 'advance_payment')
      and t.record_status <> 'deleted'
    group by t.location_id

    union all
    select r.location_id, 'acid-stock', count(*)::bigint
    from public.stock_entry_approval_requests r
    join accessible_locations al on al.location_id = r.location_id
    where v_can_manage_system and r.request_status = 'pending'
    group by r.location_id

    union all
    select al.location_id, 'acid-stock', count(r.id)::bigint
    from accessible_locations al cross join public.stock_product_approval_requests r
    where v_can_manage_system and r.request_status = 'pending'
    group by al.location_id

    union all
    select target_primary.location_id, 'time-tracking', count(requests.id)::bigint
    from scoped_time_requests requests
    join public.user_locations target_primary
      on target_primary.user_id = requests.profile_id and target_primary.is_primary = true
    join accessible_locations al on al.location_id = target_primary.location_id
    where private.can_manage_time_payroll_profile(requests.profile_id)
    group by target_primary.location_id

    union all
    select e.location_id, 'rubber-export', count(*)::bigint
    from public.rubber_exports e
    join accessible_locations al on al.location_id = e.location_id
    where (v_can_manage_system or v_role = 'admin') and e.status = 'draft'
    group by e.location_id
  )
  select c.location_id, c.module_id, sum(c.item_count)::bigint
  from counts c where c.item_count > 0
  group by c.location_id, c.module_id order by c.location_id, c.module_id;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."get_telegram_badge_config"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  settings public.telegram_badge_settings%rowtype;
  catalog jsonb;
begin
  perform private.telegram_badge_require_manager();

  select * into strict settings
  from public.telegram_badge_settings
  where id = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'key', c.badge_key,
        'moduleLabel', c.module_name,
        'statusLabel', c.status_label,
        'sortOrder', c.sort_order,
        'enabled', c.badge_key = any(settings.enabled_badge_keys)
      ) order by c.sort_order
    ),
    '[]'::jsonb
  ) into catalog
  from public.telegram_badge_catalog c;

  return jsonb_build_object(
    'enabled', settings.enabled,
    'chatId', coalesce(settings.chat_id, ''),
    'startTime', to_char(settings.start_time, 'HH24:MI'),
    'endTime', to_char(settings.end_time, 'HH24:MI'),
    'intervalMinutes', settings.interval_minutes,
    'enabledBadgeKeys', to_jsonb(settings.enabled_badge_keys),
    'tokenConfigured', settings.bot_token_secret_id is not null,
    'catalog', catalog,
    'lastAttemptAt', settings.last_attempt_at,
    'lastSuccessAt', settings.last_success_at,
    'lastError', settings.last_error,
    'updatedAt', settings.updated_at,
    'updatedByName', settings.updated_by_name
  );
end;
$$;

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
  next_keys text[];
  token_value text;
  actor_name text;
  actor_phone text;
  unknown_keys text[];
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

  if jsonb_typeof(payload->'enabledBadgeKeys') = 'array' then
    select coalesce(array_agg(value order by value), array[]::text[])
    into next_keys
    from (
      select distinct jsonb_array_elements_text(payload->'enabledBadgeKeys') value
    ) selected;
  else
    next_keys := current_settings.enabled_badge_keys;
  end if;

  select array_agg(key) into unknown_keys
  from unnest(next_keys) key
  where not exists (
    select 1 from public.telegram_badge_catalog c where c.badge_key = key
  );

  if unknown_keys is not null then raise exception 'ประเภท Badge ไม่ถูกต้อง'; end if;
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
      enabled_badge_keys = next_keys,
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

DROP TRIGGER IF EXISTS "refresh_rubber_evidence_bill" ON "public"."rubber_bills";
DROP TRIGGER IF EXISTS "refresh_rubber_evidence_file" ON "public"."rubber_bill_item_evidence_files";
DROP TRIGGER IF EXISTS "refresh_rubber_evidence_item" ON "public"."rubber_bill_items";
DROP TRIGGER IF EXISTS "refresh_rubber_evidence_period" ON "public"."rubber_bill_evidence_review_periods";
DROP TRIGGER IF EXISTS "refresh_rubber_evidence_review" ON "public"."rubber_bill_evidence_reviews";

DROP FUNCTION IF EXISTS "private"."rebuild_rubber_bill_evidence_projection"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "private"."refresh_rubber_bill_evidence_projection"("p_bill_ids" "uuid"[]);
DROP FUNCTION IF EXISTS "private"."refresh_rubber_evidence_from_bills"();
DROP FUNCTION IF EXISTS "private"."refresh_rubber_evidence_from_files"();
DROP FUNCTION IF EXISTS "private"."refresh_rubber_evidence_from_items"();
DROP FUNCTION IF EXISTS "private"."refresh_rubber_evidence_from_periods"();
DROP FUNCTION IF EXISTS "private"."refresh_rubber_evidence_from_reviews"();
DROP FUNCTION IF EXISTS "private"."require_rubber_bill_evidence_review_manager"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "private"."rubber_bill_evidence_pending_snapshot"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "private"."rubber_bill_evidence_projection_drift"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "private"."rubber_bill_evidence_review_states"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "private"."rubber_bill_evidence_review_states_for_bills"("p_location_id" "uuid", "p_bill_ids" "uuid"[]);
DROP FUNCTION IF EXISTS "public"."claim_telegram_evidence_dispatch"();
DROP FUNCTION IF EXISTS "public"."close_rubber_bill_evidence_review_period"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "public"."complete_telegram_evidence_dispatch"("p_claim_token" "uuid");
DROP FUNCTION IF EXISTS "public"."decide_rubber_bill_evidence_review"("p_location_id" "uuid", "p_bill_id" "uuid", "p_revision_no" integer, "p_expected_status" "text", "p_decision" "text");
DROP FUNCTION IF EXISTS "public"."get_rubber_bill_evidence_feed"("p_location_id" "uuid", "p_view" "text", "p_search" "text", "p_bill_id" "uuid", "p_cursor_sort_at" timestamp with time zone, "p_cursor_bill_id" "uuid", "p_page_size" integer);
DROP FUNCTION IF EXISTS "public"."get_rubber_bill_evidence_review_overview"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "public"."get_rubber_bill_evidence_review_states"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "public"."get_rubber_bill_evidence_states_for_bills"("p_location_id" "uuid", "p_bill_ids" "uuid"[]);
DROP FUNCTION IF EXISTS "public"."get_telegram_evidence_location_config"();
DROP FUNCTION IF EXISTS "public"."get_weight_evidence_review_digest"();
DROP FUNCTION IF EXISTS "public"."is_telegram_evidence_dispatch_enabled"();
DROP FUNCTION IF EXISTS "public"."open_rubber_bill_evidence_review_period"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "public"."pass_all_pending_rubber_bill_evidence_reviews"("p_location_id" "uuid", "p_expected_pending_count" bigint, "p_expected_pending_fingerprint" "text");
DROP FUNCTION IF EXISTS "public"."repair_rubber_bill_evidence_projection"("p_location_id" "uuid");
DROP FUNCTION IF EXISTS "public"."save_telegram_badge_config_with_evidence_locations"("payload" "jsonb", "p_all_locations" boolean, "p_location_ids" "uuid"[]);
DROP FUNCTION IF EXISTS "public"."save_telegram_evidence_location_config"("p_all_locations" boolean, "p_location_ids" "uuid"[]);

DROP TABLE "private"."rubber_bill_evidence_projection";
DROP TABLE "public"."rubber_bill_evidence_reviews";
DROP TABLE "public"."rubber_bill_evidence_review_periods";

ALTER TABLE public.telegram_badge_settings
  DROP COLUMN evidence_enabled,
  DROP COLUMN evidence_interval_minutes,
  DROP COLUMN evidence_last_attempted_slot_at,
  DROP COLUMN evidence_claim_token,
  DROP COLUMN evidence_claimed_at,
  DROP COLUMN evidence_all_locations,
  DROP COLUMN evidence_location_ids;

NOTIFY pgrst, 'reload schema';
COMMIT;
