import { isJsonObject, isUuid } from "@/lib/validation/primitives";
type PriceReason = "NOT_READY" | "MISSING_PRICE" | "OVER_LIMIT";
export type RubberApprovalPriceAccess = {
  requestId: string; maxPrice: number | null; priceCap: number; allowed: boolean; reason?: PriceReason | null;
};

export function approvalPriceMessage(reason: unknown) {
  if (reason === "NOT_READY") return "ยังไม่ตั้งราคากลาง";
  if (reason === "MISSING_PRICE") return "ข้อมูลราคารายการชั่งไม่ครบ";
  return "ราคาเกินเพดาน ต้องให้ System Manager หรือ Super Admin อนุมัติ";
}

export function isRubberApprovalPriceAccess(value: unknown, ids: string[]): value is RubberApprovalPriceAccess[] {
  if (!Array.isArray(value) || value.length > ids.length) return false;
  const seen = new Set<string>();
  return value.every(row => {
    if (!isJsonObject(row) || !isUuid(row.requestId) || !ids.includes(row.requestId) || seen.has(row.requestId)
        || !(row.maxPrice === null || (typeof row.maxPrice === "number" && Number.isFinite(row.maxPrice) && row.maxPrice >= 0))
        || typeof row.priceCap !== "number" || !Number.isFinite(row.priceCap) || row.priceCap < 0 || typeof row.allowed !== "boolean") return false;
    if (row.reason !== undefined) {
      const expected = row.priceCap === 0 ? "NOT_READY" : row.maxPrice === null ? "MISSING_PRICE"
        : row.maxPrice > row.priceCap ? "OVER_LIMIT" : null;
      if (row.reason !== expected || (expected === null && !row.allowed)) return false;
    }
    seen.add(row.requestId); return true;
  });
}
