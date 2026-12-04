import type { IncomeExpense, Location } from "@/types";
import { directPayment, isCurrencyPayment } from "@/lib/currency/payment";
import { escapeReceiptValue as h, renderReceiptPayment } from "@/lib/currency/receipt-payment";

export function generalReceiptBlockReason(transaction: IncomeExpense) {
  if (transaction.billOption === "บิลขาย" || transaction.relationSourceType) return "กรุณาเปิดเอกสารที่รายการต้นทาง";
  if (transaction.recordStatus !== "active" || transaction.approvalPending) return "รายการนี้ยังไม่พร้อมออกเอกสาร";
  if (transaction.syncStatus !== "synced" || !transaction.serverBillNo) return "รอให้รายการซิงก์สำเร็จก่อนออกเอกสาร";
  if (transaction.currencyPayment?.kind === "exchange") return "รายการแลกเงินยังไม่มีใบรับ–จ่ายทั่วไป";
  if (transaction.currencyPayment && !isCurrencyPayment(transaction.currencyPayment)) return "ข้อมูลผลรับ–จ่ายไม่ถูกต้อง";
  return null;
}
export function renderGeneralReceiptHtml(transaction: IncomeExpense, location: Pick<Location, "name">) {
  const reason = generalReceiptBlockReason(transaction);
  if (reason) throw new Error(reason);
  const income = transaction.type === "income";
  const title = income ? "ใบรับเงิน" : "ใบจ่ายเงิน";
  const payment = transaction.currencyPayment ?? directPayment("baht", transaction.cost, 0, 1);
  const date = new Intl.DateTimeFormat("th-TH", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Bangkok" })
    .format(new Date(`${transaction.txDate}T00:00:00+07:00`));
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${title} ${h(transaction.serverBillNo)}</title>
<style>@page{size:80mm auto;margin:0}*{box-sizing:border-box}body{margin:0;width:80mm;padding:3mm;color:#000;font:11px/1.4 Arial,"Noto Sans Thai",sans-serif;overflow-wrap:anywhere}h1{margin:0;text-align:center;font-size:20px}.center{text-align:center}.section{margin-top:8px;border-top:1px dashed #000;padding-top:6px}.row{display:flex;justify-content:space-between;gap:8px}.row>:last-child{text-align:right}.detail{padding:9px 0;font-size:13px}.sign{display:flex;justify-content:space-around;gap:12px;text-align:center;margin-top:21px}.footer{margin-top:14px;border-top:1px dashed #000;padding-top:5px;text-align:center;font-size:9px}</style></head><body>
<h1>${title}</h1><div class="center">${h(location.name)}</div>
<div class="section"><div class="row"><span>เลขที่รายการ</span><strong>${h(transaction.serverBillNo)}</strong></div><div class="row"><span>วันที่</span><span>${h(date)}</span></div></div>
<div class="section"><strong>รายละเอียด</strong><div class="detail">${h(transaction.title)}</div></div>
${renderReceiptPayment(payment, transaction.type)}
<div class="section"><div class="row"><span>ผู้บันทึก</span><strong>${h(transaction.createdByName)}</strong></div></div>
<div class="sign"><div>________________<br>ผู้รับเงิน</div><div>________________<br>ผู้จ่ายเงิน</div></div>
<div class="footer">เอกสารภายในจากระบบ LanFlow - ไม่ใช่ใบกำกับภาษี</div></body></html>`;
}
