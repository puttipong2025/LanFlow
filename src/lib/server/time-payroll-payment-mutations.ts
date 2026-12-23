import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTimePayrollPayment } from "@/lib/time-tracking/payment-allocation";
import { isUuid } from "@/lib/validation/primitives";
import { isOptionalPayrollText } from "@/lib/time-tracking/validation";

export function parseTimePayrollPaymentChange(payload: Record<string, unknown>) {
  if ((payload.source_type !== "transaction" && payload.source_type !== "payroll_slip")
    || !isUuid(payload.source_id) || payload.expense_location_id !== undefined
    || !isOptionalPayrollText(payload.admin_comment)) return null;
  return parseTimePayrollPayment(payload.payment);
}

export function parsePayrollSlipCreationPayment(payload: Record<string, unknown>) {
  const net = payload.expected_net_pay;
  if (typeof net !== "number" || !Number.isSafeInteger(net) || net < 0) return null;
  if (net === 0) return payload.payment == null ? { payment: null } : null;
  const payment = parseTimePayrollPayment(payload.payment);
  return payment?.expectedSourceAmount === net ? { payment } : null;
}

export function createTimePayrollTransaction(
  supabase: SupabaseClient,
  action: "CREATE_DEBT" | "ADMIN_REQUEST_WITHDRAWAL",
  payload: Record<string, any>,
) {
  if (action === "ADMIN_REQUEST_WITHDRAWAL") {
    return supabase.rpc("create_time_tracking_withdrawal_with_payment", {
      p_profile_id: payload.user_id, p_amount: payload.amount,
      p_effective_date: payload.effective_date, p_description: payload.description || null,
      p_payment: payload.payment, p_comment: payload.admin_comment ?? null,
    });
  }
  return supabase.rpc("create_time_tracking_transaction", {
    p_profile_id: payload.user_id,
    p_type: "DEBT",
    p_amount: payload.amount, p_effective_date: payload.effective_date,
    p_description: payload.description || null,
    p_expense_location_id: null,
    p_comment: payload.admin_comment ?? null,
  });
}

export function decideTimePayrollPayment(
  supabase: SupabaseClient,
  sourceType: "transaction" | "payroll_slip",
  sourceId: string,
  payload: Record<string, any>,
) {
  if (payload.status === "APPROVED") {
    return supabase.rpc("decide_time_tracking_approval_with_payment", {
      p_source_type: sourceType, p_source_id: sourceId, p_decision: payload.status,
      p_comment: payload.admin_comment || null, p_payment: payload.payment,
    });
  }
  return supabase.rpc("decide_time_tracking_approval", {
    p_source_type: sourceType, p_source_id: sourceId, p_decision: payload.status,
    p_comment: payload.admin_comment || null,
    p_expense_location_id: null,
  });
}

export function changeTimePayrollPayment(supabase: SupabaseClient, payload: Record<string, any>) {
  return supabase.rpc("change_time_tracking_payment", {
    p_source_type: payload.source_type, p_source_id: payload.source_id,
    p_payment: payload.payment, p_comment: payload.admin_comment || null,
  });
}

export function createTimePayrollSlip(supabase: SupabaseClient, payload: Record<string, any>) {
  const base = {
    p_profile_id: payload.user_id, p_month: payload.month,
    p_auto_start_next_month: false, p_comment: payload.admin_comment ?? null,
    p_expected_net_pay: payload.expected_net_pay ?? null,
  };
  return supabase.rpc("create_time_tracking_payroll_slip_with_payment", {
    ...base,
    p_payment: payload.payment ?? null,
  });
}
