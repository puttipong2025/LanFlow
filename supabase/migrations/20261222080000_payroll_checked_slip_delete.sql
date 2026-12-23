-- Keep the existing deletion routine responsible for report locks, transfers,
-- audit cleanup and reopening deductions. Take its locks in the same order.
create or replace function public.delete_time_tracking_payroll_slip_checked(
  p_slip_id uuid, p_expected jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  v_profile_id uuid;
  v_slip public.payroll_slips%rowtype;
begin
  if auth.uid() is null or not private.is_active_user() then
    raise exception 'Authentication required';
  end if;
  select profile_id into v_profile_id from public.payroll_slips where id = p_slip_id;
  if not found then raise exception 'PAYROLL_SLIP_STALE'; end if;
  if not private.can_manage_time_payroll_profile(v_profile_id) then raise exception 'Forbidden'; end if;

  perform pg_advisory_xact_lock(hashtextextended('time-tracking:' || v_profile_id::text, 0));
  select * into v_slip from public.payroll_slips
    where id = p_slip_id and profile_id = v_profile_id for update;
  if not found then raise exception 'PAYROLL_SLIP_STALE'; end if;
  if not private.can_manage_time_payroll_profile(v_profile_id) then raise exception 'Forbidden'; end if;
  if v_slip.cancelled_at is not null or p_expected is distinct from jsonb_build_object(
    'month', v_slip.month, 'status', v_slip.status, 'net_pay', v_slip.net_pay,
    'payment_revision', v_slip.payment_revision, 'expense_location_id', v_slip.expense_location_id
  ) then raise exception 'PAYROLL_SLIP_STALE'; end if;

  return public.delete_time_tracking_source_permanently('payroll_slip', p_slip_id);
end;
$function$;

revoke all on function public.delete_time_tracking_payroll_slip_checked(uuid,jsonb) from public, anon;
grant execute on function public.delete_time_tracking_payroll_slip_checked(uuid,jsonb) to authenticated, service_role;
