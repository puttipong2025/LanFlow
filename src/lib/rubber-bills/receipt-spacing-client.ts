import { authFetch } from "@/lib/auth-fetch";
import { DEFAULT_SPACING, parseReceiptSpacing, type ReceiptSpacing } from "./receipt-spacing-settings";

export const RECEIPT_SPACING_ENDPOINT = "/api/lanflow/receipt-spacing";
const key = (owner: string) => `lanflow:receipt-spacing:${owner}`;
export function cachedReceiptSpacing(owner: string): ReceiptSpacing {
  try { return parseReceiptSpacing(JSON.parse(localStorage.getItem(key(owner)) ?? "null")) ?? DEFAULT_SPACING; }
  catch { return DEFAULT_SPACING; }
}
export function rememberReceiptSpacing(owner: string, value: unknown) {
  const parsed = parseReceiptSpacing(value), cached = cachedReceiptSpacing(owner);
  const latest = parsed && parsed.revision >= cached.revision ? parsed : cached;
  try { if (owner) localStorage.setItem(key(owner), JSON.stringify(latest)); } catch { /* Optional cache. */ }
  return latest;
}
export async function readReceiptSpacing(owner: string, signal?: AbortSignal) {
  const response = await authFetch(RECEIPT_SPACING_ENDPOINT, {
    cache: "no-store", signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(2000)]),
  });
  const data = await response.json().catch(() => null);
  const settings = parseReceiptSpacing(data?.settings);
  if (!response.ok || !settings) throw new Error(data?.error ?? "อ่านระยะห่างไม่สำเร็จ");
  signal?.throwIfAborted();
  return rememberReceiptSpacing(owner, settings);
}
export async function receiptSpacingForPrint(owner: string, signal: AbortSignal) {
  try { if (navigator.onLine) return (await readReceiptSpacing(owner, signal)).spacingMm; }
  catch { signal.throwIfAborted(); }
  signal.throwIfAborted();
  return cachedReceiptSpacing(owner).spacingMm;
}
