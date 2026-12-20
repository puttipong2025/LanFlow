import { isJsonObject } from "@/lib/validation/primitives";

const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function readTimePayrollAmounts(attendance: unknown, totals: unknown, month: string) {
  if (!isJsonObject(attendance) || attendance.mode !== "EXCEPTIONS" || attendance.month !== month
    || !Array.isArray(attendance.periods) || !Array.isArray(attendance.exceptions)
    || !isJsonObject(attendance.summary) || !isJsonObject(totals)) {
    throw new Error("Invalid payroll read result");
  }
  const { paidDays, grossPay } = attendance.summary;
  const { usedThisMonth, totalDebt } = totals;
  if (!isNonNegativeNumber(paidDays) || !isNonNegativeNumber(grossPay)
    || !isNonNegativeNumber(usedThisMonth) || !isNonNegativeNumber(totalDebt)) {
    throw new Error("Invalid payroll amounts");
  }
  return { paidDays, grossPay, usedThisMonth, totalDebt };
}
