import { isJsonObject, isUuid, isIsoTimestamp, isoTimestampMicros } from "@/lib/validation/primitives";
import type { PurchaseProduct } from "@/lib/purchase-product";

export type PurchaseHistoryRow = {
  id: string; locationId: string; locationName: string; productType: PurchaseProduct;
  operation: "create" | "update"; status: "approved" | "rejected";
  requester: string; requestedAt: string; decider: string; decidedAt: string;
  snapshot: Record<string, unknown>;
};
export type PurchaseHistory = { rows: PurchaseHistoryRow[]; retentionDays: number };
export function isPurchaseHistory(value: unknown, product: PurchaseProduct, location?: string | null, requestId?: string | null,
  before?: { at: string; id: string }): value is PurchaseHistory {
  if (!isJsonObject(value) || !Number.isInteger(value.retentionDays) || Number(value.retentionDays) < 1
    || Number(value.retentionDays) > 365 || !Array.isArray(value.rows) || value.rows.length > 31) return false;
  const ids = new Set<string>();
  let previous = before ? { at: isoTimestampMicros(before.at), id: before.id.toLowerCase() } : undefined;
  return value.rows.every(row => {
    if (!isJsonObject(row) || !isUuid(row.id) || !isUuid(row.locationId) || row.productType !== product
      || (location && row.locationId !== location) || (requestId && row.id !== requestId)
      || !["create", "update"].includes(String(row.operation)) || !["approved", "rejected"].includes(String(row.status))
      || (row.status === "rejected" && row.operation !== "create") || !isJsonObject(row.snapshot)
      || ![row.locationName,row.requester,row.decider].every(v => typeof v === "string")
      || !isIsoTimestamp(row.requestedAt) || !isIsoTimestamp(row.decidedAt) || ids.has(row.id.toLowerCase())) return false;
    const snapshot = row.snapshot;
    if (typeof snapshot.incomplete !== "boolean" || (!snapshot.incomplete &&
      ![snapshot.netWeight, snapshot.averagePrice, snapshot.netRubberValue, snapshot.deductionTotal, snapshot.netTotal]
        .every(v => typeof v === "number" && Number.isFinite(v)))
      || (snapshot.items !== undefined && !snapshot.incomplete && !Array.isArray(snapshot.items))) return false;
    const point = { at: isoTimestampMicros(row.decidedAt), id: row.id.toLowerCase() };
    if (previous && (point.at > previous.at || (point.at === previous.at && point.id >= previous.id))) return false;
    previous = point;
    ids.add(point.id); return true;
  });
}
