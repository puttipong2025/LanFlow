-- Keep the audit payload identical to the attendance fields actually written,
-- including calls that bypass the HTTP route. Preserve the existing writer grants.
create or replace function public.replace_time_payroll_attendance_exceptions(
  p_profile_id uuid, p_month text, p_selections jsonb, p_expected_revision text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_manage_time_payroll_profile(p_profile_id) then raise exception 'Forbidden'; end if;
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
  if p_expected_revision is null then raise exception 'ATTENDANCE_REVISION_REQUIRED'; end if;
  if jsonb_typeof(p_selections) is distinct from 'array' then raise exception 'INVALID_ATTENDANCE_SELECTIONS'; end if;
  if jsonb_array_length(p_selections) > 31 then raise exception 'INVALID_ATTENDANCE_SELECTIONS'; end if;

  perform pg_advisory_xact_lock(hashtextextended('time-payroll-attendance:'||p_profile_id::text,0));
  if p_expected_revision is distinct from private.time_payroll_attendance_revision(p_profile_id,p_month) then
    raise exception 'ATTENDANCE_STALE';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('date', item->'date', 'status', item->'status') order by ord), '[]'::jsonb)
  into p_selections
  from jsonb_array_elements(p_selections) with ordinality as selections(item, ord);
  return private.replace_time_payroll_attendance_exceptions(p_profile_id,p_month,p_selections);
end;
$$;
