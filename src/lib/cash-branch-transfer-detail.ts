import { CASH_DENOMINATIONS, calculateCashTotal, isCashDenominationCounts } from "@/lib/cash-branch-transfer";
import { isIsoTimestamp, isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import type { CashBranchTransfer, CashDenominationCounts } from "@/types";

function invalid(): never { throw new Error("รูปแบบรายละเอียดเงินสดไม่ถูกต้อง"); }
function counts(row: Record<string, unknown>, prefix: "sent" | "received"): CashDenominationCounts | null {
  const value = Object.fromEntries(CASH_DENOMINATIONS.map(([key]) => [key,
    row[`${prefix}_${key.replace(/(\d+)/, "_$1")}_count`],
  ]));
  return isCashDenominationCounts(value) ? value : null;
}
const nullableText = (value: unknown) => value == null || typeof value === "string";

// Validate the wire shape before it enters either the query cache or a receipt.
export function mapCashBranchTransferDetail(raw: unknown, expectedId: string): CashBranchTransfer {
  if (!isJsonObject(raw) || !isUuid(raw.id) || !sameUuid(raw.id, expectedId)
    || !isUuid(raw.location_id) || !isUuid(raw.target_location_id)
    || typeof raw.created_by_name !== "string" || typeof raw.created_by_phone !== "string"
    || (raw.created_by_user_id != null && !isUuid(raw.created_by_user_id))
    || ![raw.target_location_name, raw.report_lock_no].every(nullableText)) invalid();
  const nested = raw.money_transfer_cash_details;
  const detail: unknown = Array.isArray(nested) && nested.length === 1 ? nested[0] : nested;
  if (!isJsonObject(detail) || !isIsoTimestamp(detail.sent_at)
    || ![detail.note, detail.received_by_name, detail.received_by_phone].every(nullableText)) invalid();
  const sent = counts(detail, "sent");
  const received = counts(detail, "received");
  if (!sent || calculateCashTotal(sent) <= 0 || detail.sent_total !== calculateCashTotal(sent)) invalid();
  if (detail.cash_status === "received") {
    if (!received || !isIsoTimestamp(detail.received_at)
      || detail.received_total !== calculateCashTotal(received)
      || detail.difference_total !== calculateCashTotal(received) - detail.sent_total) invalid();
  } else if (detail.cash_status !== "pending_receipt" || detail.received_at != null
    || detail.received_total != null || detail.difference_total != null
    || CASH_DENOMINATIONS.some(([key]) => detail[`received_${key.replace(/(\d+)/, "_$1")}_count`] != null)) invalid();
  return {
    id: raw.id, locationId: raw.location_id, targetLocationId: raw.target_location_id,
    targetLocationName: raw.target_location_name as string | null | undefined ?? null,
    createdByName: raw.created_by_name, createdByPhone: raw.created_by_phone,
    createdByUserId: raw.created_by_user_id as string | null | undefined ?? null,
    sent, received, sentTotal: detail.sent_total,
    receivedTotal: detail.received_total as number | null | undefined ?? null,
    differenceTotal: detail.difference_total as number | null | undefined ?? null,
    status: detail.cash_status, note: detail.note as string | null | undefined ?? null,
    sentAt: detail.sent_at, receivedAt: detail.received_at as string | null | undefined ?? null,
    receivedByName: detail.received_by_name as string | null | undefined ?? null,
    receivedByPhone: detail.received_by_phone as string | null | undefined ?? null,
    reportLockNo: raw.report_lock_no as string | null | undefined ?? null,
  };
}
