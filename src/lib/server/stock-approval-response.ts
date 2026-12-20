import { NextResponse } from "next/server";
import { isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import { cashCountLockResponse } from "./cash-count-lock-response";
import { summarizeUpstreamError } from "./auth-access-failure";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const businessMessages = new Set([
  "Unauthorized or inactive user", "Location access denied", "Invalid decision", "Invalid stock product request type",
  "ไม่พบรายการสต็อก", "ไม่พบรายการสต็อกที่ลบได้", "รายการย้ายสต็อกต้องลบจากฝั่งย้ายออกเท่านั้น",
  "ลบได้เฉพาะรายการรับเข้า หรือย้ายออก", "รายการย้ายนี้ไม่สมบูรณ์", "ไม่พบรายการย้ายเข้าคู่กัน",
  "กรุณาระบุชื่อสินค้า", "มีสินค้านี้ในสต็อกแล้ว", "ไม่พบสินค้า", "ไม่พบสินค้าในสต็อก",
  "เฉพาะผู้จัดการระบบเท่านั้นที่อนุมัติหรือปฏิเสธได้", "ไม่พบคำขออนุมัติ", "คำขอนี้ถูกดำเนินการไปแล้ว",
  "รายการย้ายนี้ไม่สมบูรณ์ จึงลบไม่ได้", "ลบสินค้าไม่ได้ เพราะยังมียอดคงเหลือในสต็อก",
  "ไม่มีสิทธิ์เพิ่มสินค้า", "รายการขายชื่อนี้ผูกกับสินค้าอื่นแล้ว",
]);

export function stockApprovalFailure(error?: unknown) {
  const message = error instanceof Error || isJsonObject(error) ? error.message : undefined;
  const locked = cashCountLockResponse(message);
  if (locked) return locked;
  if (error) console.error("Stock approval unavailable", summarizeUpstreamError(error));
  return NextResponse.json({ status: "failed", errorMessage: "ระบบคำขออนุมัติสต็อกไม่พร้อมใช้งาน กรุณาลองใหม่" }, {
    status: 503, headers: { ...headers, "Retry-After": "3" },
  });
}

export function stockApprovalResultResponse(data: unknown, status: "pending" | "approved" | "rejected", requestId?: string) {
  if (!isJsonObject(data)) return stockApprovalFailure();
  if (data.status === "failed") {
    const locked = cashCountLockResponse(data.errorMessage);
    if (locked) return locked;
    if (typeof data.errorMessage === "string" && businessMessages.has(data.errorMessage)) {
      return NextResponse.json({ status: "failed", errorMessage: data.errorMessage }, { status: 400, headers });
    }
    return stockApprovalFailure({ message: data.errorMessage });
  }
  if (data.status !== status || !isUuid(data.requestId) || (requestId && !sameUuid(data.requestId, requestId))) {
    return stockApprovalFailure();
  }
  return NextResponse.json(data, { headers });
}
