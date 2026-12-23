import { useQueryClient } from "@tanstack/react-query";
import { authFetch } from "@/lib/auth-fetch";
import { isTimePayrollPaymentChangeReceipt, parseTimePayrollPayment } from "@/lib/time-tracking/payment-allocation";
import { isPayrollMoney } from "@/lib/time-tracking/validation";
import { isNonNegativePostgresInteger, isUuid } from "@/lib/validation/primitives";
import type { Location } from "@/types";
import { LazyPaymentAllocationModal } from "./LazyPaymentAllocationModal";
import { invalidatePaymentLocations } from "./invalidate-payment";
import { paymentScopeReason, reportLockReason, TIME_TRACKING_OFFLINE_MESSAGE } from "./policy";

export type PaymentSource = {
  id: string; profile_id: string; status: string; payment_revision: number; expense_location_id: string | null;
  cancelled_at?: string | null; report_lock_no?: string | null;
} & ({ type: "WITHDRAWAL"; amount: number } | { month: string; net_pay: number });

export function PaymentChangeDialog({
  source, rows, ownerUserId, online, loading, loadError, canManage, globalManager, locations,
  primaryLocationId, setMutation, refresh, onClose,
}: {
  source: PaymentSource; rows: PaymentSource[]; ownerUserId: string; online: boolean;
  loading: boolean; loadError: string | null; canManage: boolean; globalManager: boolean;
  locations: Location[]; primaryLocationId?: string | null; setMutation: (busy: boolean) => boolean | void;
  refresh: () => Promise<void>; onClose: () => void;
}) {
  const client = useQueryClient();
  const live = rows.find(row => row.id === source.id);
  const withdrawal = "type" in source;
  const amount = withdrawal ? source.amount : source.net_pay;
  const changed = !live || !isUuid(source.id) || !isPayrollMoney(amount) || amount <= 0
    || live.cancelled_at || live.status !== "APPROVED" || live.profile_id !== source.profile_id
    || !isNonNegativePostgresInteger(source.payment_revision) || live.payment_revision !== source.payment_revision
    || live.expense_location_id !== source.expense_location_id
    || (withdrawal ? !("type" in live) || live.type !== "WITHDRAWAL" || live.amount !== amount
      : !("month" in live) || live.month !== source.month || live.net_pay !== amount);
  const blockedReason = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError
    ?? (loading ? "กำลังตรวจสอบข้อมูลล่าสุด" : !canManage ? "ไม่มีสิทธิ์เปลี่ยนวิธีจ่าย"
      : changed ? "ข้อมูลการจ่ายเปลี่ยนแล้ว กรุณายกเลิกและตรวจสอบรายการล่าสุด"
      : reportLockReason(live) ?? paymentScopeReason(live, globalManager, locations));

  return <LazyPaymentAllocationModal
    locations={locations} paymentAmount={amount} expectedPaymentRevision={source.payment_revision}
    amountLabel={withdrawal ? "ยอดเบิกที่ใช้จ่าย" : "ยอดสุทธิที่ใช้จ่าย"}
    primaryLocationId={primaryLocationId} blockedReason={blockedReason} onClose={onClose}
    onSubmit={async (payment, comment) => {
      const expected = parseTimePayrollPayment(payment);
      if (blockedReason || !expected || setMutation(true) === false) return false;
      try {
        const res = await authFetch("/api/lanflow/time-tracking/admin", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "CHANGE_PAYMENT_ALLOCATION", payload: {
            source_type: withdrawal ? "transaction" : "payroll_slip", source_id: source.id,
            payment, admin_comment: comment,
          } }),
        }).catch(() => null);
        const json = await res?.json().catch(() => null);
        if (res && !res.ok && typeof json?.error === "string" && json.error.trim()) throw new Error(json.error);
        if (!res?.ok || json?.success !== true || !isTimePayrollPaymentChangeReceipt(json.result, expected)) {
          throw new Error("ไม่ทราบผลการเปลี่ยนวิธีจ่าย กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ");
        }
        onClose();
        await Promise.all([refresh(), invalidatePaymentLocations(client, ownerUserId,
          [source.expense_location_id, payment.expenseLocationId])]);
        return true;
      } finally {
        setMutation(false);
      }
    }}
  />;
}
