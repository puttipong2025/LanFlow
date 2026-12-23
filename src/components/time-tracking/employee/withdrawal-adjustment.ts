import { authFetch } from "@/lib/auth-fetch";
import { isNewTimePayrollRequestReceipt, isWithdrawnAdjustmentReceipt, transactionDeletionSnapshot } from "@/lib/time-tracking/slip-receipts";
import { isPayrollMoney } from "@/lib/time-tracking/validation";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";

export function adjustmentDraft(row: unknown, summary: unknown, managerMode: boolean) {
  if (!isJsonObject(row) || !isUuid(row.id) || row.cancelled_at || !row.report_lock_no
    || !isJsonObject(summary) || !isPayrollMoney(summary.closedSlipFloor)) return null;
  const source = transactionDeletionSnapshot(row, summary);
  if (!source || !("latestTarget" in source) || source.pendingAdjustmentId) return null;
  return { id: row.id, profileId: row.profile_id, report: row.report_lock_no, managerMode,
    closedSlipFloor: summary.closedSlipFloor, source };
}

type AdjustmentCommand =
  | { action: "WITHDRAW_WITHDRAWAL_ADJUSTMENT"; payload: { adjustment_id: string } }
  | { action: "ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT" | "REQUEST_WITHDRAWAL_ADJUSTMENT";
      payload: { withdrawal_id: string; expected_base_amount: number; target_amount: number; expense_location_id?: string | null; reason: string } };

export async function postAdjustment(command: AdjustmentCommand) {
  const manager = command.action === "ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT";
  const response = await authFetch(manager ? "/api/lanflow/time-tracking/admin" : "/api/lanflow/time-tracking/user", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  }).catch(() => null);
  const json = await response?.json().catch(() => null);
  if (response && !response.ok && typeof json?.error === "string" && json.error.trim()) throw new Error(json.error);
  const withdrawing = command.action === "WITHDRAW_WITHDRAWAL_ADJUSTMENT";
  if (!response?.ok || json?.success !== true || !(withdrawing
    ? isWithdrawnAdjustmentReceipt(json.result, command.payload.adjustment_id)
    : isNewTimePayrollRequestReceipt(json.result))) {
    throw new Error(withdrawing
      ? "ไม่ทราบผลการถอนคำขอ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ"
      : "ไม่ทราบผลการปรับยอด กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ");
  }
}
