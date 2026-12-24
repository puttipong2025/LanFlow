import { RECEIPT_BODY_MM, receiptSpacingHeight } from "@/lib/rubber-bills/receipt-spacing";
import { visibleFscNotice, parseFscPurchase, type FscPurchase } from "@/lib/rubber-bills/fsc-purchase";
import { readPurchaseProduct } from "@/lib/purchase-product";
import { thaiBahtText } from "@/lib/thai-baht-text";
import { renderReceiptPayment } from "@/lib/currency/receipt-payment";
import {
  applyRubberBillCalculation,
  multiplyMoneyFloorBaht,
} from "@/lib/rubber-bills/calculations";
import type { RubberBill } from "@/types";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { laoBahtText, receiptBillDate, receiptText, receiptWeighLabel, type ReceiptLanguage } from "@/lib/receipt-language";

export type RubberBillReceiptModel = {
  purchaseFsc?: FscPurchase;
  fscIncrease?: number;
  currencyPayment?: RubberBill["currencyPayment"];
  productType?: import("@/lib/purchase-product").PurchaseProduct;
  receiptKind: "offline" | "synced";
  referenceLabel: "เลขอ้างอิงบนเครื่อง" | "เลขบิล" | "เลขที่บิล";
  referenceNo: string;
  localReferenceNo?: string;
  billDate: string;
  customerName: string;
  approvalLabel: string;
  hasZeroPrice: boolean;
  weighItems: Array<{
    label: string;
    inWeight: number;
    outWeight: number;
    netWeight: number;
    price: number;
    lineTotal: number;
  }>;
  deductions: Array<{ label: string; amount: number }>;
  totalWeight: number;
  deductWeight: number;
  netWeight: number;
  rubberValue: number;
  averagePrice: number;
  priceAdjustmentTarget?: number;
  deductionTotal: number;
  netTotal: number;
  netTotalText: string;
  sourceExportNo?: string | null;
  receivedAt?: string | null;
  receivedAgeHours?: number | null;
  receivedAgeIsEstimated?: boolean;
};

export function formatBillTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatBangkokDateTime(date);
}

export function getDisplayBillNo(bill: RubberBill) {
  return bill.serverBillNo ?? (bill.billNumbering ? bill.billNo : bill.localBillNo) ?? bill.billNo;
}

export function getRubberBillPrintBlockReason(bill: RubberBill) {
  if (bill.billType !== "บิลเครื่องชั่งเล็ก") return "รองรับเฉพาะบิลเครื่องชั่งเล็ก";
  if (bill.recordStatus !== "active") return "พิมพ์ได้เฉพาะบิลที่ยังใช้งาน";
  if (bill.approvalPending) return "บิลนี้ยังรออนุมัติ จึงยังพิมพ์ไม่ได้";
  if (bill.syncStatus === "pending"
      && (bill.serverBillNo || bill.serverSubmissionAttempted === true)) {
    return "บิลที่ส่งถึงเซิร์ฟเวอร์แล้วกำลังรอยืนยันผล";
  }
  if (bill.syncStatus === "failed" || bill.syncStatus === "conflict") {
    return "บิลมีปัญหาการซิงก์ กรุณาแก้ไขก่อนพิมพ์";
  }
  if (bill.syncStatus !== "pending" && bill.syncStatus !== "synced") {
    return "สถานะบิลนี้ยังไม่พร้อมพิมพ์";
  }
  return null;
}

function currentRevisionApprovalLabel(
  bill: RubberBill,
  receiptKind: RubberBillReceiptModel["receiptKind"]
) {
  if (receiptKind === "offline") {
    return bill.configuredPriceSnapshot === null
      ? "ไม่ได้เปิดใช้กฎอนุมัติราคา"
      : "ผ่านการตรวจราคาบนเครื่อง — ไม่ต้องอนุมัติ";
  }
  if (
    bill.approvalState === "approved"
    && bill.approvalRevisionNo === bill.revisionNo
  ) {
    return `อนุมัติแล้ว — ${bill.approvalApprovedByName?.trim() || "ไม่ระบุ"}`;
  }
  return "ไม่ต้องอนุมัติ";
}

