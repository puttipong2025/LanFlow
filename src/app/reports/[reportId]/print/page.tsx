"use client";
import { formatWholeMoney } from "@/lib/reports/report-presentation";
import { purchaseProductLabel } from "@/lib/purchase-product";


import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import type { ReportDetails } from "@/types/reports";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import {
  buildReportPresentation,
  formatMoney as money,
  formatQuantity as quantity,
  formatReportDateRange,
  formatReportItemCount,
  formatThaiDate as thaiDate,
  formatThaiDateTime as thaiDateTime,
  REPORT_OPENING_BALANCE_COUNT_NOTE,
  REPORT_STATUS_LABEL,
  formatWholeMoney as wholeMoney,
  rubberBillTotals,
  type RubberBillRow,
} from "@/lib/reports/report-presentation";

function EmptyRow({ columns }: { columns: number }) {
  return <tr><td colSpan={columns} className="empty">ไม่มีรายการ</td></tr>;
}

function RubberBillTable({ rows }: { rows: RubberBillRow[] }) {
  const totals = rubberBillTotals(rows);

  return (
    <table className="report-table">
      <thead><tr><th>วันที่</th><th>เลขที่</th><th>ลูกค้า</th><th>สินค้า</th><th className="num">น้ำหนักสุทธิ</th><th className="num">ราคาเฉลี่ย</th><th className="num">มูลค่าสินค้า</th><th className="num">ยอดหักเงิน</th><th className="num">ยอดที่ต้องจ่าย</th></tr></thead>
      <tbody>
        {rows.length === 0 && <EmptyRow columns={9} />}
        {rows.map((row, index) => <tr key={`${row.number}-${index}`}><td>{thaiDate(row.date)}</td><td>{row.number}</td><td>{row.customer}</td><td>{purchaseProductLabel(row.productType)}</td><td className="num">{quantity(row.netWeight)}</td><td className="num">{money(row.averagePrice)}</td><td className="num">{money(row.rubberValue)}</td><td className="num">{money(row.deduction)}</td><td className="num">{wholeMoney(row.net)}</td></tr>)}
      </tbody>
      <tfoot><tr><td colSpan={4}>{formatReportItemCount(rows.length)}</td><td className="num">{quantity(totals.weight)}</td><td className="num">{money(totals.weight > 0 ? totals.value / totals.weight : 0)}</td><td className="num">{money(totals.value)}</td><td className="num">{money(totals.deduction)}</td><td className="num">{wholeMoney(totals.net)}</td></tr></tfoot>
    </table>
  );
}

