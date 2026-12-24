import { validSpacing } from "./receipt-spacing";

export const DEFAULT_SPACING = { spacingMm: 40, revision: 0 };
export type ReceiptSpacing = typeof DEFAULT_SPACING;
export function parseReceiptSpacing(value: unknown): ReceiptSpacing | null {
  if (!value || typeof value !== "object") return null;
  const v = value as ReceiptSpacing;
  return validSpacing(v.spacingMm) && Number.isInteger(v.revision) && v.revision >= 0 && v.revision <= 2147483647
    ? { spacingMm: v.spacingMm, revision: v.revision } : null;
}
