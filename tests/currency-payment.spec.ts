import { expect, test } from "@playwright/test";
import { billPayment, directPayment, exchangePayment, paymentReferenceBaht, currencyEffects, isCurrencyPayment, isZeroReferenceCurrency } from "@/lib/currency/payment";
import { renderReceiptPayment } from "@/lib/currency/receipt-payment";
import { renderSaleReceiptHtml } from "@/lib/income-expense/sale-receipt";
import { validCashCountCounts } from "@/lib/cash-count-validation";
import { CASH_DENOMINATIONS } from "@/types/cash-counts";
import { KIP_DENOMINATIONS } from "@/lib/currency/payment";
import { loadSourceModule } from "./helpers/load-source-module";
import { parseKipSettings } from "@/lib/currency/settings";

test("bill conversion rounds exact halfway up and keeps source value separate", () => {
  const p = billPayment("mixed", 2000, 1000, 600.25);
  expect(p.kip).toBe(600500);
  expect(p.kipBeforeRounding).toBe(600250);
  expect(p.roundingDifference).toBe(250);
  expect(currencyEffects("expense", 2000, p)).toEqual({ incomeBaht: 0, expenseBaht: 1000, incomeKip: 0, expenseKip: 600500 });
  expect(billPayment("baht", 2000, 0, 600).baht).toBe(2000);
  expect(() => billPayment("mixed", 100, 101, 600)).toThrow();
});
test("direct actual kip is never rounded and reference money never adds cash", () => {
  const p = directPayment("mixed", 1000, 600250, 600);
  expect(p.kip).toBe(600250);
  expect(paymentReferenceBaht(p)).toBe(2000.42);
  expect(currencyEffects("income", 2000.42, p).incomeBaht).toBe(1000);
  expect(isCurrencyPayment(p)).toBe(true);
  expect(() => directPayment("baht", 10, 1, 600)).toThrow();
  expect(() => directPayment("kip", 0, 1.5, 600)).toThrow();
});
test("exchange has opposing native legs and a manually selected immutable rate", () => {
  const forward = exchangePayment("to_kip", 15000, 635);
  expect(forward.kip).toBe(9525000);
  expect(currencyEffects("expense", 15000, forward)).toEqual({ incomeBaht: 0, expenseBaht: 15000, incomeKip: 9525000, expenseKip: 0 });
  const back = exchangePayment("to_baht", 600250, 600);
  expect(back.baht).toBe(1000.42);
  expect(back.kip).toBe(600250);
  expect(currencyEffects("income", back.baht, back).expenseKip).toBe(600250);
  expect(() => exchangePayment("to_kip", 10, 0)).toThrow();
});
test("currency boundaries preserve tiny native amounts and reject overflowing references", () => {
  const tiny = directPayment("kip", 0, 1, 999999);
  expect(paymentReferenceBaht(tiny)).toBe(0);
  expect(isZeroReferenceCurrency(tiny, 0)).toBe(true);
  expect(isZeroReferenceCurrency(undefined, 0)).toBe(false);
  expect(() => paymentReferenceBaht(directPayment("kip", 0, 999999999999, .0001))).toThrow();
  expect(isZeroReferenceCurrency(directPayment("kip", 0, 999999999999, .0001), 0)).toBe(false);
  expect(() => billPayment("kip", 999999999.99, 0, 999999)).toThrow();
  expect(isCurrencyPayment({ ...tiny, rateRevision: -1 })).toBe(false);
  expect(isCurrencyPayment(billPayment("baht", 0, 0, 600))).toBe(true);
  expect(renderReceiptPayment(billPayment("baht", 0, 0, 600), "income")).toContain("0.00 บาท");
});
for (const mode of [undefined, "baht", "kip", "mixed"] as const) test(`sale PDF has only actual receipt amounts (${mode ?? "legacy baht"})`, () => {
  const currencyPayment = mode ? billPayment(mode, 10000, 4000, 600) : undefined;
  const html = renderSaleReceiptHtml({ branchName: "สาขาทดสอบ", referenceNo: "DEMO-SALE", txDateText: "04/12/2569", createdByName: "ผู้ทดสอบ",
    lines: [{ title: "สินค้า <script>", quantity: 10, unitPrice: 1000, total: 10000 }], total: 10000, currencyPayment });
  expect(html.match(/>รับจริง</g)).toHaveLength(1);
  if (mode === "mixed") { expect(html).toContain("3,600,000 กีบ"); expect(html).toContain("4,000.00 บาท"); }
  if (mode === "kip") expect(html).toContain("6,000,000 กีบ");
  if (!mode || mode === "baht") expect(html).toContain("10,000.00 บาท");
  expect(html).not.toContain("ยอดรวม"); expect(html).not.toContain("สินค้า <script>");
  expect(() => renderReceiptPayment(exchangePayment("to_kip", 1000, 600), "expense")).toThrow();
});
test("cash counting namespaces keep equal denomination values in different currencies", () => {
  const baht = Object.fromEntries(CASH_DENOMINATIONS.map(d => [d, 0]));
  const kip = Object.fromEntries(KIP_DENOMINATIONS.map(d => [`kip_${d}`, 0]));
  expect(validCashCountCounts(baht)).toBe(true); expect(validCashCountCounts({ ...baht, ...kip })).toBe(true);
  expect(validCashCountCounts({ ...baht, kip_1000: 1 })).toBe(false);
  expect(validCashCountCounts({ ...baht, ...kip, kip_500: -1 })).toBe(false);
});

test("settings cache preserves latest revision across tabs and isolates accounts and branches", () => {
  const values = new Map<string, string>();
  const localStorage = { get length() { return values.size; }, key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
  const cache = loadSourceModule<typeof import("../src/lib/currency/settings-cache")>("src/lib/currency/settings-cache.ts", {}, { localStorage });
  const old = { visible: true, rate: 600, revision: 1 }, latest = { visible: false, rate: 635, revision: 2 };
  cache.rememberKipSettings("owner", "a", latest); cache.rememberKipSettings("owner", "a", old);
  expect(cache.latestKipSettings("owner", "a", old)).toEqual(latest);
  expect(cache.latestKipSettings("other", "a", old)).toEqual(old);
  expect(cache.latestKipSettings("owner", "b", old)).toEqual(old);
  values.set("lanflow:kip-settings:owner:a:99", JSON.stringify({ ...old, revision: 100 }));
  expect(cache.latestKipSettings("owner", "a", old)).toEqual(latest);
  cache.clearKipSettingsCache("owner"); expect(cache.latestKipSettings("owner", "a")).toBeUndefined();
  expect(parseKipSettings({ visible: true, rate: 0, revision: 1 })).toBeNull();
  expect(parseKipSettings({ visible: false, rate: 600.12345, revision: 1 })).toBeNull();
});