export function buildRubberBillReceiptModel(bill: RubberBill): RubberBillReceiptModel {
  const purchase = parseFscPurchase(bill.purchaseFsc);
  const receiptKind = bill.syncStatus === "synced" && Boolean(bill.serverBillNo)
    ? "synced"
    : "offline";
  const displayBill = receiptKind === "offline"
    ? applyRubberBillCalculation({ ...bill, weighItems: bill.weighItems ?? [] })
    : bill;
  const deductions = [
    ...(displayBill.acidItems ?? []).map((item) => ({
      label: `${item.name} ${formatReceiptNumber(item.quantity)} ${item.unit}`,
      amount: item.total ?? multiplyMoneyFloorBaht(item.quantity, item.unitPrice)
    })),
    ...(displayBill.debtItems ?? (displayBill.debtItem ? [displayBill.debtItem] : [])).map((item) => ({
      label: item.title,
      amount: item.amount
    }))
  ];

  const weighItems = (displayBill.weighItems ?? []).map((item) => ({
    label: item.label,
    inWeight: item.inWeight,
    outWeight: item.outWeight,
    netWeight: item.netWeight,
    price: item.price,
    lineTotal: item.total ?? multiplyMoneyFloorBaht(item.netWeight, item.price)
  }));

  return {
    receiptKind,
    ...(purchase ? { purchaseFsc: purchase } : {}),
    fscIncrease: purchase?.kind === "normal" && (purchase.notice.promotion?.mode ?? "calculate") === "calculate" ? Math.max(0, applyRubberBillCalculation({ ...bill, weighItems: (bill.weighItems ?? []).map(item => ({ ...item, price: Math.round((item.price + purchase.rate) * 100000) / 100000 })) }).netTotal - applyRubberBillCalculation({ ...bill, weighItems: bill.weighItems ?? [] }).netTotal) : 0,
    ...(bill.currencyPayment ? { currencyPayment: bill.currencyPayment } : {}),
    ...(bill.productType !== undefined && bill.productType !== "rubber" ? { productType: readPurchaseProduct(bill.productType) } : {}),
    localReferenceNo: receiptKind === "synced" && !bill.billNumbering ? bill.localBillNo : undefined,
    referenceLabel: bill.billNumbering ? "เลขที่บิล" : receiptKind === "synced" ? "เลขบิล" : "เลขอ้างอิงบนเครื่อง",
    referenceNo: bill.billNumbering ? getDisplayBillNo(bill) : receiptKind === "synced"
      ? bill.serverBillNo!
      : bill.localBillNo,
    billDate: bill.billDate,
    customerName: bill.customerName,
    approvalLabel: currentRevisionApprovalLabel(bill, receiptKind),
    hasZeroPrice: weighItems.some((item) => item.price === 0),
    weighItems,
    totalWeight: displayBill.weight,
    deductWeight: displayBill.deductWeight,
    netWeight: displayBill.netWeight,
    rubberValue: displayBill.rubberValue,
    averagePrice: displayBill.price,
    priceAdjustmentTarget: bill.priceAdjustmentTarget ?? 0,
    deductions,
    deductionTotal: displayBill.deductionTotal,
    netTotal: displayBill.netTotal,
    netTotalText: thaiBahtText(displayBill.netTotal),
    sourceExportNo: bill.sourceExportNo ?? null,
    receivedAt: bill.receivedAt ?? null,
    receivedAgeHours: bill.receivedAgeHours ?? null,
    receivedAgeIsEstimated: bill.receivedAgeIsEstimated === true
  };
}

export function resolveRubberBillReceiptForPrint(
  bill: RubberBill,
  snapshot: { revisionNo: number; receipt: RubberBillReceiptModel } | null,
  isOnline: boolean
) {
  if (bill.syncStatus !== "synced" || !bill.serverBillNo) {
    return buildRubberBillReceiptModel(bill);
  }
  if (snapshot?.revisionNo === bill.revisionNo) {
    if (bill.billNumbering) return { ...snapshot.receipt, referenceLabel: "เลขที่บิล" as const,
      referenceNo: getDisplayBillNo(bill), localReferenceNo: undefined };
    return snapshot.receipt.localReferenceNo === bill.localBillNo
      ? snapshot.receipt
      : { ...snapshot.receipt, localReferenceNo: bill.localBillNo };
  }
  if (!isOnline) {
    throw new Error("ไม่พบสำเนาใบพิมพ์ของบิลนี้ในเครื่อง กรุณาออนไลน์เพื่อโหลดใหม่");
  }
  return buildRubberBillReceiptModel(bill);
}

export function escapeReceiptHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatReceiptNumber(value: number) {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 }).format(value);
}

function formatReceiptWeight(value: number) {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPriceAdjustmentTarget(value: number) {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatReceiptWeighPrice(value: number) {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 5,
  }).format(value);
}

