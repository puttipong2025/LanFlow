import { isIsoTimestamp, isJsonObject, sameUuid } from "@/lib/validation/primitives";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function parseSyncedStockResult(data: unknown, payload: Record<string, unknown>) {
  if (!isJsonObject(data) || data.status !== "synced") return null;
  if (payload.action === "receive"
    && sameUuid(data.id, payload.entryId)
    && isNonEmptyString(data.serverBillNo)
    && isIsoTimestamp(data.serverReceivedAt)) {
    return {
      status: "synced",
      id: data.id,
      serverBillNo: data.serverBillNo,
      serverReceivedAt: data.serverReceivedAt,
    };
  }
  if (payload.action === "transfer"
    && sameUuid(data.outId, payload.outId)
    && sameUuid(data.inId, payload.inId)
    && isNonEmptyString(data.transferBillNo)
    && isIsoTimestamp(data.serverReceivedAt)) {
    return {
      status: "synced",
      outId: data.outId,
      inId: data.inId,
      transferBillNo: data.transferBillNo,
      serverReceivedAt: data.serverReceivedAt,
    };
  }
  return null;
}
