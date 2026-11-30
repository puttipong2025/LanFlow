-- Standalone approval is branch-scoped; it never confers system-manager access.
alter table public.profiles
  add column can_approve_rubber_bills boolean not null default false,
  add constraint profiles_admin_only_rubber_approval
    check (role = 'admin' or not can_approve_rubber_bills);
grant select(can_approve_rubber_bills) on public.profiles to authenticated;

create function private.can_approve_rubber_bills(p_location uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active_user()
    and exists(select 1 from public.locations where id=p_location and is_active)
    and private.can_access_location(p_location)
    and (private.can_access_super_admin_features() or exists(
      select 1 from public.profiles where id=(select auth.uid())
        and role='admin' and can_approve_rubber_bills))
$$;
revoke all on function private.can_approve_rubber_bills(uuid) from public, anon;
grant execute on function private.can_approve_rubber_bills(uuid) to authenticated;

-- Worker identity comes from the existing protected queue execution context.
create function private.rubber_actor_can_approve(p_location uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.rubber_actor_location(p_location)
    and exists(select 1 from public.locations where id=p_location and is_active)
    and (private.rubber_actor_manager() or exists(
      select 1 from public.profiles where id=(select private.rubber_execution_actor())
        and is_active and role='admin' and can_approve_rubber_bills))
$$;
create function private.rubber_actor_approves_request(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.rubber_bill_approval_requests
    where id=p_request and private.rubber_actor_can_approve(location_id))
$$;
revoke all on function private.rubber_actor_can_approve(uuid),
  private.rubber_actor_approves_request(uuid) from public, anon, authenticated;

create function public.set_rubber_approval_access(p_user_id uuid, p_enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id=auth.uid() for share;
  if not private.is_active_user() or not private.can_access_super_admin_features() then
    raise exception 'FORBIDDEN: ไม่มีสิทธิ์จัดการสิทธิ์อนุมัติบิลยาง';
  end if;
  if p_enabled is null then raise exception 'ADMIN_PROFILE_INVALID: ต้องระบุสิทธิ์'; end if;
  update public.profiles set can_approve_rubber_bills=p_enabled, updated_at=now()
  where id=p_user_id and role='admin' and is_active and not can_access_super_admin_features;
  if not found then raise exception 'FORBIDDEN: ต้องเป็น Admin ที่ใช้งานอยู่และไม่ใช่ System Manager'; end if;
  return p_enabled;
end $$;
revoke all on function public.set_rubber_approval_access(uuid,boolean) from public, anon;
grant execute on function public.set_rubber_approval_access(uuid,boolean) to authenticated;

-- Reuse the existing command/approval implementations, including locks, snapshots,
-- receipts and replay guards. Patch only their authorization seams and fail on drift.
do $patch$
declare item record; body text; revised text;
begin
  for item in select * from (values
    ('public.approve_rubber_bill_approval_request(uuid)',
      'private.rubber_actor_manager()', 'private.rubber_actor_approves_request(p_request_id)'),
    ('public.approve_rubber_bill_before_commands_20261028010000(uuid)',
      'private.rubber_actor_manager()', 'private.rubber_actor_approves_request(p_request_id)'),
    ('public.delete_rubber_bill_approval_request(uuid)',
      'private.rubber_actor_manager()', 'private.rubber_actor_approves_request(p_request_id)'),
    ('public.delete_rubber_bill_before_commands_20261028010000(uuid)',
      'private.rubber_actor_manager()', 'private.rubber_actor_approves_request(p_request_id)'),
    ('public.submit_rubber_queue(jsonb)',
      'action in (''approve'',''cancel'') and not private.rubber_actor_manager()',
      'action in (''approve'',''cancel'') and not private.rubber_actor_can_approve(loc)'),
    ('private.process_rubber_queue_batch(integer,uuid)',
      'j.action in (''approve'',''cancel'') and not private.rubber_actor_manager()',
      'j.action in (''approve'',''cancel'') and not private.rubber_actor_can_approve(j.location_id)'),
    ('public.get_rubber_bill_operational_feed_v2(uuid,text,text,text,timestamp with time zone,text,integer)',
      'p.role = ''super_admin'' or p.can_access_super_admin_features = true',
      'private.can_approve_rubber_bills(p_location_id)'),
    ('public.get_rubber_bill_work_counts(uuid)',
      'p.role = ''super_admin'' or p.can_access_super_admin_features = true',
      'private.can_approve_rubber_bills(p_location_id)'),
    ('public.get_actionable_badge_counts()',
      'private.can_access_super_admin_features() and w.work_kind=''pending_approval''',
      'private.can_approve_rubber_bills(j.location_id) and w.work_kind=''pending_approval'''),
    ('public.get_actionable_badge_counts_before_withdrawal_adjustments()',
      'v_can_manage_system and w.work_kind = ''pending_approval''',
      'private.can_approve_rubber_bills(al.location_id) and w.work_kind = ''pending_approval''')
  ) as patches(signature, old_text, new_text) loop
    body := pg_get_functiondef(item.signature::regprocedure);
    revised := replace(body, item.old_text, item.new_text);
    if revised = body then raise exception 'Approval authorization seam changed: %', item.signature; end if;
    execute revised;
  end loop;
end $patch$;

drop policy "system managers read rubber bill approval requests" on public.rubber_bill_approval_requests;
create policy "rubber approvers read assigned requests" on public.rubber_bill_approval_requests
for select to authenticated using (
  private.can_approve_rubber_bills(location_id)
  and private.history_terminal_row_visible(request_status, coalesce(approved_at,requested_at))
);

-- Name-only endpoint: there is no target argument or branch/role update path.
create function public.update_super_admin_self_name(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor public.profiles%rowtype; normalized text; audit_id uuid;
begin
  select * into actor from public.profiles where id=auth.uid() for update;
  if actor.id is null or actor.role<>'super_admin' or not actor.is_active
      or not private.is_active_user() then
    raise exception 'FORBIDDEN: เฉพาะ Super Admin เท่านั้นที่แก้ชื่อบัญชีตัวเองได้';
  end if;
  normalized := regexp_replace(btrim(coalesce(p_name,'')), '[[:space:]]+', ' ', 'g');
  if normalized='' or char_length(normalized)>100 then
    raise exception 'ADMIN_PROFILE_INVALID: ชื่อต้องมี 1-100 ตัวอักษร';
  end if;
  update public.profiles set name=normalized, updated_at=now() where id=actor.id;
  insert into public.admin_account_audit_logs(
    actor_user_id,target_user_id,action,status,old_data,new_data,completed_at
  ) values (actor.id,actor.id,'profile_update','succeeded',
    jsonb_build_object('name',actor.name),jsonb_build_object('name',normalized),now())
  returning id into audit_id;
  return jsonb_build_object('id',actor.id,'name',normalized,'auditId',audit_id);
end $$;
revoke all on function public.update_super_admin_self_name(text) from public, anon;
grant execute on function public.update_super_admin_self_name(text) to authenticated;

notify pgrst, 'reload schema';
