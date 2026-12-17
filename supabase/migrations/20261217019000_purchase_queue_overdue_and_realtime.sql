-- ADR 0140/0141. Only a protected worker may use the admission exception.
create or replace function private.purchase_admitted_before_cash_lock(p_location uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select j.action='create' and j.location_id=p_location
    and j.accepted_at < (private.cash_count_lock_state(p_location,clock_timestamp())->>'lockAt')::timestamptz
    from private.rubber_execution_job() j),false)
$$;
revoke all on function private.purchase_admitted_before_cash_lock(uuid) from public,anon,authenticated;

do $migration$
declare body text; needle text;
begin
  body:=pg_get_functiondef('private.process_rubber_queue_batch(integer,uuid)'::regprocedure);
  needle:='or coalesce((private.cash_count_lock_state(j.location_id,clock_timestamp())->>''locked'')::boolean,false) then';
  if position(needle in body)=0 then raise exception 'Queue lock guard changed'; end if;
  body:=replace(body,needle,'or (coalesce((private.cash_count_lock_state(j.location_id,clock_timestamp())->>''locked'')::boolean,false)
    and not private.purchase_admitted_before_cash_lock(j.location_id)) then');
  needle:='case when next_state=''paused'' then 30';
  if position(needle in body)=0 then raise exception 'Queue retry guard changed'; end if;
  body:=replace(body,needle,'case when next_state=''paused'' and code=''CASH_COUNT_PAUSED'' then 900 when next_state=''paused'' then 30');
  execute body;
  body:=pg_get_functiondef('private.guard_cash_count_movement()'::regprocedure);
  needle:='if coalesce((private.cash_count_lock_state(loc,clock_timestamp())->>''locked'')::boolean,false) then';
  if position(needle in body)=0 then raise exception 'Movement lock guard changed'; end if;
  body:=replace(body,needle,'if coalesce((private.cash_count_lock_state(loc,clock_timestamp())->>''locked'')::boolean,false)
    and not (tg_table_name in (''rubber_bills'',''rubber_bill_items'',''financial_transactions'')
      and private.purchase_admitted_before_cash_lock(loc)) then');
  execute body;
end $migration$;

-- Persistent wake survives a closed tab and does not reset unrelated failures.
create or replace function private.wake_cash_paused_purchase_jobs()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_report_locations(array[new.location_id]);
  update private.rubber_queue_jobs set next_attempt_at=clock_timestamp(),version=version+1
    where location_id=new.location_id and state='paused' and error_code='CASH_COUNT_PAUSED';
  return new;
end $$;
revoke all on function private.wake_cash_paused_purchase_jobs() from public,anon,authenticated;
create trigger wake_purchase_after_cash_unlock after update of unlocked_until on public.cash_count_alert_members
for each row when (new.unlocked_until is distinct from old.unlocked_until and new.unlocked_until is not null)
execute function private.wake_cash_paused_purchase_jobs();
create trigger wake_purchase_after_cash_session after update of status on public.cash_count_sessions
for each row when (old.status='active' and new.status<>'active')
execute function private.wake_cash_paused_purchase_jobs();

-- Signals carry no bill/customer data. API reads remain authoritative.
create or replace function private.broadcast_purchase_queue_change()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and (new.state,new.error_code,new.result) is not distinct from (old.state,old.error_code,old.result) then
    return new;
  end if;
  begin
    perform realtime.send('{}'::jsonb,'changed','purchase-queue:'||new.location_id||':'||new.product_type,true);
  exception when others then
    -- Notifications are optional. Polling recovers a committed result.
    null;
  end;
  return new;
end $$;
revoke all on function private.broadcast_purchase_queue_change() from public,anon,authenticated;
create trigger broadcast_purchase_queue_change after insert or update on private.rubber_queue_jobs
for each row execute function private.broadcast_purchase_queue_change();

create or replace function private.can_receive_purchase_queue_topic(p_topic text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare parts text[];
begin
  parts:=string_to_array(p_topic,':');
  if array_length(parts,1)<>3 or parts[1]<>'purchase-queue'
    or parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or parts[3] not in ('rubber','cassava','dried_cassava') then return false; end if;
  return private.is_active_user() and private.can_access_location(parts[2]::uuid)
    and exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','super_admin'));
end $$;
revoke all on function private.can_receive_purchase_queue_topic(text) from public,anon;
grant execute on function private.can_receive_purchase_queue_topic(text) to authenticated;
create policy purchase_queue_receive on realtime.messages for select to authenticated
using (extension='broadcast' and private.can_receive_purchase_queue_topic(realtime.topic()));
