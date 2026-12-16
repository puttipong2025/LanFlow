-- Extend the existing phone-change boundary; preserve identity, audit and revocation.
create or replace function public.prepare_sms_phone_change(p_actor uuid,p_target uuid,p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles where id=p_actor and role='super_admin' and is_active) then raise exception 'FORBIDDEN'; end if;
  if p_phone is null or p_phone !~ '^(66[689][0-9]{8}|856(20[0-9]{8}|30[0-9]{7,8}))$'
    or exists(select 1 from auth.users where phone=p_phone and id<>p_target) then raise exception 'INVALID_PHONE'; end if;
  insert into private.sms_phone_changes values(p_target,p_actor,p_phone,clock_timestamp()+interval '1 minute')
    on conflict(user_id) do update set actor_id=excluded.actor_id,phone=excluded.phone,expires_at=excluded.expires_at;
end $$;

create or replace function private.guard_sms_phone_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare change private.sms_phone_changes%rowtype;
begin
  if new.phone is not distinct from old.phone and new.phone_change is not distinct from old.phone_change then return new; end if;
  select * into change from private.sms_phone_changes where user_id=old.id for update;
  if change.user_id is null or change.expires_at<=clock_timestamp() or new.phone is null or new.phone is distinct from change.phone
    or not exists(select 1 from public.profiles where id=change.actor_id and role='super_admin' and is_active) then
    raise exception 'PHONE_CHANGE_REQUIRES_SUPER_ADMIN'; end if;
  if new.phone is distinct from old.phone then
    update public.profiles set phone=case when new.phone ~ '^66[0-9]{9}$'
      then '0'||substring(new.phone from 3) else '+'||new.phone end,updated_at=now() where id=new.id;
    insert into private.sms_account_security(user_id,revoked_before) values(new.id,clock_timestamp())
      on conflict(user_id) do update set revoked_before=clock_timestamp(),generation=private.sms_account_security.generation+1;
    delete from private.sms_login_challenges where user_id=new.id;
    insert into private.sms_security_audit(actor_id,target_id,action,old_value,new_value)
      values(change.actor_id,new.id,'phone_change',old.phone,new.phone);
    delete from private.sms_phone_changes where user_id=new.id;
  end if;
  return new;
end $$;

-- CREATE OR REPLACE preserves the established owner/ACL and the existing trigger.
revoke all on function public.prepare_sms_phone_change(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.prepare_sms_phone_change(uuid,uuid,text) to service_role;
revoke all on function private.guard_sms_phone_change() from public,anon,authenticated;
