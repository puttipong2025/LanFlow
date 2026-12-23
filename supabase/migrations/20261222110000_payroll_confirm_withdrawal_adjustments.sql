-- Confirm the displayed amount and child adjustments before deleting the source.
CREATE OR REPLACE FUNCTION "public"."delete_time_tracking_transaction_checked"("p_transaction_id" "uuid", "p_expected" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_actor_id uuid := auth.uid();
  v_profile_id uuid;
  v_tx public.financial_transactions%rowtype;
  v_confirmed jsonb;
  v_latest_id uuid;
  v_target numeric;
  v_pending_id uuid;
  v_blocked_month text;
begin
  if v_actor_id is null or not private.is_active_user() then
    raise exception 'Authentication required';
  end if;
  select profile_id into v_profile_id
  from public.financial_transactions
  where id = p_transaction_id and type in ('DEBT', 'WITHDRAWAL');
  if not found then
    raise exception 'Transaction not found';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('time-tracking:' || v_profile_id::text, 0));
  select * into v_tx
  from public.financial_transactions
  where id = p_transaction_id and profile_id = v_profile_id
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

  v_confirmed := jsonb_build_object(
    'type', v_tx.type, 'status', v_tx.status, 'amount', v_tx.amount,
    'payment_revision', v_tx.payment_revision, 'expense_location_id', v_tx.expense_location_id
  );
  if v_tx.type = 'WITHDRAWAL' and v_tx.status = 'APPROVED' then
    -- Match get_withdrawal_adjustment_summaries, scoped to the locked withdrawal.
    select id, amount into v_latest_id, v_target
    from public.financial_transactions
    where parent_debt_id = v_tx.id and type = 'ADJUSTMENT'
      and status = 'APPROVED' and cancelled_at is null
    order by approved_at desc nulls last, created_at desc, id desc limit 1;

    select id into v_pending_id
    from public.financial_transactions
    where parent_debt_id = v_tx.id and type = 'ADJUSTMENT'
      and status = 'PENDING' and cancelled_at is null
    order by created_at desc, id desc limit 1;

    v_confirmed := v_confirmed || jsonb_build_object(
      'latestTarget', coalesce(v_target, v_tx.amount),
      'latestApprovedAdjustmentId', v_latest_id, 'pendingAdjustmentId', v_pending_id
    );
  end if;
  if v_tx.cancelled_at is not null or p_expected is distinct from v_confirmed then
    raise exception 'PAYROLL_TRANSACTION_STALE';
  end if;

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
    'sourceType', 'transaction',
    'sourceId', p_transaction_id
  );
end
$$;
