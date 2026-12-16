import { renderRubberBillReceiptHtml, type RubberBillReceiptModel } from "../src/components/rubber-bills/bill-display";
import { billPayment } from "../src/lib/currency/payment";
import { renderFscCoupon } from "../src/lib/rubber-bills/fsc-coupon";
import { buildWeighingQueueTicket, renderWeighingQueueTicketHtml } from "../src/lib/rubber-bills/weighing-queue";
import { buildCustomWeighingQueueTicket, renderCustomWeighingQueueTicketHtml } from "../src/lib/rubber-bills/custom-weighing-queue";
import { buildWeighingAppointmentTicket, renderWeighingAppointmentHtml } from "../src/lib/rubber-bills/weighing-appointment";

export const laoBillModel: RubberBillReceiptModel = {
  productType: "rubber", receiptKind: "synced", referenceLabel: "เลขที่บิล", referenceNo: "DEMO-LAO-001",
  billDate: "2026-12-16", customerName: "ลูกค้าตัวอย่าง <ราคา & บาท>", approvalLabel: "ไม่ต้องอนุมัติ",
  hasZeroPrice: false, weighItems: [{ label: "ชั่ง1", inWeight: 1200, outWeight: 200, netWeight: 1000, price: 20, lineTotal: 20000 }],
  deductions: [], totalWeight: 1000, deductWeight: 0, netWeight: 1000, rubberValue: 20000,
  averagePrice: 20, deductionTotal: 0, netTotal: 20000, netTotalText: "สองหมื่นบาทถ้วน",
};
export const laoQueueItem = { id: "demo-q", customerName: laoBillModel.customerName, customerId: null, printSnapshot: null, createdAt: "2026-12-16T07:00:00Z" };

export function laoReceiptDocuments() {
  const documents = ["rubber", "cassava", "dried_cassava"].map((product, i) => ({
    name: product,
    html: renderRubberBillReceiptHtml({ ...laoBillModel, productType: product as RubberBillReceiptModel["productType"],
      currencyPayment: billPayment((["kip", "baht", "mixed"] as const)[i], 20000, 4000, 600) }, { language: "lo" }),
  }));
  const now = new Date("2026-12-16T16:30:00Z");
  documents.push(
    { name: "queue", html: renderWeighingQueueTicketHtml(buildWeighingQueueTicket(laoQueueItem, 1, "23:45", now, "lo"), "lo") },
    { name: "custom-queue", html: renderCustomWeighingQueueTicketHtml(buildCustomWeighingQueueTicket(9999, now, "lo"), "lo") },
    { name: "appointment", html: renderWeighingAppointmentHtml(buildWeighingAppointmentTicket({ queueNumber: 7, waitMinutes: 60, customerName: laoBillModel.customerName, issuedAt: now, language: "lo" }), "lo") },
    { name: "rubber-coupon", html: renderRubberBillReceiptHtml({ ...laoBillModel, currencyPayment: billPayment("kip", 20000, 0, 600) }, { language: "lo", fscCouponHtml: renderFscCoupon(laoBillModel) }) },
  );
  return documents;
}
