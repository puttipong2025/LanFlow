import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesPayrollPayout } from "@/lib/time-tracking/payment-allocation";
import { readAllSupabaseRows } from "@/lib/supabase-pages";
import { isPayrollMonth } from "@/lib/time-tracking/validation";
import { isAttendanceMonth } from "@/lib/time-tracking/attendance-validation";
import { isIsoTimestamp, isJsonObject, isNonNegativePostgresInteger, isUuid, sameUuid } from "@/lib/validation/primitives";

const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function readManagerOverview(data: unknown) {
  if (!Array.isArray(data)) return null;
  const overview = new Map<string, { debtAmount: number; missingPayrollMonths: string[] }>();
  for (const row of data) {
    if (!isJsonObject(row) || !isUuid(row.profileId) || overview.has(row.profileId)
      || !isNonNegativeNumber(row.debtAmount) || !Array.isArray(row.missingPayrollMonths)
      || !row.missingPayrollMonths.every((month, index, months) =>
        isPayrollMonth(month) && (index === 0 || month > months[index - 1]))) return null;
    overview.set(row.profileId, { debtAmount: row.debtAmount, missingPayrollMonths: row.missingPayrollMonths });
  }
  return overview;
}

export function hasWithdrawalSummaries(data: unknown, transactions: Array<{
  id: string; type: string; status: string; cancelled_at: string | null;
}>) {
  if (!Array.isArray(data)) return false;
  const seen = new Set<string>();
  for (const row of data) {
    if (!isJsonObject(row) || !isUuid(row.withdrawalId) || seen.has(row.withdrawalId)
      || !isNonNegativeNumber(row.latestTarget) || !isNonNegativeNumber(row.closedSlipFloor)
      || (row.pendingAdjustmentId !== null && !isUuid(row.pendingAdjustmentId))
      || (row.latestApprovedAdjustmentId !== null && !isUuid(row.latestApprovedAdjustmentId))) return false;
    const slip = row.blockingSlip;
    if (slip !== null && (!isJsonObject(slip) || !isUuid(slip.id) || !isPayrollMonth(slip.month)
      || (slip.status !== "APPROVED" && slip.status !== "PENDING"))) return false;
    seen.add(row.withdrawalId);
  }
  // The RPC covers all withdrawals, including sources outside the latest 50 rows.
  return transactions.every(row => row.type !== "WITHDRAWAL" || row.status !== "APPROVED"
    || row.cancelled_at != null || seen.has(row.id));
}

function validSlip(row: unknown, profileId: string) {
  if (!isJsonObject(row) || !isUuid(row.id) || !sameUuid(row.profile_id, profileId)
    || !isPayrollMonth(row.month)
    || !isIsoTimestamp(row.created_at) || !isNonNegativePostgresInteger(row.payment_revision)
    || (row.status !== "PENDING" && row.status !== "APPROVED" && row.status !== "REJECTED")
    || !isNonNegativeNumber(row.gross_pay) || !isNonNegativeNumber(row.total_deductions)
    || !isNonNegativeNumber(row.net_pay) || !Number.isSafeInteger(row.net_pay)) return false;
  // Older slips can have a paying branch without an allocation contract.
  if (row.payment_channel == null) return row.payment_transfer_amount == null && row.currency_payment == null;
  return matchesPayrollPayout(row.net_pay, row.payment_channel, row.expense_location_id,
    row.payment_transfer_amount, row.currency_payment);
}

export function readPayrollSlipHistory(supabase: SupabaseClient, profileId: string) {
  const seen = new Set<string>();
  return readAllSupabaseRows(async (from, to) => {
    const page = await supabase.from("payroll_slips")
      .select("id, profile_id, month, gross_pay, total_deductions, net_pay, status, created_at, history_creator_name, approved_at, cancelled_at, expense_location_id, expense_location_name, payment_channel, payment_transfer_amount, currency_payment, payment_revision, admin_comment, report_lock_no")
      .eq("profile_id", profileId)
      .order("month", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (page.error) throw page.error;
    if (!Array.isArray(page.data)) throw new Error("Missing payroll slip page");
    for (const slip of page.data) {
      if (!validSlip(slip, profileId) || seen.has(slip.id)) throw new Error("Invalid payroll slip history");
      seen.add(slip.id);
    }
    return page;
  });
}

export function readTimePayrollAmounts(attendance: unknown, totals: unknown, month: string) {
  if (!isAttendanceMonth(attendance, month) || !isJsonObject(totals)) {
    throw new Error("Invalid payroll read result");
  }
  const { paidDays, grossPay } = attendance.summary;
  const { usedThisMonth, totalDebt } = totals;
  if (!isNonNegativeNumber(usedThisMonth) || !isNonNegativeNumber(totalDebt)) {
    throw new Error("Invalid payroll amounts");
  }
  return { paidDays, grossPay, usedThisMonth, totalDebt };
}
