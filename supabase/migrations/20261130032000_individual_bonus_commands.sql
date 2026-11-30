create function public.get_individual_bonus_context(p_profile uuid default null,p_month text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare month date; calendar jsonb:='[]';
begin
  perform private.individual_bonus_require_manager();
  if p_month is not null then
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'BONUS_INVALID: เดือนไม่ถูกต้อง'; end if;
    month:=(p_month||'-01')::date;
  else month:=date_trunc('month',statement_timestamp() at time zone 'Asia/Bangkok')::date; end if;
  if p_profile is not null then
    if not exists(select 1 from public.profiles where id=p_profile and is_active) then raise exception 'BONUS_INVALID: ไม่พบพนักงาน'; end if;
    select jsonb_agg(jsonb_build_object('date',day::date,'status',private.individual_bonus_day(p_profile,day::date,statement_timestamp()),
      'bonusId',used.bonus_id,'locationId',used.location_id,'purchases',coalesce((
        select jsonb_agg(jsonb_build_object('locationId',x.location_id,'weight',x.weight,'pendingWeight',x.pending_weight)) from (
          select rb.location_id,sum(rb.net_weight) weight,sum(rb.net_weight) filter(where not exists(
            select 1 from public.rubber_export_items i join public.rubber_exports e on e.id=i.export_id
              where i.source_bill_id=rb.id and i.location_id=rb.location_id and i.active
              and private.branch_bonus_history(e.id) and e.current_weight>0 and e.current_weight<=e.original_weight_total)) pending_weight
          from public.rubber_bills rb where rb.bill_date=day::date and rb.record_status='active'
            and rb.source_rubber_export_id is null and rb.net_weight>0 group by rb.location_id
        ) x),'[]'::jsonb)) order by day)
      into calendar from generate_series(month,month+interval '1 month'-interval '1 day',interval '1 day') day
      left join private.individual_bonus_days used on used.profile_id=p_profile and used.work_date=day::date;
  end if;
  return jsonb_build_object('month',to_char(month,'YYYY-MM'),'calendar',calendar,
    'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id),'[]'::jsonb)
      from public.profiles p where p.is_active and exists(select 1 from public.time_payroll_active_periods a where a.profile_id=p.id)),
    'locations',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id),'[]'::jsonb) from public.locations where is_active));
exception when datetime_field_overflow then raise exception 'BONUS_INVALID: เดือนไม่ถูกต้อง';
end $$;

create function public.get_individual_bonus(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.individual_bonus_require_manager();
  select snapshot||jsonb_build_object('id',id,'createdAt',created_at) into result from public.individual_bonuses where id=p_id;
  if result is null then raise exception 'BONUS_NOT_FOUND: ไม่พบผลโบนัส'; end if;
  return result;
end $$;

create function public.list_individual_bonuses(p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.individual_bonus_require_manager();
  if (p_before is null)<>(p_before_id is null) then raise exception 'BONUS_INVALID: หน้ารายการไม่ถูกต้อง'; end if;
  with page as (select id,created_at,snapshot from public.individual_bonuses
    where p_before is null or (created_at,id)<(p_before,p_before_id) order by created_at desc,id desc limit 51)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(row order by created_at desc,id desc) from
    (select id,created_at,jsonb_build_object('id',id,'createdAt',created_at,'profileName',snapshot->>'profileName',
      'amount',snapshot->'amount','days',snapshot->'days') row from page order by created_at desc,id desc limit 50) rows),'[]'::jsonb),
    'hasMore',(select count(*)>50 from page)) into result;
  return result;
end $$;