export function renderRubberBillReceiptHtml(model: RubberBillReceiptModel, options: { spacingMm?: number; fscCouponHtml?: string; language?: ReceiptLanguage } = {}) {
  const purchase = parseFscPurchase(model.purchaseFsc);
  const isRubber = !model.productType || model.productType === "rubber";
  const fsc = isRubber && purchase?.kind === "fsc";
  const advertise = isRubber && purchase?.kind === "normal" && !model.sourceExportNo && !model.hasZeroPrice;
  const promotion = purchase?.notice.promotion;
  const language = model.sourceExportNo ? "th" : options.language ?? "th";
  const t = (text: string) => receiptText(language, text);
  const productName = t(model.productType === "dried_cassava" ? "มันแห้ง" : model.productType === "cassava" ? "หัวมัน" : "ยาง");
  const h = escapeReceiptHtml;
  const n = formatReceiptNumber;
  const weight = formatReceiptWeight;
  const weighRows = model.weighItems.length === 0
    ? `<tr><td colspan="6" class="muted">${t("ไม่มีรายการชั่ง")}</td></tr>`
    : model.weighItems.map((item) => `
      <tr>
        <td>${h(receiptWeighLabel(language, item.label))}</td><td class="num">${n(item.inWeight)}</td><td class="num">${n(item.outWeight)}</td>
        <td class="num">${n(item.netWeight)}</td><td class="num"${fsc ? ' style="font-size:14px;font-weight:bold"' : ""}>${formatReceiptWeighPrice(item.price)}</td><td class="num">${n(item.lineTotal)}</td>
      </tr>`).join("");
  const deductionRows = model.deductions.length === 0
    ? ""
    : model.deductions.map((item) => `<div class="row"><span>${h(item.label)}</span><span>${n(item.amount)}</span></div>`).join("");
  const isBranchReceipt = Boolean(model.sourceExportNo);
  const title = isBranchReceipt
    ? `ใบรับ${productName}จากสาขา`
    : `${t("ใบรับซื้อ")}${productName}${fsc ? " FSC" : ""}`;
  const branchReceiptMeta = isBranchReceipt
    ? `<div class="meta"><div class="row"><span>รายการส่งออกต้นทาง</span><strong>${h(model.sourceExportNo)}</strong></div><div class="row"><span>เวลารับเข้า</span><span>${h(model.receivedAt ? formatBangkokDateTime(new Date(model.receivedAt)) : "-")}</span></div><div class="row"><span>อายุตอนรับ</span><span>${h(model.receivedAgeHours == null ? "-" : `${Math.floor(model.receivedAgeHours / 24)} วัน ${Math.round(model.receivedAgeHours % 24)} ชั่วโมง${model.receivedAgeIsEstimated ? " (ประมาณการ)" : ""}`)}</span></div></div>`
    : "";
  const priceAdjustmentRow = !isBranchReceipt && (model.priceAdjustmentTarget ?? 0) > 0
    ? `<div class="row"><span>${t("เพิ่มเงิน (เฉลี่ยเพิ่มในราคาสินค้า)")}</span><span>${formatPriceAdjustmentTarget(model.priceAdjustmentTarget ?? 0)} ${t("บาท")}</span></div>`
    : "";

  return `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><title>${h(title)} ${h(model.referenceNo)}</title>
<style>
@page { size: 78mm auto; margin: 3mm; }
* { box-sizing: border-box; } body { margin: 0; width: ${RECEIPT_BODY_MM}mm; color: #000; font: 11px/1.35 Arial, "Noto Sans Thai", sans-serif; }
h1 { margin: 0 0 4px; text-align: center; font-size: 18px; } .warning { margin: 6px 0; border: 3px double #000; padding: 6px 3px; text-align: center; font-size: 14px; font-weight: 800; }
.meta { margin: 6px 0; } .row { display: flex; justify-content: space-between; gap: 8px; } .row > * { min-width: 0; overflow-wrap: anywhere; } .row > :last-child { text-align: right; } body { font-variant-numeric: tabular-nums; }
.meta .row > :first-child { flex-shrink: 0; white-space: nowrap; }
table { width: 100%; border-collapse: collapse; margin: 6px 0; } th, td { border-bottom: 1px solid #777; padding: 2px 1px; text-align: left; } th { font-size: 9px; } .num { text-align: right; } .muted { color: #555; text-align: center; }
.totals { border-top: 1px solid #000; padding-top: 4px; }
.payable { margin-top: 7px; border: 2px solid #000; padding: 7px 4px; font-size: 18px; font-weight: 800; }
.words { margin-top: 5px; text-align: center; font-weight: 700; overflow-wrap: anywhere; } .signature { margin-top: 14px; display: flex; justify-content: space-between; gap: 12px; text-align: center; }
.stamp-space { height: ${receiptSpacingHeight(options.spacingMm)}mm; }
.thank-you { margin: 0 0 3mm; text-align: center; font-weight: 700; }
</style></head><body>
<h1>${h(title)}</h1>
${model.hasZeroPrice ? `<div class="warning">${t("ยังไม่กำหนดราคา — ห้ามจ่าย")}</div>` : ""}
<div class="meta"><div class="row"><span>${h(t(model.referenceLabel))}</span><strong>${h(model.referenceNo)}</strong></div>${model.receiptKind === "synced" && model.localReferenceNo ? `<div class="row"><span>${t("เลขอ้างอิงบนเครื่อง")}</span><strong>${h(model.localReferenceNo)}</strong></div>` : ""}<div class="row"><span>${t("วันที่")}</span><span>${h(receiptBillDate(model.billDate, language))}</span></div></div>
<div><strong>${t("ลูกค้า")}:</strong> ${h(model.customerName)}</div>
${isBranchReceipt ? `<div><strong>สถานะอนุมัติ:</strong> ${h(model.approvalLabel)}</div>` : ""}
${branchReceiptMeta}
<table><thead><tr><th>${t("รายการ")}</th><th class="num">${t("เข้า")}</th><th class="num">${t("ออก")}</th><th class="num">${t("ชั่งสุทธิ")}</th><th class="num">${fsc ? "ราคา FSC" : t("ราคา")}</th><th class="num">${t("รวม")}</th></tr></thead><tbody>${weighRows}</tbody></table>
${model.deductWeight > 0 ? `<div class="row"><span>${t("น้ำหนักรวมก่อนหัก")}</span><span>${weight(model.totalWeight)} ${t("กก.")}</span></div><div class="row"><span>${t("น้ำหนักหัก")}</span><span>${weight(model.deductWeight)} ${t("กก.")}</span></div>` : ""}
<div class="row"><strong>${t("น้ำหนักสุทธิ")}</strong><strong>${weight(model.netWeight)} ${t("กก.")}</strong></div>
${isBranchReceipt ? `<div class="row"><span>ราคาเฉลี่ย</span><span>${n(model.averagePrice)}</span></div>` : ""}
<div class="row"><span>${isBranchReceipt ? "มูลค่ารวมค่าทำงาน" : `${t("มูลค่า")}${productName}`}</span><span>${n(model.rubberValue)}</span></div>
${priceAdjustmentRow}
${model.deductions.length > 0 ? `<div class="totals"><strong>${t("รายการหักเงิน")}</strong>${deductionRows}<div class="row"><strong>${t("ยอดหักเงิน")}</strong><strong>${n(model.deductionTotal)}</strong></div></div>` : ""}
${model.currencyPayment && !isBranchReceipt ? renderReceiptPayment(model.currencyPayment, "expense", language) : `<div class="row payable"><span>${isBranchReceipt ? "ยอดที่ต้องจ่ายลูกค้า" : t("ยอดรับสุทธิ")}</span><span>${n(model.netTotal)} ${t("บาท")}</span></div><div class="words">(${h(language === "lo" ? laoBahtText(model.netTotal) : model.netTotalText)})</div>`}
${fsc && !isBranchReceipt ? '<p style="text-align:center;font-weight:bold">บิลนี้ได้ราคาพิเศษสำหรับผู้สมัครใหม่และสมาชิกเก่าเท่านั้น</p>' : ""}
${advertise && (promotion?.mode === "text" || ((promotion?.mode ?? "calculate") === "calculate" && (model.fscIncrease ?? 0) > 0)) ? `<section style="margin-top:8px;border:2px solid;padding:8px;text-align:center;white-space:pre-wrap;overflow-wrap:anywhere"><strong style="font-size:18px">${promotion?.mode === "text" ? h(promotion.text) : `สมัครสมาชิก FSC รับเงินเพิ่ม +${n(model.fscIncrease!)} บาท`}</strong></section>` : ""}
<div class="signature"><div>________________<br>${t("ผู้ขาย")}</div><div>________________<br>${t("ผู้รับซื้อ")}</div></div>
<div class="stamp-space" aria-hidden="true"></div>
<div class="thank-you">${t("ขอบคุณที่ใช้บริการค่ะ")}</div>${options.fscCouponHtml && !isRubber && !isBranchReceipt && !model.hasZeroPrice ? `\n${options.fscCouponHtml}` : ""}${advertise && visibleFscNotice(purchase!.notice).length ? `<section style="border-top:2px solid;padding-top:8px;font-size:15px;overflow-wrap:anywhere">${visibleFscNotice(purchase!.notice).map(key => `<p style="white-space:pre-wrap;${key === "headline" ? "font-weight:bold;text-align:center" : ""}">${h(purchase!.notice[key])}</p>`).join("")}</section>` : ""}
</body></html>`;
}
