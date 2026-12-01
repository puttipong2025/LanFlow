-- Expand only: old RPC shapes and legacy group time metadata remain compatible.
alter table public.rubber_bill_approval_settings
  add column admin_approval_allowance numeric(12,2) not null default 0
    check (admin_approval_allowance >= 0),
  add column controls_revision bigint not null default 1 check (controls_revision > 0),
  add column controls_updated_by_name text not null default 'ระบบ',
  add column controls_updated_at timestamptz not null default now();
update public.rubber_bill_approval_settings set edit_window_minutes=30 where id=true;

-- The queue-context resolver still serves j.policy for admitted jobs.
do $$ declare body text; revised text; begin
  body:=pg_get_functiondef('private.resolve_rubber_bill_price_policy_before_queue(uuid)'::regprocedure);
  revised:=replace(body,'coalesce(g.edit_window_minutes, s.ungrouped_edit_window_minutes)','s.edit_window_minutes');
  if revised=body then raise exception 'Global time resolver seam changed'; end if;
  execute revised;
end $$;

create function public.get_rubber_approval_controls() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.rubber_bill_approval_settings%rowtype;
begin
  if not private.is_active_user() or not (private.can_access_super_admin_features()
    or exists(select 1 from public.profiles where id=auth.uid() and role='admin' and can_approve_rubber_bills)) then
    raise exception 'FORBIDDEN: ไม่มีสิทธิ์อ่านกติกาอนุมัติบิลยาง';
  end if;
  select * into strict s from public.rubber_bill_approval_settings where id=true;
  return jsonb_build_object('centralPrice',s.central_price,'adminAllowance',s.admin_approval_allowance,
    'adminPriceCap',s.central_price+s.admin_approval_allowance,'editWindowMinutes',s.edit_window_minutes,
    'revision',s.controls_revision,'updatedByName',s.controls_updated_by_name,'updatedAt',s.controls_updated_at);
end $$;

create function public.save_rubber_approval_control(p_kind text,p_value numeric,p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.rubber_bill_approval_settings%rowtype; actor public.profiles%rowtype;
begin
  select * into actor from public.profiles where id=auth.uid() for share;
  if not private.is_active_user() or actor.role<>'super_admin' then
    raise exception 'FORBIDDEN: เฉพาะ Super Admin เท่านั้นที่เปลี่ยนกติกานี้ได้';
  end if;
  if p_kind is null or p_kind not in ('adminAllowance','editWindowMinutes') or p_value is null
      or p_value::text in ('NaN','Infinity','-Infinity') or p_value<0
      or (p_kind='adminAllowance' and (p_value<>round(p_value,2) or p_value>9999999999.99))
      or (p_kind='editWindowMinutes' and (p_value<>trunc(p_value) or p_value>2147483647)) then
    raise exception 'RUBBER_CONTROL_INVALID: ค่ากติกาไม่ถูกต้อง';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rubber-approval-policy',0));
  select * into strict s from public.rubber_bill_approval_settings where id=true for update;
  if p_expected_revision is distinct from s.controls_revision then
    raise exception 'RUBBER_CONTROL_STALE: กติกาเปลี่ยนแล้ว กรุณาโหลดใหม่';
  end if;
  if p_kind='adminAllowance' and s.central_price+p_value>9999999999.99 then
    raise exception 'RUBBER_CONTROL_INVALID: เพดานราคาเกินขอบเขตที่รองรับ';
  end if;
  if (p_kind='adminAllowance' and p_value=s.admin_approval_allowance)
     or (p_kind='editWindowMinutes' and p_value=s.edit_window_minutes) then
    return public.get_rubber_approval_controls();
  end if;
  update public.rubber_bill_approval_settings set
    admin_approval_allowance=case when p_kind='adminAllowance' then p_value else admin_approval_allowance end,
    edit_window_minutes=case when p_kind='editWindowMinutes' then p_value::integer else edit_window_minutes end,
    controls_revision=controls_revision+1,controls_updated_by_name=actor.name,controls_updated_at=clock_timestamp(),
    price_rule_revision=price_rule_revision+1 where id=true;
  return public.get_rubber_approval_controls();
end $$;

-- Existing central-price writers also preserve the new sum constraint.
alter table public.rubber_bill_approval_settings add constraint rubber_admin_approval_cap_range
  check (central_price+admin_approval_allowance<=9999999999.99);
revoke all on function public.get_rubber_approval_controls(),public.save_rubber_approval_control(text,numeric,bigint) from public,anon;
grant execute on function public.get_rubber_approval_controls(),public.save_rubber_approval_control(text,numeric,bigint) to authenticated;
notify pgrst,'reload schema';
