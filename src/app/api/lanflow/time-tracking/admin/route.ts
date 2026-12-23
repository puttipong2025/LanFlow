import { NextRequest, NextResponse } from "next/server";
import { rpcConnectionFailure, rpcErrorMessage, rpcErrorStatus } from "@/lib/server/time-payroll-rpc-errors";
import { bangkokDateString } from "@/lib/bangkok-date";
import { requireAuth } from "@/lib/server/auth";
import { readActionablePendingAdjustments } from "@/lib/server/time-payroll-pending-adjustments";
import { readManagerOverview, readPayrollSlipHistory } from "@/lib/server/time-payroll-readback";
import { mapTimePayrollPaymentRpcError } from "@/lib/server/time-payroll-payment-errors";
import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { changeTimePayrollPayment, createTimePayrollSlip, createTimePayrollTransaction, decideTimePayrollPayment, parsePayrollSlipCreationPayment, parseTimePayrollPaymentChange } from "@/lib/server/time-payroll-payment-mutations";
import { parseTimePayrollPayment } from "@/lib/time-tracking/payment-allocation";
import { isExtraCreationReceipt, isExtraDeletionReceipt, isExtraReversalPreview } from "@/lib/time-tracking/extra-receipts";
import { readAllSupabaseRows } from "@/lib/supabase-pages";
import { isPayrollAuditHistory } from "@/lib/time-tracking/audit-history";
import { buildPayrollPeriodState, type PayrollPeriodRow } from "@/lib/time-tracking/period-state";
import { parseDailyWageInput } from "@/lib/time-tracking/wage";
import { isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import { isAdjustmentTarget, isOptionalPayrollText, isPayrollMoney, isPayrollMonth, isPayrollNote, PAYROLL_NOTE_ERROR } from "@/lib/time-tracking/validation";
import { isExpenseLocationChangeReceipt, isPayrollExtraHistory, isTimePayrollPaymentChangeReceipt, unconfirmedTimePayrollMutation } from "@/lib/server/time-payroll-mutation-receipts";
import { isWageRecalculationResult } from "@/lib/time-tracking/wage-recalculation";
import { isAdjustmentDecisionReceipt, isCreatedPayrollSlipReceipt, isCreatedWithdrawalReceipt, isDeletedTimePayrollSourceReceipt, isNewTimePayrollRequestReceipt, isPayrollSlipPreview, isTimePayrollApprovalReceipt, slipDeletionSnapshot, transactionDeletionSnapshot } from "@/lib/time-tracking/slip-receipts";
import { readTimeTrackingActionRequest } from "../action-request";
import { isPayrollConfigUpdateReceipt, isIsoDate, parseAttendanceSelections, WORKDAY_END_TIME } from "@/lib/time-tracking/attendance-validation";
export const dynamic = "force-dynamic";
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
function hasAttendanceDeductions(data: unknown): data is Record<string, unknown> {
  return isJsonObject(data) && typeof data.deductionsChanged === "boolean"
    && isPayrollMoney(data.oldOpenDeduction) && isPayrollMoney(data.newOpenDeduction);
}

function rpcFailure(error: { message: string; code?: string }) {
  const connectionFailure = rpcConnectionFailure(error); if (connectionFailure) return connectionFailure;
  const locked = cashCountLockResponse(error.message); if (locked) return locked;
  const conflicts = {
    PAYROLL_SLIP_STALE: "ข้อมูลสลิปเปลี่ยนแล้ว กรุณายกเลิกและตรวจสอบรายการล่าสุด",
    EXTRA_STALE: "ยอดค้างหรือวิธีจ่ายเปลี่ยนแล้ว กรุณาตรวจยอดใหม่",
    EXTRA_NOT_LATEST: "ลบได้เฉพาะเงินพิเศษรายการล่าสุด กรุณาตรวจประวัติอีกครั้ง",
    EXTRA_SOURCE_IN_USE: "มีเงินพิเศษหักรายการนี้แล้ว กรุณาตรวจประวัติเงินพิเศษ",
    EXTRA_INVALID: "ข้อมูลเงินพิเศษไม่ถูกต้อง",
  };
  for (const [code, message] of Object.entries(conflicts)) {
    if (error.message.includes(code)) return NextResponse.json({ code, error: message }, { status: 409 });
  }
  const paymentError = mapTimePayrollPaymentRpcError(error.message);
  const code = error.message.match(/ATTENDANCE_STALE|ATTENDANCE_REVISION_REQUIRED|WAGE_PREVIEW_STALE|WAGE_PREVIEW_REQUIRED|PAYMENT_REQUEST_CHANGED/)?.[0] ?? null;
  return NextResponse.json(
    { error: paymentError?.message ?? rpcErrorMessage(error.message), ...(code ? { code } : {}) },
    { status: paymentError?.status ?? rpcErrorStatus(error.message) },
  );
}
type UserLocationAssignment = {
  location_id: string;
  is_primary: boolean;
  locations: { is_active: boolean } | Array<{ is_active: boolean }> | null;
};

function activePrimaryLocationId(assignments: UserLocationAssignment[] | null | undefined) {
  return assignments?.find((assignment) => {
    const linkedLocations = Array.isArray(assignment.locations)
      ? assignment.locations
      : [assignment.locations];
    return assignment.is_primary === true
      && linkedLocations.some((location) => location?.is_active === true);
  })?.location_id ?? null;
}

export async function GET(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  if (!result.auth.canManageTimePayroll) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    const [
      userRows,
      pendingTransactions,
      pendingAdjustments,
      pendingSlips,
      paymentLocationsResult,
      settingsResult,
      activePeriods,
      managerOverviewResult,
    ] = await Promise.all([
      readAllSupabaseRows((from, to) => result.supabase.from("profiles").select(`
          id, name, phone, daily_wage, monthly_wage, role, is_active, can_access_super_admin_features,
          user_locations!user_locations_user_id_fkey(location_id, is_primary, locations!inner(is_active))
        `)
        .order("id", { ascending: true })
        .range(from, to)),
      readAllSupabaseRows((from, to) => result.supabase
        .from("financial_transactions")
        .select("profile_id")
        .eq("status", "PENDING").is("cancelled_at", null)
        .in("type", ["DEBT", "WITHDRAWAL"])
        .order("id", { ascending: true })
        .range(from, to)),
      readActionablePendingAdjustments(result.supabase),
      readAllSupabaseRows((from, to) => result.supabase
        .from("payroll_slips")
        .select("profile_id")
        .eq("status", "PENDING").is("cancelled_at", null)
        .order("id", { ascending: true })
        .range(from, to)),
      result.supabase.rpc("get_time_payroll_payment_locations"),
      result.supabase.rpc("get_time_payroll_settings"),
      readAllSupabaseRows((from, to) => result.supabase
        .from("time_payroll_active_periods")
        .select("id, profile_id, start_on, end_on, scheduled_action, scheduled_effective_on, scheduled_activation_on")
        .order("start_on", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)),
      result.supabase.rpc("get_time_payroll_manager_overview"),
    ]);

    if (paymentLocationsResult.error) throw paymentLocationsResult.error;
    if (settingsResult.error) throw settingsResult.error;
    if (managerOverviewResult.error) throw managerOverviewResult.error;

    const users = userRows.filter((user) => {
      if (!user.is_active) return false;
      if (result.auth.canAccessSystemManager) return true;
      const primaryLocationId = activePrimaryLocationId(user.user_locations);
      return ["user", "admin"].includes(user.role)
        && user.can_access_super_admin_features !== true
        && !!primaryLocationId
        && result.auth.locationIds.includes(primaryLocationId);
    });
    const allowedUserIds = new Set(users.map((user) => user.id));
    const managerOverview = readManagerOverview(managerOverviewResult.data);
    if (!managerOverview || users.some(user => !managerOverview.has(user.id))) {
      return NextResponse.json({ error: "ข้อมูลหนี้และสลิปไม่ครบ กรุณาโหลดใหม่" }, { status: 503 });
    }
    const periodsByUser = new Map<string, PayrollPeriodRow[]>();
    for (const period of activePeriods) {
      const periods = periodsByUser.get(period.profile_id) || [];
      periods.push(period as PayrollPeriodRow);
      periodsByUser.set(period.profile_id, periods);
    }
    const today = bangkokDateString();

    return NextResponse.json({
      settings: settingsResult.data,
      permissions: {
        canManage: result.auth.canManageTimePayroll,
        canDecide: true,
        canConfigure: true,
        canManageCompensation: result.auth.canAccessSystemManager,
        canEditGlobalConfig: result.auth.role === "super_admin",
        canViewAudit: result.auth.canAccessSystemManager,
      },
      users: users.map((user) => {
        const overview = managerOverview.get(user.id)!;
        const periodState = buildPayrollPeriodState(periodsByUser.get(user.id) || [], today);
        return {
          ...user,
          primary_location_id: activePrimaryLocationId(user.user_locations),
          user_locations: undefined,
          debt_remaining_amount: overview.debtAmount,
          missing_payroll_months: overview.missingPayrollMonths,
          period_state: periodState,
        };
      }),
      pendingTransactions: [...pendingTransactions, ...pendingAdjustments]
        .filter((item) => allowedUserIds.has(item.profile_id)),
      pendingSlips: pendingSlips.filter((item) => allowedUserIds.has(item.profile_id)),
      admins: result.auth.canAccessSystemManager ? userRows
        .filter((profile) => profile.role === "admin" || profile.role === "super_admin")
        .map(({ id, name }) => ({ id, name })) : [],
      paymentLocations: (paymentLocationsResult.data || []).map((location: Record<string, unknown>) => ({ ...location, kipSettings: { visible: location.show_kip_ui === true, rate: Number(location.kip_exchange_rate || 0), revision: Number(location.kip_ui_revision || 0) } })),
    });
  } catch (error) {
    if (
      error && typeof error === "object"
      && "message" in error && typeof error.message === "string"
      && [401, 403].includes(rpcErrorStatus(error.message))
    ) {
      return rpcFailure({ message: error.message });
    }
    console.error("Failed to load admin time/payroll data:", error);
    return NextResponse.json(
      { error: "โหลดข้อมูลจัดการเงินเดือนไม่สำเร็จ" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  if (!result.auth.canManageTimePayroll) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const body = await readTimeTrackingActionRequest(request);
  if (!body) return NextResponse.json({ error: "ข้อมูลคำขอไม่ถูกต้อง" }, { status: 400 });
  const payload = body.payload;
  const supabase = result.supabase;

  try {
    const wageAction = ["PREVIEW_WAGE_RECALCULATION", "COMMIT_WAGE_RECALCULATION", "UPDATE_WAGE"].includes(body.action);
    if ((body.action === "EXTRA_PAY" || wageAction) && !result.auth.canAccessSystemManager) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }
    if (wageAction && payload.monthly !== undefined &&
        (typeof payload.monthly !== "boolean" || (body.action === "UPDATE_WAGE" && payload.monthly))) {
      return NextResponse.json({ error: "ประเภทค่าแรงไม่ถูกต้อง" }, { status: 400 });
    }
    if (wageAction && payload.monthly === true &&
        (typeof payload.daily_wage !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(payload.daily_wage.trim()))) {
      return NextResponse.json({ error: "ค่าแรงรายเดือนต้องมีทศนิยมไม่เกิน 2 ตำแหน่ง" }, { status: 400 });
    }
    if (body.action === "EXTRA_PAY") {
      const { user_id, operation, ...input } = payload;
      const { amount, version, id, requestId, comment, payment } = input;
      if (operation === "create" && !isPayrollNote(comment)) {
        return NextResponse.json({ error: "หมายเหตุเงินพิเศษต้องเป็นข้อความที่ถูกต้องและยาวไม่เกิน 500 ตัวอักษร" }, { status: 400 });
      }
      const writing = operation === "create" || operation === "delete";
      const payout = operation === "create" && payment != null ? parseTimePayrollPayment(payment) : null;
      if (!isUuid(user_id) || !["list", "create", "preview_delete", "delete"].includes(operation)
        || (writing && (!isUuid(requestId) || typeof version !== "string" || !/^[a-f0-9]{32}$/.test(version)))
        || (operation.includes("delete") && !isUuid(id))
        || (operation === "create" && (!isPayrollMoney(amount) || amount === 0 || amount > 1e9
          || (payment !== null && (!payout || !isPayrollMoney(payout.expectedSourceAmount)
            || payout.expectedSourceAmount === 0 || payout.expectedSourceAmount > amount))))
        || Object.keys(input).some(key => !(operation === "create"
          ? ["requestId", "version", "amount", "payment", "comment"]
          : operation === "delete" ? ["id", "requestId", "version"] : operation === "preview_delete" ? ["id"] : []).includes(key))) {
        return NextResponse.json({ error: "ข้อมูลเงินพิเศษไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("time_payroll_extra", {
        p_profile: user_id, p_action: operation, p_input: input,
      });
      if (error) return rpcFailure(error);
      if ((operation === "create" && !isExtraCreationReceipt(data, amount, payout?.expectedSourceAmount ?? 0))
        || (operation === "list" && !isPayrollExtraHistory(data, true))
        || (operation === "preview_delete" && !isExtraReversalPreview(data, id))
        || (operation === "delete" && !isExtraDeletionReceipt(data, id))) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ result: data });
    }
    if (body.action === "GET_AUDIT_LOGS") {
      if (!result.auth.canAccessSystemManager) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
      if (payload.admin_user_id != null && !isUuid(payload.admin_user_id)) {
        return NextResponse.json({ error: "ตัวกรองประวัติไม่ถูกต้อง" }, { status: 400 });
      }
      const { admin_user_id } = payload;
      let query = supabase
        .from("time_tracking_audit_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(100);
      if (admin_user_id) query = query.eq("admin_id", admin_user_id);
      const { data, error } = await query;
      if (error) throw error;
      if (!isPayrollAuditHistory(data, admin_user_id)) {
        return NextResponse.json({ error: "โหลดประวัติไม่สำเร็จ" }, { status: 503 });
      }
      return NextResponse.json({ logs: data });
    }

    if (body.action === "CREATE_DEBT" || body.action === "ADMIN_REQUEST_WITHDRAWAL") {
      const { user_id, amount, effective_date, description } = payload;
      if (!isPayrollMoney(amount) || amount === 0) {
        return NextResponse.json({ error: rpcErrorMessage("INVALID_AMOUNT") }, { status: 400 });
      }
      if (!isUuid(user_id) || !isIsoDate(effective_date)
        || !isOptionalPayrollText(description)
        || payload.expense_location_id !== undefined
        || (body.action === "CREATE_DEBT" && payload.payment !== undefined)
        || !isOptionalPayrollText(payload.admin_comment)) {
        return NextResponse.json({ error: "ข้อมูลรายการไม่ถูกต้อง" }, { status: 400 });
      }
      const expectedPayment = body.action === "ADMIN_REQUEST_WITHDRAWAL" ? parseTimePayrollPayment(payload.payment) : null;
      if (body.action === "ADMIN_REQUEST_WITHDRAWAL" && expectedPayment?.expectedSourceAmount !== amount) {
        return NextResponse.json({ error: "ข้อมูลวิธีจ่ายไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await createTimePayrollTransaction(supabase, body.action, payload);
      if (error) return rpcFailure(error);
      if (!isCreatedWithdrawalReceipt(data, expectedPayment)) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT") {
      const { withdrawal_id, expected_base_amount, target_amount, expense_location_id, reason } = payload;
      if (!isPayrollNote(reason)) return NextResponse.json({ error: PAYROLL_NOTE_ERROR }, { status: 400 });
      if (
        !isUuid(withdrawal_id)
        || !isPayrollMoney(expected_base_amount)
        || !isAdjustmentTarget(target_amount)
        || (expense_location_id !== null && !isUuid(expense_location_id))
      ) {
        return NextResponse.json({ error: "ข้อมูลปรับยอดเบิกไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("request_time_tracking_withdrawal_adjustment_checked", {
        p_withdrawal_id: withdrawal_id,
        p_expected_base_amount: expected_base_amount,
        p_target_amount: target_amount,
        p_expense_location_id: expense_location_id,
        p_reason: reason ?? null,
      });
      if (error) return rpcFailure(error);
      if (!isNewTimePayrollRequestReceipt(data)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "DECIDE_WITHDRAWAL_ADJUSTMENT") {
      const { adjustment_id, status, expense_location_id, admin_comment } = payload;
      if (!isPayrollNote(admin_comment)) return NextResponse.json({ error: PAYROLL_NOTE_ERROR }, { status: 400 });
      if (
        !isUuid(adjustment_id)
        || !["APPROVED", "REJECTED"].includes(status)
        || (status === "APPROVED" && expense_location_id !== null && !isUuid(expense_location_id))
      ) {
        return NextResponse.json({ error: "ข้อมูลตัดสินคำขอปรับยอดไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("decide_time_tracking_withdrawal_adjustment", {
        p_adjustment_id: adjustment_id,
        p_decision: status,
        p_expense_location_id: status === "APPROVED" ? expense_location_id : null,
        p_comment: admin_comment ?? null,
      });
      if (error) return rpcFailure(error);
      if (!isAdjustmentDecisionReceipt(data, adjustment_id, status)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "DELETE_TRANSACTION" || body.action === "DELETE_PAYROLL_SLIP") {
      const sourceId = body.action === "DELETE_TRANSACTION"
        ? payload.transaction_id
        : payload.slip_id;
      if (!isUuid(sourceId)) {
        return NextResponse.json({ error: "รหัสรายการไม่ถูกต้อง" }, { status: 400 });
      }
      const sourceType = body.action === "DELETE_TRANSACTION" ? "transaction" : "payroll_slip";
      const adjustment = sourceType === "transaction" && payload.adjustment === true && payload.expected === undefined;
      const expected = sourceType === "payroll_slip"
        ? slipDeletionSnapshot(payload.expected) : transactionDeletionSnapshot(payload.expected);
      if (!adjustment && !expected) {
        return NextResponse.json({ error: "กรุณาโหลดข้อมูลรายการใหม่ก่อนลบ" }, { status: 400 });
      }
      const { data, error } = adjustment
        ? await supabase.rpc("delete_time_tracking_source_permanently", { p_source_type: sourceType, p_source_id: sourceId })
        : sourceType === "payroll_slip"
          ? await supabase.rpc("delete_time_tracking_payroll_slip_checked", { p_slip_id: sourceId, p_expected: expected })
          : await supabase.rpc("delete_time_tracking_transaction_checked", { p_transaction_id: sourceId, p_expected: expected });
      if (error) return rpcFailure(error);
      if (!isDeletedTimePayrollSourceReceipt(data, sourceType, sourceId)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, deleted: true, result: data });
    }

    if (body.action === "APPROVE_TRANSACTION" || body.action === "APPROVE_PAYROLL_SLIP") {
      const sourceId = body.action === "APPROVE_TRANSACTION"
        ? payload.transaction_id
        : payload.slip_id;
      const { status, admin_comment, expense_location_id, payment } = payload;
      const expectedPayment = status === "APPROVED" && payment != null ? parseTimePayrollPayment(payment) : null;
      if (
        !isUuid(sourceId)
        || (status !== "APPROVED" && status !== "REJECTED")
        || expense_location_id !== undefined
        || !isOptionalPayrollText(admin_comment)
        || (status === "REJECTED" && payment != null)
        || (status === "APPROVED" && payment != null && !expectedPayment)
      ) {
        return NextResponse.json({ error: "ข้อมูลการอนุมัติไม่ถูกต้อง" }, { status: 400 });
      }
      const sourceType = body.action === "APPROVE_TRANSACTION" ? "transaction" : "payroll_slip";
      const { data, error } = await decideTimePayrollPayment(supabase, sourceType, sourceId, payload);
      if (error) return rpcFailure(error);
      if (!isTimePayrollApprovalReceipt(data, sourceType, sourceId, status, expectedPayment)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "CHANGE_EXPENSE_LOCATION") {
      const { source_type, source_id, expense_location_id, admin_comment } = payload;
      if (
        !["transaction", "payroll_slip"].includes(source_type)
        || !isUuid(source_id)
        || (expense_location_id !== null && !isUuid(expense_location_id))
        || payload.payment !== undefined
        || !isOptionalPayrollText(admin_comment)
      ) {
        return NextResponse.json({ error: "ข้อมูลการเปลี่ยนสาขาไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("change_time_tracking_expense_location", {
        p_source_type: source_type,
        p_source_id: source_id,
        p_expense_location_id: expense_location_id,
        p_comment: admin_comment || null,
      });
      if (error) return rpcFailure(error);
      if (!isExpenseLocationChangeReceipt(data, expense_location_id)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "CHANGE_PAYMENT_ALLOCATION") {
      const expectedPayment = parseTimePayrollPaymentChange(payload);
      if (!expectedPayment) {
        return NextResponse.json({ error: "ข้อมูลการเปลี่ยนวิธีจ่ายไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await changeTimePayrollPayment(supabase, payload);
      if (error) return rpcFailure(error);
      if (!isTimePayrollPaymentChangeReceipt(data, expectedPayment)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (wageAction) {
      const { user_id, daily_wage, monthly, expected_digest } = payload;
      const wage = parseDailyWageInput(daily_wage);
      if (!isUuid(user_id) || wage === null) {
        return NextResponse.json({ error: "ข้อมูลค่าแรงไม่ถูกต้อง" }, { status: 400 });
      }
      const args = { p_profile_id: user_id, p_daily_wage: wage };
      if (body.action === "UPDATE_WAGE") {
        const { data, error } = await supabase.rpc("update_time_tracking_wage", args);
        if (error) return rpcFailure(error);
        if (!isJsonObject(data) || data.dailyWage !== wage || typeof data.noOp !== "boolean") {
          return unconfirmedTimePayrollMutation();
        }
        return NextResponse.json({ success: true, result: data });
      }

      const commit = body.action === "COMMIT_WAGE_RECALCULATION";
      if (commit && (typeof expected_digest !== "string" || !SHA256_PATTERN.test(expected_digest))) {
        return NextResponse.json({ error: "ข้อมูลยืนยันค่าแรงไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc(
        commit ? "commit_time_tracking_wage_recalculation" : "preview_time_tracking_wage_recalculation",
        {
          ...args,
          ...(monthly !== undefined ? { p_monthly: monthly } : {}),
          ...(commit ? { p_expected_digest: expected_digest } : {}),
        },
      );
      if (error) return rpcFailure(error);
      if (!isWageRecalculationResult(data, user_id, wage, monthly ?? false, commit ? expected_digest : undefined)) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json(commit ? { success: true, result: data } : { preview: data });
    }

    if (body.action === "REPLACE_ATTENDANCE_EXCEPTIONS") {
      const { user_id, month, expected_revision } = payload;
      const selections = isPayrollMonth(month)
        ? parseAttendanceSelections(payload.selections, month) : null;
      if (
        !isUuid(user_id)
        || typeof expected_revision !== "string"
        || !/^[a-f0-9]{32}$/.test(expected_revision)
        || !selections
      ) {
        return NextResponse.json({ error: "ข้อมูลข้อยกเว้นวันทำงานไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("replace_time_payroll_attendance_exceptions", {
        p_profile_id: user_id,
        p_month: month,
        p_selections: selections,
        p_expected_revision: expected_revision,
      });
      if (error) return rpcFailure(error);
      if (!hasAttendanceDeductions(data) || data.month !== month || data.changed !== selections.length) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "UPDATE_TIME_PAYROLL_CONFIG") {
      if (result.auth.role !== "super_admin") {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
      const { workday_end_time } = payload;
      if (typeof workday_end_time !== "string" || !WORKDAY_END_TIME.test(workday_end_time)) {
        return NextResponse.json({ error: "เวลาสิ้นสุดวันไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("update_time_payroll_config", {
        p_workday_end_time: workday_end_time,
      });
      if (error) return rpcFailure(error);
      if (!isPayrollConfigUpdateReceipt(data, workday_end_time)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, settings: data });
    }

    if (body.action === "SET_PAYROLL_ACTIVE_PERIOD") {
      const { user_id, action, effective_date } = payload;
      if (
        !isUuid(user_id)
        || !["ENABLE", "PAUSE", "RESUME", "END"].includes(action)
        || !isIsoDate(effective_date)
      ) {
        return NextResponse.json({ error: "ข้อมูลช่วงเงินเดือนไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("set_time_payroll_active_period", {
        p_profile_id: user_id,
        p_action: action,
        p_effective_date: effective_date,
      });
      if (error) return rpcFailure(error);
      if (!isJsonObject(data) || !sameUuid(data.profileId, user_id) || data.action !== action
        || data.selectedEffectiveOn !== effective_date || typeof data.scheduled !== "boolean") {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "CORRECT_PAYROLL_PERIOD_START") {
      const { user_id, period_id, start_on } = payload;
      if (!isUuid(user_id) || !isUuid(period_id) || !isIsoDate(start_on)) {
        return NextResponse.json({ error: "ข้อมูลวันเริ่มช่วงทำงานไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("correct_time_payroll_period_start", {
        p_profile_id: user_id,
        p_period_id: period_id,
        p_start_on: start_on,
      });
      if (error) return rpcFailure(error);
      if (!hasAttendanceDeductions(data) || !sameUuid(data.profileId, user_id)
        || !sameUuid(data.periodId, period_id) || data.newStartOn !== start_on) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "CANCEL_PAYROLL_ACTIVE_PERIOD_SCHEDULE") {
      const { user_id } = payload;
      if (!isUuid(user_id)) {
        return NextResponse.json({ error: "รหัสพนักงานไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("cancel_time_payroll_active_period_schedule", {
        p_profile_id: user_id,
      });
      if (error) return rpcFailure(error);
      if (!isJsonObject(data) || !sameUuid(data.profileId, user_id) || data.cancelled !== true) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "PREVIEW_PAYROLL_SLIP") {
      if (!isUuid(payload.user_id) || !isPayrollMonth(payload.month)) {
        return NextResponse.json({ error: "ข้อมูลสลิปไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("preview_time_tracking_payroll_slip", {
        p_profile_id: payload.user_id,
        p_month: payload.month,
      });
      if (error) return rpcFailure(error);
      if (!isPayrollSlipPreview(data)) {
        return NextResponse.json({ error: "ตรวจยอดสลิปไม่สำเร็จ กรุณาโหลดข้อมูลใหม่" }, { status: 503 });
      }
      return NextResponse.json({ preview: data });
    }

    if (body.action === "CREATE_PAYROLL_SLIP") {
      const { user_id, month } = payload;
      const expected = parsePayrollSlipCreationPayment(payload);
      if (!isUuid(user_id) || !isPayrollMonth(month)
        || payload.expense_location_id !== undefined
        || !isOptionalPayrollText(payload.admin_comment)
        || !expected) {
        return NextResponse.json({ error: "ข้อมูลสลิปไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await createTimePayrollSlip(supabase, payload);
      if (error) return rpcFailure(error);
      if (!isCreatedPayrollSlipReceipt(data, user_id, month, payload.expected_net_pay, expected.payment)) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, slip: data });
    }

    if (body.action === "LIST_PAYROLL_SLIPS") {
      const { user_id } = payload;
      if (!isUuid(user_id)) {
        return NextResponse.json({ error: "รหัสพนักงานไม่ถูกต้อง" }, { status: 400 });
      }
      const slips = await readPayrollSlipHistory(supabase, user_id);
      return NextResponse.json({ slips });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    console.error("Failed to mutate admin time/payroll data:", error);
    return NextResponse.json(
      { error: "ดำเนินการข้อมูลเวลาและเงินเดือนไม่สำเร็จ" },
      { status: 500 },
    );
  }
}
