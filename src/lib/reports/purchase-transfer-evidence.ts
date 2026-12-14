import { isJsonObject, isNonNegativeNumeric12Scale2, isUuid } from "@/lib/validation/primitives";

function validSlips(value: unknown) {
  return Array.isArray(value) && value.every(slip => isJsonObject(slip)
    && isNonNegativeNumeric12Scale2(slip.amount) && slip.amount > 0
    && isNonNegativeNumeric12Scale2(slip.fee));
}

function validTransfer(value: unknown) {
  if (!isJsonObject(value) || !isUuid(value.id) || !isNonNegativeNumeric12Scale2(value.net_amount_to_pay)
    || typeof value.is_payment_bundle !== "boolean" || !validSlips(value.money_transfer_slips)) return false;
  if (value.branch_paid_amount != null && !isNonNegativeNumeric12Scale2(value.branch_paid_amount)) return false;
  return !value.is_payment_bundle || (Array.isArray(value.purchase_bundle_children)
    && value.purchase_bundle_children.every(child => isJsonObject(child) && isUuid(child.id)
      && isNonNegativeNumeric12Scale2(child.net_amount_to_pay)
      && isNonNegativeNumeric12Scale2(child.bundle_allocated_amount)
      && (child.branch_paid_amount == null || isNonNegativeNumeric12Scale2(child.branch_paid_amount))
      && validSlips(child.money_transfer_slips)));
}

export function parsePurchaseTransferEvidence(value: unknown, expected: { transferIds: string[]; supplementIds: string[] }): {
  snapshots: Record<string, any>[];
  supplements: Record<string, any>[];
} {
  if (!isJsonObject(value) || !Array.isArray(value.snapshots) || !Array.isArray(value.supplements)
    || !value.snapshots.every(validTransfer) || !value.supplements.every(validTransfer)
    || new Set(value.snapshots.map(row => row.id)).size !== value.snapshots.length) {
    throw new Error("Invalid purchase transfer report evidence");
  }
  const transferIds = new Set(expected.transferIds.map(id => id.toLowerCase()));
  const supplementIds = new Set(expected.supplementIds.map(id => id.toLowerCase()));
  const seen = new Set<string>();
  if (value.snapshots.some(row => !transferIds.has(row.id.toLowerCase()))) {
    throw new Error("Purchase transfer snapshot does not belong to the report");
  }
  for (const row of value.supplements) {
    const slip = row.money_transfer_slips[0];
    if (row.is_payment_bundle || row.money_transfer_slips.length !== 1 || !isUuid(slip?.id)
      || !supplementIds.has(slip.id.toLowerCase()) || seen.has(slip.id.toLowerCase())
      || row.net_amount_to_pay !== slip.amount || row.branch_paid_amount !== 0) {
      throw new Error("Purchase supplementary evidence does not match the report");
    }
    seen.add(slip.id.toLowerCase());
  }
  if (seen.size !== supplementIds.size) throw new Error("Incomplete purchase supplementary evidence");
  return { snapshots: value.snapshots, supplements: value.supplements };
}
