import { expect, test } from "@playwright/test";
import { billPayment } from "../src/lib/currency/payment";
import { renderReceiptPayment } from "../src/lib/currency/receipt-payment";
import { renderRubberBillReceiptHtml, resolveRubberBillReceiptForPrint } from "../src/components/rubber-bills/bill-display";
import { renderFscCoupon } from "../src/lib/rubber-bills/fsc-coupon";
import { buildWeighingAppointmentTicket } from "../src/lib/rubber-bills/weighing-appointment";
import { buildCustomWeighingQueueTicket } from "../src/lib/rubber-bills/custom-weighing-queue";
import { buildWeighingQueueTicket } from "../src/lib/rubber-bills/weighing-queue";
import { laoBahtText, receiptBillDate, receiptWeighLabel } from "../src/lib/receipt-language";
import { loadSourceModule } from "./helpers/load-source-module";
import { laoBillModel, laoQueueItem, laoReceiptDocuments } from "./lao-receipt.fixture";
import type { RubberBill } from "../src/types";

for (const productType of ["rubber", "cassava", "dried_cassava"] as const) {
  for (const mode of ["baht", "kip", "mixed"] as const) test(`${productType} / ${mode}: changes copy only and preserves actual money`, () => {
    const payment = billPayment(mode, 20000, 4000, 600);
    const model = { ...laoBillModel, productType, currencyPayment: payment,
      deductions: [{ label: "ราคา กีบ <ชื่อเดิม>", amount: 25 }] };
    const before = JSON.stringify(model);
    const html = renderRubberBillReceiptHtml(model, { language: "lo" });
    expect(html).toContain('lang="lo"'); expect(html).toContain("ຈ່າຍຕົວຈິງ");
    expect(html).toContain("16/12/2026"); expect(html).toContain("ຊັ່ງ1");
    expect(html).toContain("ลูกค้าตัวอย่าง &lt;ราคา &amp; บาท&gt;");
    expect(html).toContain("ราคา กีบ &lt;ชื่อเดิม&gt;");
    if (mode !== "kip") expect(html).toContain(`${payment.baht.toLocaleString("th-TH", {minimumFractionDigits:2})} ບາດ`);
    if (mode !== "baht") expect(html).toContain(`${payment.kip.toLocaleString("th-TH")} ກີບ`);
    expect(html).not.toContain('class="words"'); expect(JSON.stringify(model)).toBe(before);
  });
}

test("legacy receipts translate generated amount text and known weigh labels only", () => {
  const html = renderRubberBillReceiptHtml(laoBillModel, { language: "lo" });
  expect(html).toContain("ສອງໝື່ນບາດຖ້ວນ"); expect(html).not.toContain("สองหมื่นบาทถ้วน");
  expect(laoBahtText(0)).toBe("ສູນບາດຖ້ວນ");
  expect(laoBahtText(21.25)).toBe("ຊາວເອັດບາດຊາວຫ້າສະຕາງ");
  expect(laoBahtText(1000001)).toBe("ໜຶ່ງລ້ານໜຶ່ງບາດຖ້ວນ");
  expect(receiptWeighLabel("lo", "ชั่ง 12")).toBe("ຊັ່ງ 12");
  expect(receiptWeighLabel("lo", "ชั่งของร้าน กีบ")).toBe("ชั่งของร้าน กีบ");
  expect(receiptBillDate("2026-12-16", "lo")).toBe("16/12/2026");
  expect(receiptBillDate("16/12/2569", "lo")).toBe("16/12/2569"); // unknown formatted data is not guessed
});

