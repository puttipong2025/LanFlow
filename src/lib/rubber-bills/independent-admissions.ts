import type { SyncEvent } from "@/lib/idb-queue";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { isRubberBillNumbering, rubberBaseNumber } from "./numbering-contract";
import { parseFscPurchase } from "./fsc-purchase";

// ADR 0139. Only additive, device-numbered weighing creates can pass a lost
// acknowledgement. Unknown formats and linked resources stay in order.
function plainWeighing(event: SyncEvent) {
  const p = event.payload;
  if (!isJsonObject(p)) return false;
  const number = p.billNumbering;
  const fsc = p.purchaseFsc === undefined ? undefined : parseFscPurchase(p.purchaseFsc);
  const plainMode = p.purchaseFsc === undefined || (fsc && fsc.kind !== "fsc" && !fsc.sixCuts && fsc.documents.length === 0);
  const device = typeof p.localBillNo === "string" && /-(D\d{2,18})$/.exec(p.localBillNo)?.[1];
  return event.status === "pending" && event.operation === "create" && !event.serverId && !event.serverBillNo
    && p.operation === "create" && p.contractVersion === 2 && p.centralQueue === true && !p.queueAction
    && p.clientTempId === event.id && p.locationId === event.locationId && p.actorUserId === event.ownerUserId
    && isUuid(p.commandId) && p.idempotencyKey === p.commandId && p.expectedRevisionNo === 0
    && p.expectedCommandGeneration === 0 && p.expectedQueueVersion === 0
    && ["weighing", "บิลเครื่องชั่งเล็ก"].includes(p.billType as string) && p.inputMethod === "manual" && p.formulaVersion === 2
    && plainMode && !p.ocrUploadId && !p.currencyPayment && !p.targetRequestId
    && p.acidPackCount === 0 && p.deductionTotal === 0 && Array.isArray(p.items) && p.items.length > 0
    && p.items.every((item: unknown) => isJsonObject(item) && item.itemType === "weigh")
    && isRubberBillNumbering(number) && device && p.localBillNo === rubberBaseNumber(number.date, number.sequence, device);
}

export function independentAdmissions(a: SyncEvent, b: SyncEvent): boolean {
  return !!(plainWeighing(a) && plainWeighing(b)
    && a.ownerUserId === b.ownerUserId && a.locationId === b.locationId
    && a.id !== b.id && a.payload.commandId.toLowerCase() !== b.payload.commandId.toLowerCase()
    && a.payload.localBillNo !== b.payload.localBillNo);
}
