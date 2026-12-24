import { formatReceiptNumber, type RubberBillReceiptModel } from "@/lib/rubber-bills/receipt-model";
export { buildRubberBillReceiptModel, formatBillTimestamp, formatReceiptNumber, getDisplayBillNo,
  getRubberBillPrintBlockReason, resolveRubberBillReceiptForPrint, type RubberBillReceiptModel } from "@/lib/rubber-bills/receipt-model";
import { RECEIPT_BODY_MM, receiptSpacingHeight } from "@/lib/rubber-bills/receipt-spacing";
import { visibleFscNotice, parseFscPurchase } from "@/lib/rubber-bills/fsc-purchase";
import { renderReceiptPayment } from "@/lib/currency/receipt-payment";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { laoBahtText, receiptBillDate, receiptText, receiptWeighLabel, type ReceiptLanguage } from "@/lib/receipt-language";

export function escapeReceiptHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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
