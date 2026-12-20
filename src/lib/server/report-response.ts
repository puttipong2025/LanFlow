import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { isJsonObject, isUuidV1ToV8 } from "@/lib/validation/primitives";
import { NextResponse } from "next/server";
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export function isReportMutationReceipt(value: unknown): value is Record<string, unknown> & { id: string; reportNo: string } {
  return isJsonObject(value) && isUuidV1ToV8(value.id)
    && typeof value.reportNo === "string" && value.reportNo.trim().length > 0;
}

export function reportMutationUnconfirmedResponse() {
  return NextResponse.json({ error: "ยังยืนยันผลการเปลี่ยนแปลงรายงานไม่ได้ กรุณาเปิดรายการล่าสุดเพื่อตรวจสอบ" }, {
    status: 503, headers: NO_STORE_HEADERS,
  });
}

const REPORT_ERROR_GROUPS = [
  {
    label: "บิลยาง",
    keywords: ["rubber_bill", "rubber bill", "บิลยาง"],
  },
  {
    label: "รับ–จ่าย",
    keywords: ["income_expense", "income expense", "rubber_export", "rubber export", "รับ-จ่าย", "รับ–จ่าย"],
  },
  {
    label: "สต็อกสินค้า",
    keywords: ["stock_entries", "stock_entry", "acid_stock", "stock_product", "สต็อก"],
  },
  {
    label: "เวลาและเงินเดือน",
    keywords: ["time_segment", "financial_transaction", "payroll_slip", "เงินเดือน"],
  },
  {
    label: "โอนเงิน",
    keywords: ["money_transfer", "bank_transfer", "cash_transfer", "โอนเงิน"],
  },
] as const;

export function reportErrorGroups(message: string): string[] {
  const normalized = message.toLowerCase();
  const groups = REPORT_ERROR_GROUPS
    .filter(({ keywords }) => keywords.some((keyword) => normalized.includes(keyword)))
    .map(({ label }) => label);

  return groups.length > 0 ? groups : ["ระบบรายงาน"];
}

export function reportErrorResponse(message: string) {
  const locked = cashCountLockResponse(message); if (locked) return locked;
  const normalized = message.toLowerCase();
  if (message.includes("ไม่มีสิทธิ์") || normalized.includes("access denied")) {
    return NextResponse.json({ error: message }, { status: 403, headers: NO_STORE_HEADERS });
  }
  if (message.includes("ไม่พบ")) {
    return NextResponse.json({ error: message }, { status: 404, headers: NO_STORE_HEADERS });
  }
  if (
    message.includes("ไม่มีรายการ") ||
    message.includes("ล่าสุด") ||
    message.includes("REPORT_LOCKED") ||
    message.includes("RUBBER_EXPORT_LOCKED") ||
    message.includes("CASH_COUNT_ACTIVE") ||
    message.includes("CASH_COUNT_LINKED") ||
    message.includes("ไม่อยู่ในสถานะ active")
  ) {
    return NextResponse.json({ error: message }, { status: 409, headers: NO_STORE_HEADERS });
  }
  console.error("Report operation failed", { message });
  return NextResponse.json({ error: "ระบบรายงานขัดข้อง กรุณาลองใหม่" }, { status: 500, headers: NO_STORE_HEADERS });
}

export function reportCreateErrorResponse(message: string) {
  const locked = cashCountLockResponse(message); if (locked) return locked;
  if (
    message.includes("ไม่มีสิทธิ์")
    || message.includes("access denied")
    || message.includes("ไม่มีรายการ")
    || message.includes("CASH_COUNT_ACTIVE")
  ) {
    return reportErrorResponse(message);
  }

  const status = reportErrorResponse(message).status;
  return NextResponse.json({
    error: "สร้างรายงานไม่สำเร็จ",
    errorGroups: reportErrorGroups(message),
  }, { status, headers: NO_STORE_HEADERS });
}
