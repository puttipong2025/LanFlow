import { isCurrencyPayment, type CurrencyPayment } from "./payment";
import { receiptText, type ReceiptLanguage } from "@/lib/receipt-language";

export function escapeReceiptValue(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
export function renderReceiptPayment(payment: CurrencyPayment, direction: "income" | "expense", language: ReceiptLanguage = "th") {
  const t = (text: string) => receiptText(language, text);
  if (!isCurrencyPayment(payment) || payment.kind === "exchange") throw new Error("ข้อมูลยอดรับ–จ่ายในเอกสารไม่ถูกต้อง");
  const money = (n: number, digits: number) => n.toLocaleString("th-TH", {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
  const label = t(direction === "income" ? "รับจริง" : "จ่ายจริง");
  const mode = t(payment.mode === "mixed" ? "บาทและกีบ" : payment.mode === "kip" ? "กีบ" : "บาท");
  const row = (amount: number, unit: string, digits: number) => `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:2px 0"><span style="font-size:12px;font-weight:400">${unit}</span><strong style="font-size:19px;font-variant-numeric:tabular-nums;white-space:nowrap">${money(amount, digits)} ${unit}</strong></div>`;
  return `<section aria-label="${label}" style="margin-top:8px;border:2px solid #000;border-radius:3px;padding:6px 7px;break-inside:avoid"><div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:3px"><strong style="font-size:13px">${label}</strong><span style="font-size:10px">${mode}</span></div>${payment.mode !== "kip" ? row(payment.baht, t("บาท"), 2) : ""}${payment.mode !== "baht" ? row(payment.kip, t("กีบ"), 0) : ""}</section>`;
}