export default function ReportPrintPage() {
  const params = useParams<{ reportId: string }>();
  const [details, setDetails] = useState<ReportDetails | null>(null);
  const [error, setError] = useState("");
  const printed = useRef(false);

  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const response = await authFetch(`/api/lanflow/reports/${params.reportId}`, {
          cache: "no-store",
        });
        await assertApiResponse(response);
        const body = await response.json() as ReportDetails;
        if (!ignore) setDetails(body);
      } catch (caught) {
        if (!ignore) setError(caught instanceof Error ? caught.message : "โหลดรายงานไม่สำเร็จ");
      }
    }
    void load();
    return () => { ignore = true; };
  }, [params.reportId]);

  useEffect(() => {
    if (!details || printed.current) return;
    printed.current = true;
    const timer = window.setTimeout(() => window.print(), 350);
    return () => window.clearTimeout(timer);
  }, [details]);

  const presentation = useMemo(
    () => details ? buildReportPresentation(details) : null,
    [details]
  );

  if (error) return <main className="p-8 text-center text-pretty text-red-700">{error}</main>;
  if (!details || !presentation) return <main className="p-8 text-center text-pretty">กำลังโหลดรายงาน...</main>;
  const {
    bankTransfers,
    purchaseProducts,
    counts,
    dateRange,
    incomeExpense,
    stock,
    timePayroll,
    totals,
  } = presentation;

  return (
    <main className="report-page">
      <style jsx global>{`
        @page { size: A4 landscape; margin: 8mm; }
        @media print {
          body { background: white !important; }
          .no-print { display: none !important; }
          .report-page { padding: 0 !important; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; page-break-inside: avoid; }
          h2 { break-after: avoid; page-break-after: avoid; }
        }
        .report-page { margin: 0 auto; max-width: 1500px; padding: 20px; color: #14251c; font-family: Arial, "Noto Sans Thai", sans-serif; }
        .report-header { border-bottom: 2px solid #14251c; padding-bottom: 10px; }
        .report-header h1 { margin: 0; font-size: 18pt; text-wrap: balance; }
        .report-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 16px; margin-top: 8px; font-size: 11pt; }
        .report-section { margin-top: 16px; }
        .report-section h2 { margin: 0 0 6px; font-size: 13pt; text-wrap: balance; }
        .rubber-group + .rubber-group { margin-top: 10px; }
        .rubber-group h3 { margin: 0 0 5px; font-size: 13pt; text-wrap: balance; }
        .report-table { width: 100%; border-collapse: collapse; font-size: 10pt; font-variant-numeric: tabular-nums; }
        .report-table th, .report-table td { border: 1px solid #6c786f; padding: 4px 5px; vertical-align: top; }
        .report-table th { background: #dcebdd; text-align: left; }
        .report-table .num { text-align: right; white-space: nowrap; }
        .report-table tfoot td { background: #f1f5f2; font-size: 13pt; font-weight: 700; }
        .report-table tfoot .net-balance { background: #dcebdd; font-size: 15pt; text-align: right; }
        .empty { padding: 12px !important; text-align: center; color: #647067; }
        .summary-grid { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 12px; }
        .stock-balance { margin-top: 8px; font-size: 13pt; font-weight: 700; text-align: right; }
      `}</style>

      <button
        type="button"
        onClick={() => window.print()}
        className="no-print fixed right-5 top-5 inline-flex items-center gap-2 rounded-md bg-emerald-700 px-4 py-2 font-semibold text-white shadow"
      >
        <Printer size={18} />
        พิมพ์อีกครั้ง
      </button>

      <header className="report-header">
        <h1>ชุดรายงาน LanFlow</h1>
        <div className="report-meta">
          <div><strong>เลขรายงาน:</strong> {details.report.reportNo}</div>
          <div><strong>สาขา:</strong> {details.report.locationName}</div>
          <div><strong>Cutoff:</strong> {thaiDateTime(details.report.cutoffAt)}</div>
          <div><strong>ผู้สร้าง:</strong> {details.report.createdByName}</div>
          <div><strong>สร้างเมื่อ:</strong> {thaiDateTime(details.report.createdAt)}</div>
          <div><strong>รวมรายการ ({REPORT_OPENING_BALANCE_COUNT_NOTE}):</strong> {details.report.itemCount.toLocaleString("th-TH")}</div>
          <div><strong>ช่วงวันที่ข้อมูล:</strong> {formatReportDateRange(dateRange)}</div>
          <div><strong>สถานะ:</strong> <span>{REPORT_STATUS_LABEL}</span></div>
        </div>
      </header>

      <section className="report-section">
        <h2>1. บิลรับซื้อยางพารา / หัวมัน / มันแห้ง</h2>
        {purchaseProducts.map(product => <div key={product.productType} className="rubber-group">
          <h3>{product.number} {product.label}</h3>
          {product.groups.map(group => <div key={group.key} className="rubber-group">
            <h4>{group.number} {group.label}</h4>
            <RubberBillTable rows={group.rows} />
          </div>)}
          <p className="stock-balance">รวม{product.label} {product.count} รายการ · {quantity(product.totals.weight)} กก. · ยอดที่ต้องจ่าย {wholeMoney(product.totals.net)}</p>
        </div>)}
      </section>

      <section className="report-section">
        <h2>2. รับ–จ่ายรวม</h2>
        <table className="report-table">
          <thead><tr><th>วันที่</th><th>เลขที่</th><th>รายการ</th><th className="num">รับ (บาท)</th><th className="num">จ่าย (บาท)</th><th className="num">รับ (กีบ)</th><th className="num">จ่าย (กีบ)</th></tr></thead>
          <tbody>
            {incomeExpense.length === 0 && <EmptyRow columns={7} />}
            {incomeExpense.map((row, index) => <tr key={`${row.number}-${index}`}><td>{thaiDate(row.date)}</td><td>{row.number}</td><td>{row.title}</td><td className="num">{row.income === null ? "" : money(row.income)}</td><td className="num">{row.expense === null ? "" : money(row.expense)}</td><td className="num">{row.incomeKip ? formatWholeMoney(row.incomeKip) : ""}</td><td className="num">{row.expenseKip ? formatWholeMoney(row.expenseKip) : ""}</td></tr>)}
          </tbody>
          <tfoot>
            <tr><td colSpan={3}>{formatReportItemCount(counts.incomeExpense)} ({REPORT_OPENING_BALANCE_COUNT_NOTE})</td><td className="num">{money(totals.income)}</td><td className="num">{money(totals.expense)}</td><td className="num">{formatWholeMoney(totals.incomeKip)}</td><td className="num">{formatWholeMoney(totals.expenseKip)}</td></tr>
            <tr><td colSpan={7} className="net-balance">ยอดคงเหลือสุทธิ {money(totals.balance)} บาท · {formatWholeMoney(totals.balanceKip)} กีบ</td></tr>
          </tfoot>
        </table>
      </section>

      <section className="report-section">
        <h2>3. สต็อกสินค้า</h2>
        <table className="report-table">
          <thead><tr><th>วันที่</th><th>เลขที่</th><th>สินค้า</th><th>ประเภท</th><th className="num">จำนวนเคลื่อนไหว</th><th className="num">ยอดเงินประกอบ</th></tr></thead>
          <tbody>
            {stock.length === 0 && <EmptyRow columns={6} />}
            {stock.map((row, index) => <tr key={`${row.number}-${index}`}><td>{thaiDate(row.date)}</td><td>{row.number}</td><td>{row.product}</td><td>{row.type}</td><td className="num">{quantity(row.quantity)}</td><td className="num">{money(row.amount)}</td></tr>)}
          </tbody>
          <tfoot><tr><td colSpan={4}>{formatReportItemCount(counts.stock)}</td><td className="num">{quantity(totals.stockQuantity)}</td><td className="num">{money(totals.stockAmount)}</td></tr></tfoot>
        </table>
        <div className="stock-balance">
          ยอดคงเหลือ ณ cutoff: {details.stockBalances.length === 0
            ? "ไม่มีรายการ"
            : details.stockBalances.map((row) => `${row.product} ${quantity(row.quantity)}`).join(" · ")}
        </div>
      </section>

      <section className="report-section">
        <h2>4. เวลาและเงินเดือน</h2>
        <table className="report-table">
          <thead><tr><th>วันที่</th><th>เลขที่</th><th>ประเภท</th><th>พนักงาน</th><th>รายละเอียด</th><th className="num">ชั่วโมง/วัน</th><th className="num">จำนวนเงิน</th></tr></thead>
          <tbody>
            {timePayroll.length === 0 && <EmptyRow columns={7} />}
            {timePayroll.map((row, index) => <tr key={`${row.number}-${index}`}><td>{thaiDate(row.date)}</td><td>{row.number}</td><td>{row.category}</td><td>{row.employee}</td><td>{row.detail}</td><td className="num">{row.quantity === null ? "-" : quantity(row.quantity)}</td><td className="num">{row.amount === null ? "-" : money(row.amount)}</td></tr>)}
          </tbody>
          <tfoot><tr><td colSpan={7}><div className="summary-grid"><span>{formatReportItemCount(counts.timePayroll)}</span><span>เวลาทำงาน {quantity(totals.workHours)} ชม.</span><span>ธุรกรรม/เงินเดือน {money(totals.payrollAmount)}</span></div></td></tr></tfoot>
        </table>
      </section>

      <section className="report-section">
        <h2>5. โอนเงิน (ธนาคารเท่านั้น)</h2>
        <table className="report-table">
          <thead><tr><th>วันที่</th><th>เลขที่</th><th>ทิศทาง</th><th>คู่รายการ</th><th>สถานะ</th><th className="num">ยอดที่ต้องจ่าย</th><th className="num">ยอดสลิป</th><th className="num">ค่าธรรมเนียม</th><th className="num">สาขาจ่าย</th></tr></thead>
          <tbody>
            {bankTransfers.length === 0 && <EmptyRow columns={9} />}
            {bankTransfers.map((row, index) => <tr key={`${row.number}-${index}`}><td>{thaiDate(row.date)}</td><td>{row.number}</td><td>{row.direction === "out" ? "ออก" : "เข้า"}</td><td>{row.party}</td><td>{row.status}</td><td className="num">{money(row.amount)}</td><td className="num">{money(row.slipAmount)}</td><td className="num">{money(row.fee)}</td><td className="num">{money(row.branchPaid)}</td></tr>)}
          </tbody>
          <tfoot><tr><td colSpan={5}>{formatReportItemCount(counts.bankTransfers)}</td><td className="num">{money(totals.transferAmount)}</td><td className="num">{money(totals.slipAmount)}</td><td className="num">{money(totals.fee)}</td><td className="num">{money(totals.branchPaid)}</td></tr></tfoot>
        </table>
      </section>
    </main>
  );
}
