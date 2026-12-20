import { isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import type { PaymentAllocation } from "@/lib/time-tracking/payment-allocation";
import { NextResponse } from "next/server";

export function isNewTimePayrollRequestReceipt(data: unknown) {
  return isJsonObject(data) && isUuid(data.id) && (data.status === "pending" || data.status === "approved");
}

export function isDeletedTimePayrollSourceReceipt(data: unknown, sourceType: "transaction" | "payroll_slip", sourceId: string) {
  return isJsonObject(data) && data.status === "deleted" && data.sourceType === sourceType
    && sameUuid(data.sourceId, sourceId);
}

function matchesPaymentAllocation(data: unknown, expected: PaymentAllocation) {
  return isJsonObject(data) && data.contractVersion === expected.contractVersion && data.channel === expected.channel
    && data.expectedSourceAmount === expected.expectedSourceAmount && data.transferAmount === expected.transferAmount
    && data.branchPaidAmount === expected.branchPaidAmount
    && (expected.expenseLocationId === null
      ? data.expenseLocationId === null
      : sameUuid(data.expenseLocationId, expected.expenseLocationId));
}

export function isTimePayrollApprovalReceipt(
  data: unknown, sourceType: "transaction" | "payroll_slip", sourceId: string,
  decision: "APPROVED" | "REJECTED", expectedPayment: PaymentAllocation | null,
) {
  if (!isJsonObject(data) || data.status !== decision.toLowerCase()) return false;
  if (expectedPayment ? !matchesPaymentAllocation(data.payment, expectedPayment) : data.payment != null) return false;
  // The SQL replay path already checks the saved allocation of this locked source.
  // Its legacy receipt omits both identity fields.
  if (data.replayed === true && decision === "APPROVED" && expectedPayment
    && data.sourceId === undefined && data.sourceType === undefined) return true;
  return data.sourceType === sourceType && sameUuid(data.sourceId, sourceId);
}

export function isTimePayrollPaymentChangeReceipt(data: unknown, expected: PaymentAllocation) {
  return isJsonObject(data) && data.status === "updated" && matchesPaymentAllocation(data.payment, expected);
}

export function unconfirmedTimePayrollMutation() {
  return NextResponse.json({ error: "ยังยืนยันผลรายการไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ" }, {
    status: 503, headers: { "Cache-Control": "private, no-store" },
  });
}
