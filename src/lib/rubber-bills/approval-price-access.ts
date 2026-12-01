import { isJsonObject, isUuid } from "@/lib/validation/primitives";
export type RubberApprovalPriceAccess = { requestId: string; maxPrice: number | null; priceCap: number; allowed: boolean };
export function isRubberApprovalPriceAccess(value: unknown, ids: string[]): value is RubberApprovalPriceAccess[] {
  if (!Array.isArray(value) || value.length > ids.length) return false;
  const seen = new Set<string>();
  return value.every(row => {
    if (!isJsonObject(row) || !isUuid(row.requestId) || !ids.includes(row.requestId) || seen.has(row.requestId)
        || !(row.maxPrice === null || (typeof row.maxPrice === "number" && Number.isFinite(row.maxPrice) && row.maxPrice >= 0))
        || typeof row.priceCap !== "number" || !Number.isFinite(row.priceCap) || row.priceCap < 0 || typeof row.allowed !== "boolean") return false;
    seen.add(row.requestId); return true;
  });
}
