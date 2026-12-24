export const RECEIPT_BODY_MM = 72;
export const RECEIPT_PAGE_MM = 80;
export const DEFAULT_SPACING = { spacingMm: 40, revision: 0 };
export type ReceiptSpacing = typeof DEFAULT_SPACING;
export function validSpacing(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 10 && value <= 50;
}
export function parseReceiptSpacing(value: unknown): ReceiptSpacing | null {
  if (!value || typeof value !== "object") return null;
  const v = value as ReceiptSpacing;
  return validSpacing(v.spacingMm) && Number.isInteger(v.revision) && v.revision >= 0 && v.revision <= 2147483647
    ? { spacingMm: v.spacingMm, revision: v.revision } : null;
}
export function receiptSpacingHeight(value: unknown) {
  return (validSpacing(value) ? value : 40) * RECEIPT_BODY_MM / RECEIPT_PAGE_MM;
}
