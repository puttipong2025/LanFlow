import { readPurchaseProduct } from "@/lib/purchase-product";
import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { rubberExportPaymentError } from "@/lib/server/rubber-export-payment";
import { NextResponse } from "next/server";
import { hasSystemManagerAccess, type AuthTokenPayload } from "@/lib/server/auth";
import type { RubberExportSummary } from "@/types/rubber-exports";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function canAccessRubberExports(auth: AuthTokenPayload, locationId: string) {
  return hasSystemManagerAccess(auth)
    || (auth.role === "admin" && auth.locationIds.some(id => id.toLowerCase() === locationId.toLowerCase()));
}

export function canAdministerRubberExports(auth: AuthTokenPayload, locationId: string) {
  return hasSystemManagerAccess(auth)
    || (
      auth.role === "admin"
      && auth.canManageRubberExports
      && auth.locationIds.some(id => id.toLowerCase() === locationId.toLowerCase())
    );
}

export function rubberExportErrorResponse(message: string) {
  if (message.startsWith("CASH_COUNT_ACTIVE:") || /^REX_(REFRESH_REQUIRED|CONFLICT|FORBIDDEN|INVALID|NOT_FOUND):/.test(message)) return rubberExportPaymentError(message);
  const locked = cashCountLockResponse(message); if (locked) return locked;
  if (/^BONUS_(HISTORY_LOCKED|SOURCE_CHANGED):/.test(message)) return NextResponse.json({ error: message.replace(/^BONUS_[A-Z_]+:\s*/, "") }, { status: 409 });
  if (message.includes("RUBBER_EXPORT_PRECISION")) {
    return NextResponse.json(
      { error: "น้ำหนักและค่าใช้จ่ายรองรับทศนิยมไม่เกิน 2 ตำแหน่ง" },
      { status: 400 },
    );
  }
  if (message.includes("RUBBER_EXPORT_VALUE_OUT_OF_RANGE")) {
    return NextResponse.json(
      { error: "ยอดค่าทำงานเกินขอบเขตที่ระบบรองรับ" },
      { status: 400 },
    );
  }
  if (message.includes("ไม่มีสิทธิ์") || message.includes("access denied")) {
    return NextResponse.json({ error: message }, { status: 403 });
  }
  if (message.includes("ไม่พบ")) {
    return NextResponse.json({ error: message }, { status: 404 });
  }
  if (
    message.includes("PURCHASE_PRODUCT_MISMATCH") ||
    message.includes("INVALID_RUBBER_BILL") ||
    message.includes("RUBBER_EXPORT_SELECTION") ||
    message.includes("REPORT_LOCKED") ||
    message.includes("RUBBER_EXPORT_LOCKED") ||
    message.includes("RUBBER_EXPORT_FUTURE_BILL") ||
    message.includes("BRANCH_RECEIPT_SOURCE_LOCKED") ||
    message.includes("BRANCH_RECEIPT_SOURCE_STALE") ||
    message.includes("RUBBER_EXPORT_SOLD_OUT") ||
    message.includes("ถูกจอง") ||
    message.includes("ฉบับร่าง") ||
    message.includes("ตรวจสอบแล้ว") ||
    message.includes("ลบแล้ว") ||
    message.includes("น้ำหนัก")
  ) {
    return NextResponse.json({ error: message }, { status: 409 });
  }
  return NextResponse.json({ error: "ดำเนินการส่งออกยางไม่สำเร็จ กรุณาลองใหม่" }, { status: 500 });
}

function number(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function mapRubberExportRow(row: Record<string, any>): RubberExportSummary {
  const location = Array.isArray(row.locations) ? row.locations[0] : row.locations;
  const itemCount = Array.isArray(row.rubber_export_items)
    ? row.rubber_export_items[0]?.count ?? row.rubber_export_items.length
    : 0;
  const reservations = row.export_vehicle_weigh_bill_reservations;
  const reservationCount = Array.isArray(reservations)
    ? Number(reservations[0]?.count ?? reservations.length)
    : Number(reservations?.count ?? 0);
  return {
    id: row.id,
    ...(row.product_type !== undefined && row.product_type !== "rubber" ? { productType: readPurchaseProduct(row.product_type) } : {}),
    exportNo: row.export_no,
    locationId: row.location_id,
    locationName: location?.name ?? "",
    status: row.status,
    previousStatus: row.previous_status,
    originalWeightTotal: number(row.original_weight_total),
    paidTotal: number(row.paid_total),
    rubberValueTotal: number(row.rubber_value_total),
    averagePrice: number(row.average_price),
    currentWeight: row.current_weight === null ? null : number(row.current_weight),
    weightLossPercent: row.weight_loss_percent === null ? null : number(row.weight_loss_percent),
    workRate: row.work_rate === null ? null : number(row.work_rate),
    otherOperatingCost: number(row.other_operating_cost),
    workTotal: row.work_total === null ? null : number(row.work_total),
    expenseDestination: row.expense_destination,
    payment: Array.isArray(row.rubber_export_payments) ? row.rubber_export_payments[0] ?? null : row.rubber_export_payments ?? null,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    verifiedByName: row.verified_by_name,
    verifiedAt: row.verified_at,
    soldOutAt: row.sold_out_at ?? null,
    soldOutByName: row.sold_out_by_name ?? null,
    hasWexReservation: Number.isFinite(reservationCount) && reservationCount > 0,
    hasWorkTransfer: row.has_work_transfer === true,
    deletedByName: row.deleted_by_name,
    deletedAt: row.deleted_at,
    itemCount: number(itemCount),
    reportLockNo: row.report_lock_no,
    ageCalculatedAt: row.age_calculated_at ?? null,
    averageAgeHours: row.average_age_hours === null || row.average_age_hours === undefined
      ? null : number(row.average_age_hours),
    oldestAgeHours: row.oldest_age_hours === null || row.oldest_age_hours === undefined
      ? null : number(row.oldest_age_hours),
    estimatedAgeItemCount: row.estimated_age_item_count === null || row.estimated_age_item_count === undefined
      ? null : number(row.estimated_age_item_count),
    officialAgeCutoffAt: row.official_age_cutoff_at ?? null,
    officialAverageAgeHours: row.official_average_age_hours === null || row.official_average_age_hours === undefined
      ? null : number(row.official_average_age_hours),
    officialOldestAgeHours: row.official_oldest_age_hours === null || row.official_oldest_age_hours === undefined
      ? null : number(row.official_oldest_age_hours),
    officialEstimatedAgeItemCount: row.official_estimated_age_item_count === null || row.official_estimated_age_item_count === undefined
      ? null : number(row.official_estimated_age_item_count),
    receiptBillId: row.receipt_bill_id ?? null,
    receiptBillNo: row.receipt_bill_no ?? null,
    receiptLocationName: row.receipt_location_name ?? null,
  };
}