test("Thai defaults, interbranch receipts, and the FSC HTML remain unchanged", () => {
  expect(renderRubberBillReceiptHtml(laoBillModel)).toBe(renderRubberBillReceiptHtml(laoBillModel, { language: "th" }));
  const branch = { ...laoBillModel, sourceExportNo: "DEMO-REX" };
  expect(renderRubberBillReceiptHtml(branch, { language: "lo" })).toBe(renderRubberBillReceiptHtml(branch));
  const coupon = renderFscCoupon(laoBillModel);
  expect(renderRubberBillReceiptHtml({ ...laoBillModel, productType: "cassava" }, { language: "lo", fscCouponHtml: coupon })).toContain(coupon);
  expect(renderRubberBillReceiptHtml(laoBillModel, { language: "lo", fscCouponHtml: coupon })).not.toContain(coupon);
  const p = billPayment("mixed", 20000, 4000, 600);
  expect(renderReceiptPayment(p, "expense")).toContain("จ่ายจริง");
  expect(renderReceiptPayment(p, "expense")).not.toContain("ຈ່າຍ");
  const zero = renderRubberBillReceiptHtml({ ...laoBillModel, hasZeroPrice: true }, { language: "lo", fscCouponHtml: coupon });
  expect(zero).toContain("ຫ້າມຈ່າຍ"); expect(zero).not.toContain(coupon);
});

test("queue PDF builders leave Thai screen dates, midnight rules and inputs unchanged", () => {
  const issuedAt = new Date("2026-12-16T16:30:00Z");
  const input = { queueNumber: 7, waitMinutes: 60, customerName: "วันที่ กีบ", issuedAt };
  const screen = buildWeighingAppointmentTicket(input);
  const pdf = buildWeighingAppointmentTicket({ ...input, language: "lo" });
  expect(screen.appointmentDate).toBe("17/12/2569"); expect(pdf.appointmentDate).toBe("17/12/2026");
  expect(pdf.issuedDate).toBe("16/12/2026"); expect(pdf.appointmentTime).toBe(screen.appointmentTime);
  expect(pdf.isNextDay).toBe(true); expect(pdf.customerName).toBe(input.customerName);
  expect(buildCustomWeighingQueueTicket(9999, issuedAt, "lo").issuedDate).toBe("16/12/2026");
  expect(buildCustomWeighingQueueTicket(9999, issuedAt).issuedDate).toBe("16/12/2569");
  expect(buildWeighingQueueTicket(laoQueueItem, 1, "23:45", issuedAt, "lo").printedDate).toBe("16/12/2026");
  for (const document of laoReceiptDocuments()) expect(document.html).toContain('lang="lo"');
});

test("language selection uses only the latest known revision within the owner/branch", () => {
  const values = new Map<string, string>();
  const storage = { get length() { return values.size; }, key: (i: number) => [...values.keys()][i] ?? null, getItem: (k: string) => values.get(k) ?? null };
  const { purchaseReceiptLanguage } = loadSourceModule<typeof import("../src/lib/receipt-language")>("src/lib/receipt-language.ts", {}, { localStorage: storage });
  const branch = { id: "one", kipSettings: { visible: false, rate: 600, revision: 1 } };
  expect(purchaseReceiptLanguage("owner", branch)).toBe("th");
  values.set("lanflow:kip-settings:owner:one:2", JSON.stringify({ visible: true, rate: 600, revision: 2 }));
  expect(purchaseReceiptLanguage("owner", branch)).toBe("lo");
  expect(purchaseReceiptLanguage("other", branch)).toBe("th");
  expect(purchaseReceiptLanguage("owner", { ...branch, id: "two" })).toBe("th");
  values.set("lanflow:kip-settings:owner:one:3", JSON.stringify({ visible: false, rate: 600, revision: 3 }));
  expect(purchaseReceiptLanguage("owner", branch)).toBe("th");
  values.set("lanflow:kip-settings:owner:one:99", "invalid");
  expect(purchaseReceiptLanguage("owner", { id: "one" })).toBe("th");
});

test("old cached receipt data is reused while language is selected afresh, without bypassing offline rules", () => {
  const bill = { id:"bill", syncStatus:"synced", serverBillNo:"server", localBillNo:"local", revisionNo:1 } as RubberBill;
  const snapshot = { revisionNo:1, receipt:laoBillModel };
  const before = JSON.stringify(snapshot);
  const receipt = resolveRubberBillReceiptForPrint(bill, snapshot, false);
  expect(renderRubberBillReceiptHtml(receipt, {language:"lo"})).toContain("ລູກຄ້າ");
  expect(renderRubberBillReceiptHtml(receipt, {language:"th"})).toContain("ลูกค้า:");
  expect(JSON.stringify(snapshot)).toBe(before);
  expect(() => resolveRubberBillReceiptForPrint(bill, null, false)).toThrow("สำเนา");
});
