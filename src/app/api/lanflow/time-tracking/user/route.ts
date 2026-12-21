import { NextRequest, NextResponse } from "next/server";
import { bangkokDateString } from "@/lib/bangkok-date";
import { requireAuth } from "@/lib/server/auth";
import { chunkUniqueIds } from "@/lib/server/chunk-ids";
import { buildPayrollPeriodState, type PayrollPeriodRow } from "@/lib/time-tracking/period-state";
import { readAllSupabaseRows } from "@/lib/supabase-pages";
import { readTimeTrackingActionRequest } from "../action-request";
import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { rpcConnectionFailure, rpcErrorMessage, rpcErrorStatus } from "@/lib/server/time-payroll-rpc-errors";
import { readTimePayrollAmounts } from "@/lib/server/time-payroll-readback";
import { isDeletedTimePayrollSourceReceipt, isNewTimePayrollRequestReceipt, unconfirmedTimePayrollMutation } from "@/lib/server/time-payroll-mutation-receipts";
import { isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";

export const dynamic = "force-dynamic";

function rpcFailure(error: { message: string; code?: string }) {
  const failure = rpcConnectionFailure(error) ?? cashCountLockResponse(error.message);
  if (failure) return failure;
  return NextResponse.json(
    { error: rpcErrorMessage(error.message) },
    { status: rpcErrorStatus(error.message) },
  );
}

export async function GET(request: NextRequest) {
  const result = await requireAuth(request, { allowUserLanflow: true });
  if (!result.ok) return result.response;

  const requestedUserId = new URL(request.url).searchParams.get("userId");
  const targetUserId = requestedUserId || result.auth.sub;
  if (
    !isUuid(targetUserId)
    || (targetUserId !== result.auth.sub && !result.auth.canManageTimePayroll)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    const today = bangkokDateString();
    const month = new URL(request.url).searchParams.get("month") || today.slice(0, 7);
    if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return NextResponse.json({ error: "เดือนไม่ถูกต้อง" }, { status: 400 });
    }
    const supabase = result.supabase;
    const [
      transactions,
      actionableTransactions,
      activeDebts,
      deductions,
      slips,
      attendance,
      activePeriods,
      totals,
      adjustments,
      adjustmentSummaries,
    ] = await Promise.all([
      supabase
        .from("financial_transactions")
        .select("*, expense_location_name, report_lock_no")
        .eq("profile_id", targetUserId)
        .in("type", ["DEBT", "WITHDRAWAL"])
        .order("effective_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(50),
      readAllSupabaseRows((from, to) => supabase
        .from("financial_transactions")
        .select("*, expense_location_name, report_lock_no")
        .eq("profile_id", targetUserId)
        .in("type", ["DEBT", "WITHDRAWAL"])
        .eq("status", "PENDING")
        .is("cancelled_at", null)
        .order("effective_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)),
      readAllSupabaseRows((from, to) => supabase
        .from("financial_transactions")
        .select("id, type, amount, remaining_amount, effective_date, created_at, description")
        .eq("profile_id", targetUserId)
        .in("type", ["DEBT", "WITHDRAWAL"])
        .eq("status", "APPROVED")
        .is("cancelled_at", null)
        .gt("remaining_amount", 0)
        .order("effective_date", { ascending: true })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)),
      readAllSupabaseRows((from, to) => supabase
        .from("financial_transactions")
        .select("id, type, amount, parent_debt_id, applied_month, created_at")
        .eq("profile_id", targetUserId)
        .eq("status", "APPROVED")
        .is("cancelled_at", null)
        .in("type", ["WITHDRAWAL_DEDUCTION", "DEBT_DEDUCTION"])
        .order("applied_month", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)),
      readAllSupabaseRows((from, to) => supabase
        .from("payroll_slips")
        .select("id, profile_id, month, gross_pay, total_deductions, net_pay, status, created_at, history_creator_name, approved_at, cancelled_at, expense_location_id, expense_location_name, payment_channel, payment_transfer_amount, currency_payment, payment_revision, admin_comment, report_lock_no")
        .eq("profile_id", targetUserId)
        .order("month", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)),
      supabase.rpc("get_time_payroll_attendance_month", {
        p_profile_id: targetUserId,
        p_month: month,
      }),
      readAllSupabaseRows((from, to) => supabase
        .from("time_payroll_active_periods")
        .select("id, start_on, end_on, scheduled_action, scheduled_effective_on, scheduled_activation_on")
        .eq("profile_id", targetUserId)
        .order("start_on", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)),
      supabase.rpc("get_time_payroll_user_totals", {
        p_profile_id: targetUserId,
        p_month: month,
      }),
      readAllSupabaseRows((from, to) => supabase
        .from("financial_transactions")
        .select("id, parent_debt_id, amount, adjustment_base_amount, status, description, history_creator_name, created_at, approved_at, expense_location_id, expense_location_name, report_lock_no")
        .eq("profile_id", targetUserId)
        .eq("type", "ADJUSTMENT")
        .is("cancelled_at", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)),
      supabase.rpc("get_withdrawal_adjustment_summaries", {
        p_profile_id: targetUserId,
      }),
    ]);

    for (const response of [transactions, attendance, totals, adjustmentSummaries]) {
      if (response.error) throw response.error;
    }
    const { paidDays, grossPay, usedThisMonth, totalDebt } = readTimePayrollAmounts(attendance.data, totals.data, month);

    const recentTransactionRows = transactions.data || [];
    const actionableIds = new Set(actionableTransactions.map((row) => row.id));
    const transactionRows = [
      ...actionableTransactions,
      ...recentTransactionRows.filter((row) => !actionableIds.has(row.id)),
    ];
    const visibleIds = new Set(transactionRows.map((row) => row.id));
    const missingAdjustmentSourceIds = [...new Set(adjustments
      .map((row) => row.parent_debt_id)
      .filter((id): id is string => typeof id === "string" && !visibleIds.has(id)))];
    let adjustmentSourceRows: typeof transactionRows = [];
    if (missingAdjustmentSourceIds.length > 0) {
      const sourceChunks = await Promise.all(chunkUniqueIds(missingAdjustmentSourceIds).map(async (ids) => {
        const adjustmentSources = await supabase
          .from("financial_transactions")
          .select("*, expense_location_name, report_lock_no")
          .eq("profile_id", targetUserId)
          .eq("type", "WITHDRAWAL")
          .eq("status", "APPROVED")
          .in("id", ids);
        if (adjustmentSources.error) throw adjustmentSources.error;
        return adjustmentSources.data || [];
      }));
      adjustmentSourceRows = sourceChunks.flat();
    }

    const periodState = buildPayrollPeriodState(
      activePeriods as PayrollPeriodRow[],
      today,
    );

    if (!periodState.hasPeriodHistory) {
      const lastEndDate = attendance.data?.lastEndOn;
      if (typeof lastEndDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(lastEndDate)) {
        periodState.hasPeriodHistory = true;
        periodState.resumeEarliestOn = lastEndDate;
      }
    }

    return NextResponse.json({
      wageInfo: {
        totalDays: paidDays,
        grossPay,
        remainingBalance: Math.max(grossPay - usedThisMonth, 0),
        totalDebt,
      },
      attendance: attendance.data,
      periodState,
      debts: activeDebts,
      transactions: result.auth.canManageTimePayroll
        ? [...transactionRows, ...adjustmentSourceRows]
        : [...transactionRows.filter((item) => item.status !== "REJECTED"), ...adjustmentSourceRows],
      deductions,
      slips: result.auth.canManageTimePayroll
        ? slips
        : slips.filter((item) => item.status !== "REJECTED"),
      adjustments,
      adjustmentSummaries: adjustmentSummaries.data || [],
    });
  } catch (error) {
    if (
      error
      && typeof error === "object"
      && "message" in error
      && typeof error.message === "string"
      && [401, 403].includes(rpcErrorStatus(error.message))
    ) {
      return rpcFailure({ message: error.message });
    }
    console.error("Failed to load employee time/payroll data:", error);
    return NextResponse.json(
      { error: "โหลดข้อมูลเวลาและเงินเดือนไม่สำเร็จ" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const result = await requireAuth(request, { allowUserLanflow: true });
    if (!result.ok) return result.response;

    const body = await readTimeTrackingActionRequest(request);
    if (!body) return NextResponse.json({ error: "ข้อมูลคำขอไม่ถูกต้อง" }, { status: 400 });
    const { payload } = body;
    const { supabase } = result;

    if (body.action === "REQUEST_WITHDRAWAL") {
      const { amount } = payload;
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01) {
        return NextResponse.json({ error: "ยอดเบิกต้องไม่น้อยกว่า 0.01 บาท" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("request_time_tracking_withdrawal", {
        p_amount: amount,
      });
      if (error) return rpcFailure(error);
      if (!isNewTimePayrollRequestReceipt(data)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "REQUEST_WITHDRAWAL_ADJUSTMENT") {
      const { withdrawal_id, target_amount, reason } = payload;
      if (
        !isUuid(withdrawal_id)
        || typeof target_amount !== "number"
        || !Number.isFinite(target_amount)
        || (reason != null && typeof reason !== "string")
      ) {
        return NextResponse.json({ error: "ข้อมูลปรับยอดเบิกไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("request_time_tracking_withdrawal_adjustment", {
        p_withdrawal_id: withdrawal_id,
        p_target_amount: target_amount,
        p_expense_location_id: null,
        p_reason: typeof reason === "string" ? reason.slice(0, 500) : null,
      });
      if (error) return rpcFailure(error);
      if (!isNewTimePayrollRequestReceipt(data)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "WITHDRAW_WITHDRAWAL_ADJUSTMENT") {
      const { adjustment_id } = payload;
      if (!isUuid(adjustment_id)) {
        return NextResponse.json({ error: "รหัสคำขอไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("withdraw_time_tracking_withdrawal_adjustment", {
        p_adjustment_id: adjustment_id,
      });
      if (error) return rpcFailure(error);
      if (!isJsonObject(data) || data.status !== "withdrawn" || !sameUuid(data.id, adjustment_id)) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "DELETE_TRANSACTION") {
      const { transaction_id } = payload;
      if (!isUuid(transaction_id)) {
        return NextResponse.json({ error: "รหัสรายการไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("delete_time_tracking_source_permanently", {
        p_source_type: "transaction",
        p_source_id: transaction_id,
      });
      if (error) return rpcFailure(error);
      if (!isDeletedTimePayrollSourceReceipt(data, "transaction", transaction_id)) {
        return unconfirmedTimePayrollMutation();
      }
      return NextResponse.json({ success: true, deleted: true, result: data });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    console.error("Failed to mutate employee time/payroll data:", error);
    return NextResponse.json(
      { error: "ดำเนินการข้อมูลเวลาและเงินเดือนไม่สำเร็จ" },
      { status: 500 },
    );
  }

}
