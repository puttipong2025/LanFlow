import { purchaseProductLabel } from "@/lib/purchase-product";
import type { ReportDetails } from "@/types/reports";
import {
  buildReportPresentation,
  formatMoney,
  formatQuantity,
  formatReportDateRange,
  formatReportItemCount,
  formatThaiDate,
  formatThaiDateTime,
  REPORT_OPENING_BALANCE_COUNT_NOTE,
  REPORT_STATUS_LABEL,
  formatWholeMoney,
  reportPdfFilename,
  rubberBillTotals,
  type RubberBillRow,
} from "@/lib/reports/report-presentation";
import {
  A4_LANDSCAPE,
  PDF_PALETTE,
  applyTextStyle,
  createSearchableA4PdfFile,
  drawActualText,
  drawPageFooters,
  drawRow,
  drawTable,
  ensureSpace,
  rowHeight,
  type PdfAlignment as Alignment,
  type PdfCell,
  type PdfDocument,
  type PdfState,
} from "@/lib/pdf/searchable-a4";

const PAGE_WIDTH = A4_LANDSCAPE.width;
const PAGE_LEFT = A4_LANDSCAPE.left;
const PAGE_TOP = A4_LANDSCAPE.top;
const TABLE_WIDTH = A4_LANDSCAPE.tableWidth;

const {
  darkGreen: DARK_GREEN,
  mint: MINT,
  paleGreen: PALE_GREEN,
  muted: MUTED,
} = PDF_PALETTE;

function drawSectionTitle(state: PdfState, text: string) {
  ensureSpace(state, 54);
  const cell: PdfCell = { text, bold: true, fontSize: 13 };
  applyTextStyle(state.doc, cell);
  drawActualText(state.doc, text, PAGE_LEFT, state.y, {
    width: TABLE_WIDTH,
    height: 20,
  });
  state.y += 23;
}

function drawGroupTitle(state: PdfState, text: string) {
  ensureSpace(state, 48);
  const cell: PdfCell = { text, bold: true, fontSize: 13 };
  applyTextStyle(state.doc, cell);
  drawActualText(state.doc, text, PAGE_LEFT, state.y, {
    width: TABLE_WIDTH,
    height: 20,
  });
  state.y += 22;
}

function header(text: string, align: Alignment = "left"): PdfCell {
  return { text, align, bold: true, fontSize: 10, fill: MINT };
}

function data(text: string, align: Alignment = "left"): PdfCell {
  return { text, align, fontSize: 10 };
}

function total(
  text: string,
  align: Alignment = "left",
  colSpan = 1,
): PdfCell {
  return {
    text,
    align,
    colSpan,
    bold: true,
    fontSize: 13,
    fill: PALE_GREEN,
  };
}

function emptyRow(columns: number): PdfCell[] {
  return [{
    text: "ไม่มีรายการ",
    align: "center",
    color: MUTED,
    colSpan: columns,
  }];
}

function rubberRows(rows: RubberBillRow[]): PdfCell[][] {
  const result: PdfCell[][] = rows.length === 0
    ? [emptyRow(9)]
    : rows.map((row) => [
      data(formatThaiDate(row.date)),
      data(row.number),
      data(row.customer),
      data(purchaseProductLabel(row.productType)),
      data(formatQuantity(row.netWeight), "right"),
      data(formatMoney(row.averagePrice), "right"),
      data(formatMoney(row.rubberValue), "right"),
      data(formatMoney(row.deduction), "right"),
      data(formatWholeMoney(row.net), "right"),
    ]);
  const sums = rubberBillTotals(rows);
  result.push([
    total(formatReportItemCount(rows.length), "left", 4),
    total(formatQuantity(sums.weight), "right"),
    total(formatMoney(sums.weight > 0 ? sums.value / sums.weight : 0), "right"),
    total(formatMoney(sums.value), "right"),
    total(formatMoney(sums.deduction), "right"),
    total(formatWholeMoney(sums.net), "right"),
  ]);
  return result;
}

