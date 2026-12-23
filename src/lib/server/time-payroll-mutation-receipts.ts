import { isIsoTimestamp, isoTimestampMicros, isJsonObject, isNonNegativePostgresInteger, isUuid, sameUuid } from "@/lib/validation/primitives";
import { isPayrollMoney } from "@/lib/time-tracking/validation";
import { matchesPayrollPayout } from "@/lib/time-tracking/payment-allocation";
import { NextResponse } from "next/server";

export { isTimePayrollPaymentChangeReceipt, matchesPaymentAllocation } from "@/lib/time-tracking/payment-allocation";

export function isExpenseLocationChangeReceipt(data: unknown, locationId: string | null) {
  if (!isJsonObject(data)) return false;
  // The legacy RPC returns only the status when the requested branch is already set.
  if (data.status === "unchanged") return data.expenseLocationId === undefined && data.oldExpenseLocationId === undefined;
  return data.status === "updated"
    && (locationId === null ? data.expenseLocationId === null : sameUuid(data.expenseLocationId, locationId))
    && (data.oldExpenseLocationId === null ? locationId !== null
      : isUuid(data.oldExpenseLocationId) && !sameUuid(data.oldExpenseLocationId, locationId));
}

type EmployeeExtra = { id: string; approved_at: string; gross: number; deducted: number; net: number };

export function isPayrollExtraHistory(data: unknown, managed: boolean): data is Record<string, unknown> & { items: EmployeeExtra[] } {
  if (!isJsonObject(data) || !Array.isArray(data.items)) return false;
  if (managed && (!isPayrollMoney(data.balance) || typeof data.version !== "string"
    || !/^[a-f0-9]{32}$/.test(data.version))) return false;
  const seen = new Set<string>();
  let previousTime: bigint | undefined;
  let previousId = "";
  for (const item of data.items) {
    if (!isJsonObject(item) || !isUuid(item.id) || !isIsoTimestamp(item.approved_at)
      || !isPayrollMoney(item.gross) || item.gross === 0 || !isPayrollMoney(item.deducted) || !isPayrollMoney(item.net)
      || Math.round((item.net + item.deducted) * 100) !== Math.round(item.gross * 100)) return false;
    if (managed && (!isNonNegativePostgresInteger(item.payment_revision)
      || (item.report_lock_no != null && typeof item.report_lock_no !== "string")
      || !matchesPayrollPayout(item.net, item.payment_channel, item.expense_location_id,
        item.payment_transfer_amount, item.currency_payment))) return false;
    // The delete button uses the same approved_at DESC, id DESC ordering as the database.
    const time = isoTimestampMicros(item.approved_at);
    const id = item.id.toLowerCase();
    if (seen.has(id) || (previousTime !== undefined
      && (time > previousTime || (time === previousTime && id >= previousId)))) return false;
    seen.add(id);
    previousTime = time;
    previousId = id;
  }
  return true;
}

export function unconfirmedTimePayrollMutation() {
  return NextResponse.json({ error: "ยังยืนยันผลรายการไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ" }, {
    status: 503, headers: { "Cache-Control": "private, no-store" },
  });
}
