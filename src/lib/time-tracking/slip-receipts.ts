import { isJsonObject, isNonNegativePostgresInteger, isUuid, sameUuid } from "@/lib/validation/primitives";
import { matchesPaymentAllocation, type PaymentAllocation } from "./payment-allocation";
import { isPayrollMoney, isPayrollMonth } from "./validation";

export function isNewTimePayrollRequestReceipt(data: unknown): data is Record<string, unknown> {
  return isJsonObject(data) && isUuid(data.id) && (data.status === "pending" || data.status === "approved");
}

export function isCreatedWithdrawalReceipt(data: unknown, expected: PaymentAllocation | null) {
  return isNewTimePayrollRequestReceipt(data) && (!expected
    || (data.status === "approved" && matchesPaymentAllocation(data.payment, expected)));
}

export function isWithdrawnAdjustmentReceipt(data: unknown, adjustmentId: string) {
  return isJsonObject(data) && data.status === "withdrawn" && sameUuid(data.id, adjustmentId);
}

export function isAdjustmentDecisionReceipt(data: unknown, id: string, decision: "APPROVED" | "REJECTED") {
  return isJsonObject(data) && sameUuid(data.id, id) && data.status === decision.toLowerCase();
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

export function transactionDeletionSnapshot(row: unknown, summary: unknown = row) {
  if (!isJsonObject(row)) return null;
  const { type, status, amount, payment_revision, expense_location_id } = row;
  if ((type !== "DEBT" && type !== "WITHDRAWAL")
    || (status !== "PENDING" && status !== "APPROVED" && status !== "REJECTED")
    || !isPayrollMoney(amount) || !isNonNegativePostgresInteger(payment_revision)
    || (expense_location_id !== null && !isUuid(expense_location_id))) return null;
  const base = { type, status, amount, payment_revision, expense_location_id: expense_location_id?.toLowerCase() ?? null };
  if (type !== "WITHDRAWAL" || status !== "APPROVED") return base;
  if (!isJsonObject(summary)) return null;
  const { latestTarget, latestApprovedAdjustmentId, pendingAdjustmentId } = summary;
  if (!isPayrollMoney(latestTarget)
    || (latestApprovedAdjustmentId !== null && !isUuid(latestApprovedAdjustmentId))
    || (pendingAdjustmentId !== null && !isUuid(pendingAdjustmentId))
    || (latestApprovedAdjustmentId === null && latestTarget !== amount)) return null;
  return { ...base, latestTarget, latestApprovedAdjustmentId: latestApprovedAdjustmentId?.toLowerCase() ?? null,
    pendingAdjustmentId: pendingAdjustmentId?.toLowerCase() ?? null };
}

export function slipDeletionSnapshot(row: unknown) {
  if (!isJsonObject(row)) return null;
  const { month, status, net_pay, payment_revision, expense_location_id } = row;
  if (!isPayrollMonth(month) || (status !== "PENDING" && status !== "APPROVED" && status !== "REJECTED")
    || !isPayrollMoney(net_pay) || !Number.isSafeInteger(net_pay)
    || !isNonNegativePostgresInteger(payment_revision)
    || (expense_location_id !== null && !isUuid(expense_location_id))) return null;
  return { month, status, net_pay, payment_revision, expense_location_id: expense_location_id?.toLowerCase() ?? null };
}

export function isPayrollSlipPreview(data: unknown): data is { netPay: number } {
  if (!isJsonObject(data)) return false;
  const { grossPay, deductions, netBeforeRounding, netPay } = data;
  return isPayrollMoney(grossPay) && isPayrollMoney(deductions) && isPayrollMoney(netBeforeRounding)
    && Math.round(grossPay * 100) - Math.round(deductions * 100) === Math.round(netBeforeRounding * 100)
    && Number.isSafeInteger(netPay) && netPay === Math.round(netBeforeRounding);
}

export function isCreatedPayrollSlipReceipt(
  data: unknown, profileId: string, month: string, netPay: number, payment: PaymentAllocation | null,
) {
  return isJsonObject(data) && isUuid(data.id) && sameUuid(data.profile_id, profileId)
    && data.month === month && data.net_pay === netPay && data.status === "APPROVED"
    && (payment ? matchesPaymentAllocation(data.payment, payment) : data.payment == null);
}

export function isDeletedTimePayrollSourceReceipt(data: unknown, sourceType: "transaction" | "payroll_slip", sourceId: string) {
  return isJsonObject(data) && data.status === "deleted" && data.sourceType === sourceType
    && sameUuid(data.sourceId, sourceId);
}

export function confirmedTransactionDeletion(body: unknown, id: string) {
  return isJsonObject(body) && body.success === true && body.deleted === true
    && isDeletedTimePayrollSourceReceipt(body.result, "transaction", id);
}
