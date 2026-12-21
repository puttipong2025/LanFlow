-- A committed payment change can be acknowledged again without repeating writes.
create or replace function public.change_time_tracking_payment(
  p_source_type text,
  p_source_id uuid,
  p_payment jsonb,
  p_comment text default null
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
  v_profile_id uuid;
  v_existing_location_id uuid;
  receipt jsonb;
begin
  if actor is null or not private.has_time_payroll_manager_access() then
    raise exception 'Forbidden';
  end if;
  if p_source_type = 'transaction' then
    select profile_id into v_profile_id
    from public.financial_transactions where id = p_source_id;
  elsif p_source_type = 'payroll_slip' then
    select profile_id into v_profile_id
    from public.payroll_slips where id = p_source_id;
  else
    raise exception 'PAYMENT_INVALID_SOURCE';
  end if;
  if v_profile_id is null or not private.can_manage_time_payroll_profile(v_profile_id) then
    raise exception 'Forbidden';
  end if;

  -- Acquire command and employee locks in the same order as payment creation.
  if command_id is not null then
    command := jsonb_build_object(
      'operation', 'change_payment', 'sourceType', p_source_type, 'sourceId', p_source_id,
      'payment', p_payment, 'comment', p_comment
    );
    perform pg_advisory_xact_lock(hashtextextended(actor::text || command_id::text, 0));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('time-tracking:' || v_profile_id::text, 0));
  if p_source_type = 'transaction' then
    select expense_location_id into v_existing_location_id
    from public.financial_transactions where id = p_source_id;
  else
    select expense_location_id into v_existing_location_id
    from public.payroll_slips where id = p_source_id;
  end if;
  if not found then raise exception 'PAYMENT_SOURCE_NOT_FOUND'; end if;
  if not private.is_global_time_payroll_manager()
    and v_existing_location_id is not null
    and not private.can_assign_time_tracking_expense_location(v_existing_location_id) then
    raise exception 'Existing expense location access denied';
  end if;

  if command_id is not null then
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
  end if;

  receipt := jsonb_build_object(
    'status', 'updated',
    'payment', private.apply_time_payroll_payment(p_source_type, p_source_id, p_payment, true, p_comment)
  );
  if command_id is not null then
    insert into private.payroll_create_receipts (actor_id, request_id, payload, result)
    values (actor, command_id, command, receipt);
  end if;
  return receipt;
end;
$$;
