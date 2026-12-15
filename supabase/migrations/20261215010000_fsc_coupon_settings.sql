-- Optional presentation footer. No purchase prices, payments or queues change.
alter table public.locations
  add column show_fsc_coupon boolean not null default false,
  add column fsc_coupon_revision integer not null default 0 check (fsc_coupon_revision >= 0);
grant select(show_fsc_coupon,fsc_coupon_revision) on public.locations to authenticated;

create function private.guard_fsc_coupon_fields() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres','supabase_admin') then
    if (tg_op='INSERT' and (new.show_fsc_coupon or new.fsc_coupon_revision<>0))
      or (tg_op='UPDATE' and (new.show_fsc_coupon,new.fsc_coupon_revision)
        is distinct from (old.show_fsc_coupon,old.fsc_coupon_revision)) then
      raise exception 'FSC_COUPON_RPC_REQUIRED' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
create trigger guard_fsc_coupon_fields before insert or update on public.locations
for each row execute function private.guard_fsc_coupon_fields();
revoke all on function private.guard_fsc_coupon_fields() from public,anon,authenticated;

create function public.save_fsc_coupon_settings(p_location_id uuid,p_enabled boolean,p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result public.locations%rowtype;
begin
  perform 1 from public.profiles where id=auth.uid() for share;
  if not coalesce(private.is_active_user(),false) or not coalesce(private.can_access_super_admin_features(),false) then
    raise exception 'FSC_COUPON_FORBIDDEN' using errcode='42501'; end if;
  if p_enabled is null or p_revision is null or p_revision<0 then
    raise exception 'FSC_COUPON_INVALID' using errcode='22023'; end if;
  update public.locations set show_fsc_coupon=p_enabled,fsc_coupon_revision=fsc_coupon_revision+1
    where id=p_location_id and is_active and fsc_coupon_revision=p_revision returning * into result;
  if not found then
    if not exists(select 1 from public.locations where id=p_location_id and is_active) then
      raise exception 'FSC_COUPON_NOT_FOUND' using errcode='P0002'; end if;
    raise exception 'FSC_COUPON_CONFLICT' using errcode='40001';
  end if;
  return jsonb_build_object('enabled',result.show_fsc_coupon,'revision',result.fsc_coupon_revision);
end $$;
revoke all on function public.save_fsc_coupon_settings(uuid,boolean,integer) from public,anon;
grant execute on function public.save_fsc_coupon_settings(uuid,boolean,integer) to authenticated;
