import { isJsonObject } from "@/lib/validation/primitives";
import { isAttendanceMonth } from "./attendance-validation";

export function isEmployeePayrollRead(data: unknown, month: string) {
  if (!isJsonObject(data) || !isAttendanceMonth(data.attendance, month)
    || !isJsonObject(data.wageInfo) || data.wageInfo.totalDays !== data.attendance.summary.paidDays
    || !Number.isFinite(data.wageInfo.remainingBalance) || !Number.isFinite(data.wageInfo.totalDebt)
    || !Array.isArray(data.transactions)) return false;

  for (const field of ["transactions", "adjustments", "deductions", "slips"]) {
    const rows = data[field];
    if (rows !== undefined && (!Array.isArray(rows)
      || !rows.every(row => isJsonObject(row) && typeof row.id === "string"))) return false;
  }
  const summaries = data.adjustmentSummaries;
  return summaries === undefined || (Array.isArray(summaries)
    && summaries.every(row => isJsonObject(row) && typeof row.withdrawalId === "string"));
}
