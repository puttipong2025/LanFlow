import { NextResponse } from "next/server";
import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";

const noStore = { "Cache-Control": "private, no-store" };
const businessStatuses = new Map([
  ["REX_FORBIDDEN", 403], ["REX_INVALID", 400], ["REX_NOT_FOUND", 404],
  ["REX_CONFLICT", 409], ["REX_REFRESH_REQUIRED", 409],
]);

export function rubberExportPaymentError(message: string) {
  const locked = cashCountLockResponse(message);
  if (locked) return locked;
  if (message.startsWith("CASH_COUNT_ACTIVE:")) return NextResponse.json({ error: "สาขากำลังนับเงิน กรุณารอให้เสร็จก่อน" }, { status: 409, headers: noStore });
  const prefix = message.split(":", 1)[0];
  const status = businessStatuses.get(prefix);
  if (status) return NextResponse.json({ error: message.slice(prefix.length + 1).trim() }, { status, headers: noStore });
  if (message.includes("REPORT_LOCKED")) return NextResponse.json({ error: "รายการติดรายงาน ต้องลบรายงานตามลำดับก่อน" }, { status: 409, headers: noStore });
  return NextResponse.json({ error: "ดำเนินการค่าทำงาน REX ไม่สำเร็จ กรุณาโหลดข้อมูลใหม่" }, { status: 500, headers: noStore });
}
