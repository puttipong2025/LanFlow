export const RECEIPT_BODY_MM = 72;
export const RECEIPT_PAGE_MM = 80;
export function validSpacing(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 10 && value <= 50;
}
export function receiptSpacingHeight(value: unknown) {
  return (validSpacing(value) ? value : 40) * RECEIPT_BODY_MM / RECEIPT_PAGE_MM;
}