create function public.confirm_individual_bonus(p_id uuid,p_input jsonb,p_expected text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare input jsonb:=private.individual_bonus_input(p_input); employee uuid; snap jsonb;
  receipt private.individual_bonus_receipts%rowtype; fingerprint text; locations uuid[];
begin
  perform private.individual_bonus_require_manager();
  if p_id is null or p_expected is null or p_expected !~ '^[a-f0-9]{32}$' then raise exception 'BONUS_INVALID: ข้อมูลยืนยันไม่ถูกต้อง'; end if;
  fingerprint:=md5(jsonb_build_object('input',input,'expected',p_expected)::text);
  perform pg_advisory_xact_lock(hashtextextended('individual-bonus-request:'||p_id::text,0));
  select * into receipt from private.individual_bonus_receipts where id=p_id;
  if found then
    if receipt.actor_id<>auth.uid() or receipt.fingerprint<>fingerprint then raise exception 'BONUS_CONFLICT: คำขอเดิมมีข้อมูลต่างกัน'; end if;
    if receipt.bonus_id is null then raise exception 'BONUS_CONFLICT: ผลโบนัสนี้ถูกลบแล้ว กรุณาเริ่มใหม่'; end if;
    return public.get_individual_bonus(receipt.bonus_id);
  end if;
  employee:=(input->>'profileId')::uuid;
  -- Share the attendance writers' fence; don't invent a separate employee lock.
  perform pg_advisory_xact_lock(hashtextextended('time-payroll-attendance:'||employee::text,0));
  select array_agg((v->>'locationId')::uuid order by v->>'locationId') into locations from jsonb_array_elements(input->'branches') v;
  perform private.lock_report_locations(locations);
  -- STABLE calculator observes one statement snapshot at this capture point.
  snap:=private.individual_bonus_calculate(input,clock_timestamp());
  if snap->>'fingerprint'<>p_expected then raise exception 'BONUS_SOURCE_CHANGED: ข้อมูลเปลี่ยนแล้ว กรุณาคำนวณและตรวจยอดใหม่'; end if;
  if not (snap->>'canConfirm')::boolean then raise exception 'BONUS_INVALID: %',
    (select string_agg(value,'; ') from jsonb_array_elements_text(snap->'issues')); end if;
  snap:=snap||jsonb_build_object('createdByName',(select name from public.profiles where id=auth.uid()));
  insert into public.individual_bonuses(id,profile_id,snapshot,created_by) values(p_id,employee,snap,auth.uid());
  insert into private.individual_bonus_days(bonus_id,profile_id,work_date,location_id)
    select p_id,employee,(v->>'date')::date,(v->>'locationId')::uuid from jsonb_array_elements(input->'days') v;
  insert into private.individual_bonus_exports(bonus_id,export_id)
    select distinct p_id,(p->>'exportId')::uuid from jsonb_array_elements(snap->'branches') b
    cross join lateral jsonb_array_elements(b->'purchases') p where p->>'exportId' is not null;
  insert into private.individual_bonus_receipts values(p_id,auth.uid(),fingerprint,p_id);
  return public.get_individual_bonus(p_id);
exception when unique_violation then raise exception 'BONUS_CONFLICT: วันของพนักงานนี้ถูกยืนยันแล้ว กรุณาตรวจใหม่';
end $$;

create function public.delete_individual_bonus(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare employee uuid; locations uuid[];
begin
  perform private.individual_bonus_require_manager();
  select profile_id into employee from public.individual_bonuses where id=p_id;
  if employee is null then return jsonb_build_object('deleted',true); end if;
  perform pg_advisory_xact_lock(hashtextextended('time-payroll-attendance:'||employee::text,0));
  select array_agg(distinct location_id order by location_id) into locations from private.individual_bonus_days where bonus_id=p_id;
  perform private.lock_report_locations(locations);
  delete from public.individual_bonuses where id=p_id;
  return jsonb_build_object('deleted',true);
end $$;

-- Reference guards allow many bonus owners and release only after the last one.
create function private.guard_individual_bonus_history() returns trigger
language plpgsql security definer set search_path='' as $$
declare j jsonb; export uuid;
begin
  for j in select value from jsonb_array_elements(jsonb_build_array(
    case when tg_op<>'INSERT' then to_jsonb(old) end,case when tg_op<>'DELETE' then to_jsonb(new) end)) where value<>'null'::jsonb loop
    export:=case tg_table_name when 'rubber_exports' then (j->>'id')::uuid else (j->>'source_rubber_export_id')::uuid end;
    if export is not null and exists(select 1 from private.individual_bonus_exports where export_id=export)
      and not private.branch_bonus_history(export) then raise exception 'BONUS_HISTORY_LOCKED: ต้องลบผลโบนัสที่อ้างอิงทุกคนก่อนนำ REX ออกจากประวัติ'; end if;
  end loop;
  return null;
end $$;
create constraint trigger individual_bonus_history_guard after insert or update or delete on public.rubber_exports
  deferrable initially immediate for each row execute function private.guard_individual_bonus_history();
create constraint trigger individual_bonus_history_guard after insert or update or delete on public.rubber_bills
  deferrable initially immediate for each row execute function private.guard_individual_bonus_history();
create function private.guard_individual_bonus_truncate() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from private.individual_bonus_exports) then raise exception 'BONUS_HISTORY_LOCKED: ยังมี REX อ้างอิงผลโบนัสรายบุคคล'; end if;
  return null;
end $$;
create trigger individual_bonus_truncate before truncate on public.rubber_exports for each statement execute function private.guard_individual_bonus_truncate();
create trigger individual_bonus_truncate before truncate on public.rubber_bills for each statement execute function private.guard_individual_bonus_truncate();
revoke all on function private.guard_individual_bonus_history(),private.guard_individual_bonus_truncate() from public,anon,authenticated;
revoke all on function public.get_individual_bonus_context(uuid,text),public.get_individual_bonus(uuid),
  public.list_individual_bonuses(timestamptz,uuid),public.confirm_individual_bonus(uuid,jsonb,text),public.delete_individual_bonus(uuid) from public,anon;
grant execute on function public.get_individual_bonus_context(uuid,text),public.get_individual_bonus(uuid),
  public.list_individual_bonuses(timestamptz,uuid),public.confirm_individual_bonus(uuid,jsonb,text),public.delete_individual_bonus(uuid) to authenticated;
notify pgrst,'reload schema';
