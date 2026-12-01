-- Calendar attendance is informational only; selection and calculation stay independent.
-- No calculator, receipt, claim, payroll write or lock changes.
create or replace function public.get_individual_bonus_context(p_profile uuid default null,p_month text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare month date; calendar jsonb:='[]'; eligible_through date;
  bangkok_now timestamp:=statement_timestamp() at time zone 'Asia/Bangkok';
begin
  perform private.individual_bonus_require_manager();
  if p_month is not null then
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'BONUS_INVALID: เดือนไม่ถูกต้อง'; end if;
    month:=(p_month||'-01')::date;
  else month:=date_trunc('month',statement_timestamp() at time zone 'Asia/Bangkok')::date; end if;
  if p_profile is not null then
    if not exists(select 1 from public.profiles where id=p_profile and is_active) then raise exception 'BONUS_INVALID: ไม่พบพนักงาน'; end if;
    select case when bangkok_now::time>=s.workday_end_time then bangkok_now::date
      else bangkok_now::date-1 end into eligible_through from private.effective_time_payroll_settings() s;
    select jsonb_agg(jsonb_build_object('date',day::date,
      'attendanceStatus',case when day::date>eligible_through or not exists(
        select 1 from public.time_payroll_active_periods ap where ap.profile_id=p_profile
          and ap.start_on<=day::date and (ap.end_on is null or ap.end_on>=day::date)) then 'NO_DATA'
        else coalesce(attendance.status,'FULL') end,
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
      left join private.individual_bonus_days used on used.profile_id=p_profile and used.work_date=day::date
      left join public.time_payroll_attendance_exceptions attendance on attendance.profile_id=p_profile and attendance.work_date=day::date;
  end if;
  return jsonb_build_object('month',to_char(month,'YYYY-MM'),'calendar',calendar,
    'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id),'[]'::jsonb)
      from public.profiles p where p.is_active),
    'locations',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id),'[]'::jsonb) from public.locations where is_active));
exception when datetime_field_overflow then raise exception 'BONUS_INVALID: เดือนไม่ถูกต้อง';
end $$;


