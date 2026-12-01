import type { RubberExportSummary } from "@/types/rubber-exports";

export function rubberExportPaymentLabel(row: Pick<RubberExportSummary, "status" | "expenseDestination" | "payment" | "workTotal">) {
  if (row.status === "draft") return { method: "ยังไม่เลือก", status: "" };
  if (row.payment && row.workTotal === 0) return { method: "ไม่มียอดจ่าย", status: "" };
  if (row.expenseDestination === "external") return { method: "ลงโอนเงิน", status: "" };
  if (row.expenseDestination === "off_system") return { method: "จ่ายนอกระบบ", status: "รายการเดิม" };
  return { method: "ลงรับ-จ่าย", status: !row.payment ? "รายการเดิม"
    : row.payment.payment_status === "paid" ? "ยืนยันจ่ายแล้ว" : "รอยืนยันจ่าย" };
}
