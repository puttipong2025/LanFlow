import { isJsonObject, isNonNegativePostgresInteger, isUuid } from "@/lib/validation/primitives";
import type { AttendanceMonthDto } from "./attendance-contract";
import { isPayrollMoney, isPayrollMonth } from "./validation";

const ISO_DATE_PATTERN = /^(?!0000)\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const WORKDAY_END_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseAttendanceSelections(value: unknown, month: string) {
  if (!Array.isArray(value) || value.length > 31) return null;
  const dates = new Set<string>();
  const selections = [];
  for (const selection of value) {
    if (
      !isJsonObject(selection) || !isIsoDate(selection.date)
      || selection.date.slice(0, 7) !== month
      || (selection.status !== "HALF_DAY" && selection.status !== "OFF")
      || dates.has(selection.date)
    ) return null;
    dates.add(selection.date);
    selections.push({ date: selection.date, status: selection.status });
  }
  return selections;
}

export function isPayrollConfigUpdateReceipt(data: unknown, time: string) {
  return isJsonObject(data) && data.pendingWorkdayEndTime === time
    && isIsoDate(data.pendingEffectiveDate);
}

export function isAttendanceMonth(value: unknown, month: string): value is AttendanceMonthDto {
  if (!isJsonObject(value) || value.mode !== "EXCEPTIONS" || value.month !== month || !isPayrollMonth(month)
    || typeof value.workdayEndTime !== "string" || !WORKDAY_END_TIME.test(value.workdayEndTime)
    || !isIsoDate(value.eligibleThrough) || !isJsonObject(value.summary)
    || (value.revision !== undefined && (typeof value.revision !== "string" || !/^[a-f0-9]{32}$/.test(value.revision)))
    || !Array.isArray(value.periods) || !parseAttendanceSelections(value.exceptions, month)) return false;
  for (const period of value.periods) {
    if (!isJsonObject(period) || !isUuid(period.id) || !isIsoDate(period.startOn)
      || (period.endOn !== null && (!isIsoDate(period.endOn) || period.endOn < period.startOn))) return false;
  }
  const { fullDays, halfDays, offDays, paidDays, grossPay } = value.summary;
  const days = new Date(`${month}-01T00:00:00Z`);
  days.setUTCMonth(days.getUTCMonth() + 1, 0);
  return isNonNegativePostgresInteger(fullDays) && isNonNegativePostgresInteger(halfDays)
    && isNonNegativePostgresInteger(offDays) && fullDays + halfDays + offDays <= days.getUTCDate()
    && paidDays === fullDays + halfDays / 2 && isPayrollMoney(grossPay);
}
