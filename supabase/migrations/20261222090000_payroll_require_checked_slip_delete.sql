-- The two-argument RPC must never interpret a missing or legacy source type
-- as permission to remove a slip. Keep slip deletion inside the checked lock.
CREATE OR REPLACE FUNCTION "public"."delete_time_tracking_payroll_slip_checked"("p_slip_id" "uuid", "p_expected" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_profile_id uuid;
  v_blocked_month text;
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

  if v_slip.status = 'APPROVED'
    and not private.is_global_time_payroll_manager()
    and v_slip.expense_location_id is not null
    and not private.can_assign_time_tracking_expense_location(v_slip.expense_location_id)
  then raise exception 'Existing expense location access denied'; end if;

  select min(newer.month) into v_blocked_month
  from public.payroll_slips newer
  where newer.profile_id = v_slip.profile_id and newer.month > v_slip.month;
  if v_blocked_month is not null then
    raise exception 'DELETE_NEWER_SLIP_FIRST:%', v_blocked_month;
  end if;

  delete from public.time_tracking_audit_logs
  where target_table = 'payroll_slips' and record_id = v_slip.id;

  perform set_config('app.time_tracking_permanent_delete_rpc', 'true', true);
  perform private.lock_report_locations(array[v_slip.expense_location_id]);
  perform private.delete_time_payroll_transfer_for_source('payroll_slip', v_slip.id);
  delete from public.payroll_slips where id = v_slip.id;
  if v_slip.status in ('PENDING','APPROVED') then
    perform private.rebuild_open_time_payroll_deductions(v_slip.profile_id,auth.uid(),'reopen');
  end if;
  return jsonb_build_object('status', 'deleted', 'sourceType', 'payroll_slip', 'sourceId', v_slip.id);
end;
$$;

CREATE OR REPLACE FUNCTION "public"."delete_time_tracking_source_permanently"("p_source_type" "text", "p_source_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_actor_id uuid := auth.uid();
  v_tx public.financial_transactions%rowtype;
  v_blocked_month text;
begin
  if v_actor_id is null or not private.is_active_user() then
    raise exception 'Authentication required';
  end if;
  if p_source_type is distinct from 'transaction' then
    raise exception 'Invalid deletion source';
  end if;

  if exists(
    select 1 from public.financial_transactions where id=p_source_id and type='ADJUSTMENT'
  ) then return private.delete_withdrawal_adjustment(p_source_id); end if;

  select * into v_tx
  from public.financial_transactions
  where id = p_source_id;
  if not found or v_tx.type not in ('DEBT', 'WITHDRAWAL') then
    raise exception 'Transaction not found';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('time-tracking:' || v_tx.profile_id::text, 0));
  select * into v_tx
  from public.financial_transactions
  where id = p_source_id
  for update;
  if not found or v_tx.type not in ('DEBT', 'WITHDRAWAL') then
    raise exception 'Transaction not found';
  end if;
  if not (
    v_tx.status = 'PENDING'
    and v_tx.type = 'WITHDRAWAL'
    and v_tx.profile_id = v_actor_id
  ) and not private.can_manage_time_payroll_profile(v_tx.profile_id) then
    raise exception 'Forbidden';
  end if;

  if v_tx.status = 'APPROVED'
    and not private.is_global_time_payroll_manager()
    and v_tx.expense_location_id is not null
    and not private.can_assign_time_tracking_expense_location(v_tx.expense_location_id)
  then raise exception 'Existing expense location access denied'; end if;

  select ps.month into v_blocked_month
  from public.payroll_slips ps
  where ps.profile_id = v_tx.profile_id
    and (
      ps.month = to_char(v_tx.effective_date, 'YYYY-MM')
      or exists (
        select 1
        from public.financial_transactions child
        where child.parent_debt_id = v_tx.id
          and child.applied_month is not null
          and ps.month = to_char(child.applied_month, 'YYYY-MM')
      )
    )
  order by ps.month
  limit 1;
  if v_blocked_month is not null then
    raise exception 'MONTH_CLOSED:%', v_blocked_month;
  end if;

  delete from public.time_tracking_audit_logs
  where target_table = 'financial_transactions'
    and (
      record_id = v_tx.id
      or record_id in (
        select id from public.financial_transactions where parent_debt_id = v_tx.id
      )
    );

  perform set_config('app.time_tracking_permanent_delete_rpc', 'true', true);
  delete from public.financial_transactions where parent_debt_id = v_tx.id;
  perform private.lock_report_locations(array[v_tx.expense_location_id]);
  perform private.delete_time_payroll_transfer_for_source('transaction', v_tx.id);
  delete from public.financial_transactions where id = v_tx.id;

  return jsonb_build_object(
    'status', 'deleted',
    'sourceType', p_source_type,
    'sourceId', p_source_id
  );
end
$$;
