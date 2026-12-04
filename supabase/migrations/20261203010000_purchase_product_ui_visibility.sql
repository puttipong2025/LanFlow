-- Presentation only. Business commands, queues, prices and monetary counts do
-- not consult these flags. Existing and new locations retain both products.
alter table public.locations
  add column show_rubber_ui boolean not null default true,
  add column show_cassava_ui boolean not null default true,
  add column purchase_ui_revision integer not null default 0 check (purchase_ui_revision >= 0);

-- Keep the existing location grants/RLS intact. The protected fields can only
-- be changed by the owner-executed RPC, not a direct authenticated table write.
create function private.guard_purchase_ui_fields() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres', 'supabase_admin') then
    if (tg_op = 'INSERT' and (not new.show_rubber_ui or not new.show_cassava_ui or new.purchase_ui_revision <> 0))
      or (tg_op = 'UPDATE' and (new.show_rubber_ui, new.show_cassava_ui, new.purchase_ui_revision)
        is distinct from (old.show_rubber_ui, old.show_cassava_ui, old.purchase_ui_revision)) then
      raise exception 'PURCHASE_UI_RPC_REQUIRED' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger guard_purchase_ui_fields before insert or update on public.locations
for each row execute function private.guard_purchase_ui_fields();
revoke all on function private.guard_purchase_ui_fields() from public, anon, authenticated;

create function public.save_purchase_ui_visibility(
  p_location_id uuid, p_rubber boolean, p_cassava boolean, p_expected_revision integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result public.locations%rowtype;
begin
  -- Serialize a concurrent revocation with the permission check and save.
  perform 1 from public.profiles where id = auth.uid() for share;
  if not private.is_active_user() or not private.can_access_super_admin_features() then
    raise exception 'PURCHASE_UI_FORBIDDEN' using errcode = '42501';
  end if;
  if p_rubber is null or p_cassava is null or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'PURCHASE_UI_INVALID' using errcode = '22023';
  end if;
  update public.locations set show_rubber_ui = p_rubber, show_cassava_ui = p_cassava,
    purchase_ui_revision = purchase_ui_revision + 1
  where id = p_location_id and is_active and purchase_ui_revision = p_expected_revision
  returning * into result;
  if not found then
    if not exists(select 1 from public.locations where id = p_location_id and is_active) then
      raise exception 'PURCHASE_UI_NOT_FOUND' using errcode = 'P0002';
    end if;
    raise exception 'PURCHASE_UI_CONFLICT' using errcode = '40001';
  end if;
  return jsonb_build_object('rubber', result.show_rubber_ui, 'cassava', result.show_cassava_ui, 'revision', result.purchase_ui_revision);
end $$;
revoke all on function public.save_purchase_ui_visibility(uuid, boolean, boolean, integer) from public, anon;
grant execute on function public.save_purchase_ui_visibility(uuid, boolean, boolean, integer) to authenticated;

-- Add branch detail to the existing single header query. Preserve its complete
-- totals; clients can project visible counts without changing business data.
create or replace function public.get_purchase_pending_approval_counts(p_location_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not private.is_active_user() then raise exception 'FORBIDDEN'; end if;
  with counts as (
    select r.location_id, count(*) filter(where r.product_type = 'rubber') as rubber,
      count(*) filter(where r.product_type = 'cassava') as cassava
    from public.rubber_bill_approval_requests r join public.locations l on l.id = r.location_id
    where r.location_id = any(p_location_ids) and r.request_status = 'pending' and l.is_active
      and public.can_access_location(r.location_id) and private.can_approve_rubber_bills(r.location_id)
    group by r.location_id
  ) select jsonb_build_object('rubber', coalesce(sum(rubber), 0), 'cassava', coalesce(sum(cassava), 0),
    'byLocation', coalesce(jsonb_object_agg(location_id::text, jsonb_build_object('rubber', rubber, 'cassava', cassava)), '{}'::jsonb))
  into result from counts;
  return result;
end $$;
