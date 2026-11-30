-- Keep the direct RPC consistent with the shared route/client name contract.
-- Trim after whitespace collapse so tabs/newlines cannot become a blank name.
create or replace function public.update_super_admin_self_name(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor public.profiles%rowtype; normalized text; audit_id uuid;
begin
  select * into actor from public.profiles where id=auth.uid() for update;
  if actor.id is null or actor.role<>'super_admin' or not actor.is_active
      or not private.is_active_user() then
    raise exception 'FORBIDDEN: เฉพาะ Super Admin เท่านั้นที่แก้ชื่อบัญชีตัวเองได้';
  end if;
  normalized := btrim(regexp_replace(replace(coalesce(p_name,''),chr(65279),' '), '[[:space:]]+', ' ', 'g'));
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