function drawReportHeader(state: PdfState, details: ReportDetails, dataDateRange: string) {
  const { doc } = state;
  applyTextStyle(doc, { text: "", bold: true, fontSize: 18 });
  drawActualText(doc, "ชุดรายงาน LanFlow", PAGE_LEFT, state.y, {
    width: TABLE_WIDTH,
    height: 26,
  });
  state.y += 30;

  const metadata = [
    `เลขรายงาน: ${details.report.reportNo}`,
    `สาขา: ${details.report.locationName}`,
    `Cutoff: ${formatThaiDateTime(details.report.cutoffAt)}`,
    `ผู้สร้าง: ${details.report.createdByName}`,
    `สร้างเมื่อ: ${formatThaiDateTime(details.report.createdAt)}`,
    `รวมรายการ (${REPORT_OPENING_BALANCE_COUNT_NOTE}): ${details.report.itemCount.toLocaleString("th-TH")}`,
    `ช่วงวันที่ข้อมูล: ${dataDateRange}`,
    `สถานะ: ${REPORT_STATUS_LABEL}`,

  ];
  const width = TABLE_WIDTH / 4;
  metadata.forEach((text, index) => {
    const row = Math.floor(index / 4);
    const column = index % 4;
    applyTextStyle(doc, {
      text,
      bold: false,
      fontSize: 11,
      color: DARK_GREEN,
    });
    drawActualText(doc, text, PAGE_LEFT + (column * width), state.y + (row * 20), {
      width,
      height: 19,
    });
  });
  state.y += Math.ceil(metadata.length / 4) * 20 + 4;
  doc
    .save()
    .moveTo(PAGE_LEFT, state.y)
    .lineTo(PAGE_WIDTH - PAGE_LEFT, state.y)
    .lineWidth(1.5)
    .strokeColor(DARK_GREEN)
    .stroke()
    .restore();
  state.y += 3;
}

