import { isPostgresText } from "@/lib/validation/primitives";

export function isPayrollMonth(value: unknown): value is string {
  return typeof value === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function isPayrollMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && Number(value.toFixed(2)) === value;
}

export function isAdjustmentTarget(value: unknown): value is number {
  return isPayrollMoney(value) && value <= 1_000_000_000;
}

export function isOptionalPayrollText(value: unknown): value is string | null | undefined {
  return value == null || (typeof value === "string" && isPostgresText(value));
}

export const PAYROLL_NOTE_ERROR = "กรุณากรอกข้อความที่ถูกต้องและยาวไม่เกิน 500 ตัวอักษร";

export function isPayrollNote(value: unknown): boolean {
  // PostgreSQL counts Unicode code points. A valid note uses at most 1,000 UTF-16 code units.
  return value == null || (typeof value === "string" && value.length <= 1000
    && isPostgresText(value) && Array.from(value).length <= 500);
}
