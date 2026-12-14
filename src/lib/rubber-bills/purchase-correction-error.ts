import { isPostgresText } from "@/lib/validation/primitives";

export function purchaseCorrectionWeightMessage(value: unknown): string | null {
  const prefix = "PURCHASE_CORRECTION_WEIGHT: ";
  return typeof value === "string" && value.startsWith(prefix) && value.length <= 512 && isPostgresText(value)
    ? value.slice(prefix.length) : null;
}
