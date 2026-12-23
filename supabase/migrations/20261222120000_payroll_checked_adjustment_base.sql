CREATE OR REPLACE FUNCTION "public"."request_time_tracking_withdrawal_adjustment_checked"("p_withdrawal_id" "uuid", "p_target_amount" numeric, "p_expense_location_id" "uuid", "p_reason" "text", "p_expected_base_amount" numeric) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_result jsonb;
  v_base numeric;
begin
  if p_expected_base_amount is null then raise exception 'ADJUSTMENT_STALE'; end if;
  -- The existing RPC locks payroll and returns the base used for this exact
  -- adjustment. Raising here rolls back its approval, payment and audit too.
  v_result := public.request_time_tracking_withdrawal_adjustment(
    p_withdrawal_id, p_target_amount, p_expense_location_id, p_reason
  );
  v_base := case v_result->>'status'
    when 'approved' then (v_result #>> '{decision,baseAmount}')::numeric
    when 'pending' then (v_result->>'baseAmount')::numeric
  end;
  if v_base is distinct from p_expected_base_amount then raise exception 'ADJUSTMENT_STALE'; end if;
  return v_result;
end;
$$;

REVOKE ALL ON FUNCTION "public"."request_time_tracking_withdrawal_adjustment_checked"("p_withdrawal_id" "uuid", "p_target_amount" numeric, "p_expense_location_id" "uuid", "p_reason" "text", "p_expected_base_amount" numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION "public"."request_time_tracking_withdrawal_adjustment_checked"("p_withdrawal_id" "uuid", "p_target_amount" numeric, "p_expense_location_id" "uuid", "p_reason" "text", "p_expected_base_amount" numeric) TO authenticated, service_role;