function drawReportContent(doc: PdfDocument, details: ReportDetails) {
  const state: PdfState = { doc, y: PAGE_TOP };
  const presentation = buildReportPresentation(details);
  const {
    purchaseProducts,
    bankTransfers,
    counts,
    dateRange,
    incomeExpense,
    stock,
    timePayroll,
    totals,
  } = presentation;
  drawReportHeader(state, details, formatReportDateRange(dateRange));

  drawSectionTitle(state, "1. บิลรับซื้อยางพารา / หัวมัน / มันแห้ง");
  const rubberHeader = [
    header("วันที่"),
    header("เลขที่"),
    header("ลูกค้า"),
    header("สินค้า"),
    header("น้ำหนักสุทธิ", "right"),
    header("ราคาเฉลี่ย", "right"),
    header("มูลค่าสินค้า", "right"),
    header("ยอดหักเงิน", "right"),
    header("ยอดที่ต้องจ่าย", "right"),
  ];
  const rubberWidths = [55, 80, 180, 60, 85, 80, 90, 75, 88];
  for (const product of purchaseProducts) {
    // Keep the product and first subgroup titles with the first table row.
    ensureSpace(state, 44 + rowHeight(state.doc, rubberHeader, rubberWidths)
      + rowHeight(state.doc, rubberRows(product.groups[0].rows)[0], rubberWidths));
    drawGroupTitle(state, `${product.number} ${product.label}`);
    for (const group of product.groups) {
      const rows = rubberRows(group.rows);
      ensureSpace(state, 22 + rowHeight(state.doc, rubberHeader, rubberWidths) + rowHeight(state.doc, rows[0], rubberWidths));
      drawGroupTitle(state, `${group.number} ${group.label}`);
      drawTable(state, rubberWidths, rubberHeader, rows);
    }
    drawGroupTitle(state, `รวม${product.label} ${product.count} รายการ · ${formatQuantity(product.totals.weight)} กก. · ยอดที่ต้องจ่าย ${formatWholeMoney(product.totals.net)}`);
  }

  drawSectionTitle(state, "2. รับ-จ่ายรวม");
  const ledgerRows: PdfCell[][] = incomeExpense.length === 0
    ? [emptyRow(7)]
    : incomeExpense.map((row) => [
      data(formatThaiDate(row.date)),
      data(row.number),
      data(row.title),
      data(row.income === null ? "" : formatMoney(row.income), "right"),
      data(row.expense === null ? "" : formatMoney(row.expense), "right"),
      data(row.incomeKip ? formatWholeMoney(row.incomeKip) : "", "right"),
      data(row.expenseKip ? formatWholeMoney(row.expenseKip) : "", "right"),
    ]);
  ledgerRows.push(
    [
      total(`${formatReportItemCount(counts.incomeExpense)} (${REPORT_OPENING_BALANCE_COUNT_NOTE})`, "left", 3),
      { ...total(formatMoney(totals.income), "right"), fontSize: 10 },
      { ...total(formatMoney(totals.expense), "right"), fontSize: 10 },
      { ...total(formatWholeMoney(totals.incomeKip), "right"), fontSize: 10 },
      { ...total(formatWholeMoney(totals.expenseKip), "right"), fontSize: 10 },
    ],
    [{
      text: `ยอดคงเหลือสุทธิ ${formatMoney(totals.balance)} บาท · ${formatWholeMoney(totals.balanceKip)} กีบ`,
      align: "right",
      bold: true,
      fontSize: 15,
      fill: MINT,
      colSpan: 7,
    }],
  );
  drawTable(state, [65, 95, 203, 105, 105, 110, 110], [
    header("วันที่"),
    header("เลขที่"),
    header("รายการ"),
    header("รับ (บาท)", "right"),
    header("จ่าย (บาท)", "right"),
    header("รับ (กีบ)", "right"),
    header("จ่าย (กีบ)", "right"),
  ], ledgerRows);

  drawSectionTitle(state, "3. สต็อกสินค้า");
  const stockRows: PdfCell[][] = stock.length === 0
    ? [emptyRow(6)]
    : stock.map((row) => [
      data(formatThaiDate(row.date)),
      data(row.number),
      data(row.product),
      data(row.type),
      data(formatQuantity(row.quantity), "right"),
      data(formatMoney(row.amount), "right"),
    ]);
  stockRows.push([
    total(formatReportItemCount(counts.stock), "left", 4),
    total(formatQuantity(totals.stockQuantity), "right"),
    total(formatMoney(totals.stockAmount), "right"),
  ]);
  drawTable(state, [70, 100, 220, 100, 140, 163], [
    header("วันที่"),
    header("เลขที่"),
    header("สินค้า"),
    header("สินค้า"),
    header("จำนวนเคลื่อนไหว", "right"),
    header("ยอดเงินประกอบ", "right"),
  ], stockRows);
  const stockBalance = details.stockBalances.length === 0
    ? "ไม่มีรายการ"
    : details.stockBalances
      .map((row) => `${row.product} ${formatQuantity(row.quantity)}`)
      .join("   ·   ");
  const balanceCell: PdfCell = {
    text: `ยอดคงเหลือ ณ cutoff: ${stockBalance}`,
    align: "right",
    bold: true,
    fontSize: 13,
    fill: MINT,
  };
  const balanceHeight = rowHeight(doc, [balanceCell], [TABLE_WIDTH]);
  ensureSpace(state, balanceHeight);
  drawRow(doc, [balanceCell], [TABLE_WIDTH], state.y, balanceHeight);
  state.y += balanceHeight + 8;

  drawSectionTitle(state, "4. เวลาและเงินเดือน");
  const payrollRows: PdfCell[][] = timePayroll.length === 0
    ? [emptyRow(7)]
    : timePayroll.map((row) => [
      data(formatThaiDate(row.date)),
      data(row.number),
      data(row.category),
      data(row.employee),
      data(row.detail),
      data(row.quantity === null ? "-" : formatQuantity(row.quantity), "right"),
      data(row.amount === null ? "-" : formatMoney(row.amount), "right"),
    ]);
  payrollRows.push([total(
    `${formatReportItemCount(counts.timePayroll)}   เวลาทำงาน ${formatQuantity(totals.workHours)} ชม.   ธุรกรรม/เงินเดือน ${formatMoney(totals.payrollAmount)}`,
    "right",
    7,
  )]);
  drawTable(state, [65, 85, 90, 100, 220, 100, 133], [
    header("วันที่"),
    header("เลขที่"),
    header("สินค้า"),
    header("พนักงาน"),
    header("รายละเอียด"),
    header("ชั่วโมง/วัน", "right"),
    header("จำนวนเงิน", "right"),
  ], payrollRows);

  drawSectionTitle(state, "5. โอนเงิน (ธนาคารเท่านั้น)");
  const transferRows: PdfCell[][] = bankTransfers.length === 0
    ? [emptyRow(9)]
    : bankTransfers.map((row) => [
      data(formatThaiDate(row.date)),
      data(row.number),
      data(row.direction === "out" ? "ออก" : "เข้า"),
      data(row.party),
      data(row.status),
      data(formatMoney(row.amount), "right"),
      data(formatMoney(row.slipAmount), "right"),
      data(formatMoney(row.fee), "right"),
      data(formatMoney(row.branchPaid), "right"),
    ]);
  transferRows.push([
    total(formatReportItemCount(counts.bankTransfers), "left", 5),
    total(formatMoney(totals.transferAmount), "right"),
    total(formatMoney(totals.slipAmount), "right"),
    total(formatMoney(totals.fee), "right"),
    total(formatMoney(totals.branchPaid), "right"),
  ]);
  drawTable(state, [60, 75, 55, 150, 80, 100, 95, 78, 100], [
    header("วันที่"),
    header("เลขที่"),
    header("ทิศทาง"),
    header("คู่รายการ"),
    header("สถานะ"),
    header("ยอดที่ต้องจ่าย", "right"),
    header("ยอดสลิป", "right"),
    header("ค่าธรรมเนียม", "right"),
    header("สาขาจ่าย", "right"),
  ], transferRows);
}

export async function createReportPdfFile(details: ReportDetails, signal: AbortSignal) {
  return createSearchableA4PdfFile({
    filename: reportPdfFilename(details.report),
    title: `รายงาน LanFlow ${details.report.reportNo}`,
    subject: `ชุดรายงาน ${details.report.locationName}`,
    signal,
    render(doc) {
      drawReportContent(doc, details);
      drawPageFooters(doc, details.report.reportNo);
    },
  });
}
