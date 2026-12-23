import { NextRequest, NextResponse } from "next/server";
import { bangkokDateString } from "@/lib/bangkok-date";
import { requireAuth } from "@/lib/server/auth";
import { chunkUniqueIds } from "@/lib/server/chunk-ids";
import { buildPayrollPeriodState, type PayrollPeriodRow } from "@/lib/time-tracking/period-state";
import { readAllSupabaseRows } from "@/lib/supabase-pages";
import { readTimeTrackingActionRequest } from "../action-request";
import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { rpcConnectionFailure, rpcErrorMessage, rpcErrorStatus } from "@/lib/server/time-payroll-rpc-errors";
import { hasWithdrawalSummaries, readPayrollSlipHistory, readTimePayrollAmounts } from "@/lib/server/time-payroll-readback";
import { isPayrollExtraHistory, unconfirmedTimePayrollMutation } from "@/lib/server/time-payroll-mutation-receipts";
import { isDeletedTimePayrollSourceReceipt, isNewTimePayrollRequestReceipt, isWithdrawnAdjustmentReceipt, transactionDeletionSnapshot } from "@/lib/time-tracking/slip-receipts";
import { isAdjustmentTarget, isPayrollMoney, isPayrollMonth, isPayrollNote, PAYROLL_NOTE_ERROR } from "@/lib/time-tracking/validation";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";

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

  const { searchParams } = new URL(request.url);
  const requestedUserId = searchParams.get("userId");
  const targetUserId = requestedUserId || result.auth.sub;
  if (
    !isUuid(targetUserId)
    || (targetUserId !== result.auth.sub && !result.auth.canManageTimePayroll)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    const today = bangkokDateString();
    const month = searchParams.get("month") || today.slice(0, 7);
    if (!isPayrollMonth(month)) {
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
      readPayrollSlipHistory(supabase, targetUserId),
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

    const managed = result.auth.canAccessSystemManager === true;
    let extras: unknown = totals.data?.extras;
    if (extras !== undefined) {
      if (!isPayrollExtraHistory(extras, managed)) throw new Error("Invalid payroll extra history");
      if (!managed) {
        extras = { items: extras.items.map(({ id, approved_at, gross, deducted, net }) =>
          ({ id, approved_at, gross, deducted, net })) };
      }
    }
    const recentTransactionRows = transactions.data;
    if (!Array.isArray(recentTransactionRows) || !recentTransactionRows.every(row => isJsonObject(row) && isUuid(row.id))) {
      return NextResponse.json({ error: "ข้อมูลรายการไม่ครบ กรุณาโหลดใหม่" }, { status: 503 });
    }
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
        if (!Array.isArray(adjustmentSources.data)) throw new Error("Missing adjustment sources");
        return adjustmentSources.data;
      }));
      adjustmentSourceRows = sourceChunks.flat();
    }

    const visibleTransactions = result.auth.canManageTimePayroll
      ? transactionRows : transactionRows.filter((item) => item.status !== "REJECTED");
    const history = [...visibleTransactions, ...adjustmentSourceRows];
    if (!hasWithdrawalSummaries(adjustmentSummaries.data, history)) {
      return NextResponse.json({ error: "ข้อมูลยอดเบิกไม่ครบ กรุณาโหลดใหม่" }, { status: 503 });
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
      extras,
      wageInfo: {
        totalDays: paidDays,
        grossPay,
        remainingBalance: Math.max(Math.round(grossPay * 100) - Math.round(usedThisMonth * 100), 0) / 100,
        totalDebt,
      },
      attendance: attendance.data,
      periodState,
      debts: activeDebts,
      transactions: history,
      deductions,
      slips: result.auth.canManageTimePayroll
        ? slips
        : slips.filter((item) => item.status !== "REJECTED"),
      adjustments,
      adjustmentSummaries: adjustmentSummaries.data,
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
      if (!isPayrollMoney(amount) || amount === 0) {
        return NextResponse.json({ error: rpcErrorMessage("INVALID_AMOUNT") }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("request_time_tracking_withdrawal", {
        p_amount: amount,
      });
      if (error) return rpcFailure(error);
      if (!isNewTimePayrollRequestReceipt(data)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "REQUEST_WITHDRAWAL_ADJUSTMENT") {
      const { withdrawal_id, expected_base_amount, target_amount, reason } = payload;
      if (!isPayrollNote(reason)) return NextResponse.json({ error: PAYROLL_NOTE_ERROR }, { status: 400 });
      if (!isUuid(withdrawal_id) || !isPayrollMoney(expected_base_amount) || !isAdjustmentTarget(target_amount)) {
        return NextResponse.json({ error: "ข้อมูลปรับยอดเบิกไม่ถูกต้อง" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("request_time_tracking_withdrawal_adjustment_checked", {
        p_withdrawal_id: withdrawal_id,
        p_expected_base_amount: expected_base_amount,
        p_target_amount: target_amount,
        p_expense_location_id: null,
        p_reason: reason ?? null,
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
      if (!isWithdrawnAdjustmentReceipt(data, adjustment_id)) return unconfirmedTimePayrollMutation();
      return NextResponse.json({ success: true, result: data });
    }

    if (body.action === "DELETE_TRANSACTION") {
      const { transaction_id } = payload;
      if (!isUuid(transaction_id)) {
        return NextResponse.json({ error: "รหัสรายการไม่ถูกต้อง" }, { status: 400 });
      }
      const expected = transactionDeletionSnapshot(payload.expected);
      if (expected?.type !== "WITHDRAWAL" || expected.status !== "PENDING") {
        return NextResponse.json({ error: "กรุณาโหลดคำขอเบิกเงินใหม่ก่อนถอน" }, { status: 400 });
      }
      const { data, error } = await supabase.rpc("delete_time_tracking_transaction_checked", {
        p_transaction_id: transaction_id, p_expected: expected,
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
