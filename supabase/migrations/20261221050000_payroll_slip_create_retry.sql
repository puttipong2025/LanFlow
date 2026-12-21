-- Return the original result when a caller retries a committed payroll creation.
alter function public.create_time_tracking_payroll_slip_with_payment(uuid,text,boolean,jsonb,text,numeric)
  rename to create_time_tracking_payroll_slip_before_retry;

create function public.create_time_tracking_payroll_slip_with_payment(
  p_profile_id uuid,
  p_month text,
  p_auto_start_next_month boolean,
  p_payment jsonb,
  p_comment text,
  p_expected_net_pay numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  command_id uuid := (p_payment->>'requestId')::uuid;
  command jsonb;
  existing private.payroll_create_receipts%rowtype;
  receipt jsonb;
begin
  if actor is null or not private.has_time_payroll_manager_access()
    or not private.can_manage_time_payroll_profile(p_profile_id) then
    raise exception 'Forbidden';
  end if;

  if command_id is null then
    return public.create_time_tracking_payroll_slip_before_retry(
      p_profile_id, p_month, p_auto_start_next_month, p_payment, p_comment, p_expected_net_pay
    );
  end if;

  command := jsonb_build_object(
    'operation', 'create_payroll_slip',
    'profile', p_profile_id, 'month', p_month, 'autoStart', p_auto_start_next_month,
    'payment', p_payment, 'comment', p_comment, 'expectedNetPay', p_expected_net_pay
  );
  perform pg_advisory_xact_lock(hashtextextended(actor::text || command_id::text, 0));
  select * into existing from private.payroll_create_receipts
  where actor_id = actor and request_id = command_id;
  if found then
    if existing.payload is distinct from command then raise exception 'PAYMENT_REQUEST_CHANGED'; end if;
    if p_payment->>'expenseLocationId' is not null
      and not private.can_assign_time_tracking_expense_location((p_payment->>'expenseLocationId')::uuid) then
      raise exception 'PAYMENT_BRANCH_DENIED';
    end if;
    return existing.result;
  end if;

  receipt := public.create_time_tracking_payroll_slip_before_retry(
    p_profile_id, p_month, p_auto_start_next_month, p_payment, p_comment, p_expected_net_pay
  );
  insert into private.payroll_create_receipts (actor_id, request_id, payload, result)
  values (actor, command_id, command, receipt);
  return receipt;
end;
$$;

revoke all on function public.create_time_tracking_payroll_slip_before_retry(uuid,text,boolean,jsonb,text,numeric)
  from public, anon, authenticated;
revoke all on function public.create_time_tracking_payroll_slip_with_payment(uuid,text,boolean,jsonb,text,numeric)
  from public, anon;
grant execute on function public.create_time_tracking_payroll_slip_with_payment(uuid,text,boolean,jsonb,text,numeric)
  to authenticated;

notify pgrst, 'reload schema';
