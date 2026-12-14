import { isIsoTimestamp, isJsonObject, isUuidV1ToV8 } from "@/lib/validation/primitives";

type CancellationEvidence = { bill: Record<string, unknown>; cancelledAt: string; adjustment: boolean };

export function parsePurchaseCancellationEvidence(
  value: unknown,
  expected: { originalIds: string[]; adjustmentIds: string[] },
): CancellationEvidence[] {
  if (!Array.isArray(value)) throw new Error("Invalid purchase cancellation report evidence");
  const originalIds = new Set(expected.originalIds.map(id => id.toLowerCase()));
  const adjustmentIds = new Set(expected.adjustmentIds.map(id => id.toLowerCase()));
  const seen = new Set<string>();
  const seenAdjustments = new Set<string>();
  const rows: CancellationEvidence[] = [];
  for (const row of value) {
    if (!isJsonObject(row) || typeof row.adjustment !== "boolean" || !isIsoTimestamp(row.cancelledAt)
      || !isJsonObject(row.bill) || !isUuidV1ToV8(row.bill.id)
      || typeof row.bill.customer_name !== "string"
      || ![row.bill.net_weight, row.bill.net_total, row.bill.net_rubber_value, row.bill.deduction_total, row.bill.average_price]
        .every(amount => typeof amount === "number" && Number.isFinite(amount) && amount >= 0)) {
      throw new Error("Invalid purchase cancellation report evidence");
    }
    const id = row.bill.id.toLowerCase();
    const key = `${row.adjustment}:${id}`;
    if (seen.has(key) || !(row.adjustment ? adjustmentIds : originalIds).has(id)) {
      throw new Error("Purchase cancellation evidence does not match the report");
    }
    seen.add(key);
    if (row.adjustment) seenAdjustments.add(id);
    rows.push({ bill: { ...row.bill, id }, cancelledAt: row.cancelledAt, adjustment: row.adjustment });
  }
  if (seenAdjustments.size !== adjustmentIds.size) throw new Error("Incomplete purchase cancellation report evidence");
  return rows;
}
