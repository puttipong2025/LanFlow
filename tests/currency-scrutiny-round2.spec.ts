import { expect, test } from "@playwright/test";
import { parseSaleDetail } from "@/lib/income-expense/contracts";
import { billPayment, directPayment, exchangePayment } from "@/lib/currency/payment";
import { buildReportPresentation, formatMoney } from "@/lib/reports/report-presentation";
import type { ReportDetails, ReportLedgerRow } from "@/types/reports";
import { loadSourceModule } from "./helpers/load-source-module";

const branch = "fb120000-0000-4000-8000-000000000001";
const id = "fb120000-0000-4000-8000-000000000002";
const sale = { id, location_id: branch, bill_option: "บิลขาย", title: "ขายสินค้า", cost: 10000,
  server_bill_no: "SALE-ROUND2", tx_date: "2026-12-04", created_by_name: "fixture", revision_no: 2, report_lock_no: null };
const lines = [{ id: "fb120000-0000-4000-8000-000000000003", income_sale_item_id: "fb120000-0000-4000-8000-000000000004",
  stock_product_id: "fb120000-0000-4000-8000-000000000005", title: "สินค้า", quantity: 10, unit_price: 1000, line_total: 10000, sequence_no: 1 }];

for (const [name, payment] of [["missing", undefined], ["null legacy", null], ["baht", billPayment("baht", 10000, 0, 600)],
  ["mixed", billPayment("mixed", 10000, 4000, 600)], ["kip", billPayment("kip", 10000, 0, 600)]] as const) {
  test(`sale detail retains valid ${name} currency data`, () => {
    const detail = parseSaleDetail({ ...sale, currency_payment: payment }, lines);
    expect(detail).not.toBeNull();
    expect(detail?.currencyPayment).toEqual(payment ?? undefined);
    expect(detail?.cost).toBe(10000);
  });
}

for (const [name, payment] of [["empty", {}], ["false", false], ["zero", 0], ["text", "corrupt"],
  ["direct kind", directPayment("baht", 10000, 0, 600)], ["exchange kind", exchangePayment("to_kip", 10000, 600)]] as const) {
  test(`sale detail rejects ${name} payment instead of reverting the receipt to full THB`, async () => {
    const row = { ...sale, currency_payment: payment };
    expect.soft(parseSaleDetail(row, lines)).toBeNull();
    const billQuery = { select: () => billQuery, eq: () => billQuery, maybeSingle: async () => ({ data: row, error: null }) };
    const lineQuery = { select: () => lineQuery, eq: () => lineQuery, order: async () => ({ data: lines, error: null }) };
    const api = loadSourceModule<typeof import("../src/app/api/lanflow/income-expense/[id]/route")>(
      "src/app/api/lanflow/income-expense/[id]/route.ts", {
        "@/lib/server/auth": { hasSystemManagerAccess: () => false, requireAuth: async () => ({ ok: true,
          auth: { locationIds: [branch] }, supabase: { from: (table: string) => table === "income_expense" ? billQuery : lineQuery } }) },
      });
    const response = await api.GET(new Request(`http://localhost/sales/${id}`), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty("cost");
  });
}

function report(rows: ReportLedgerRow[]): ReportDetails {
  return { report: { id: "fixture", reportNo: "RPT-ROUND2", locationId: branch, locationName: "fixture",
    cutoffAt: "2026-12-04T00:00:00Z", createdAt: "2026-12-04T00:00:00Z", createdByName: "fixture", itemCount: rows.length },
    incomeExpense: rows, rubberBills: [], stock: [], stockBalances: [], timePayroll: [], bankTransfers: [] };
}

test("report control preserves native columns, small cents, negative opening and item count", () => {
  const totals = buildReportPresentation(report([
    { date: "2026-12-03", number: "OPEN", type: "expense", title: "ยกมา", amount: .29, expenseBaht: .29, isOpeningBalance: true },
    { date: "2026-12-04", number: "IN", type: "income", title: "รับ", amount: 10000, incomeBaht: .3, expenseBaht: 0, incomeKip: 1, expenseKip: 0 },
  ]));
  expect(formatMoney(totals.totals.balance)).toBe("0.01");
  expect(totals.totals.balanceKip).toBe(1);
  expect(totals.counts.incomeExpense).toBe(1);
});

for (const type of ["income", "expense"] as const) for (const native of [false, true]) {
  test(`report totals retain every satang for 1000 valid ${type} rows, native=${native}`, () => {
    const source = report(Array.from({ length: 1000 }, (_, index) => ({ date: "2026-12-04", number: String(index),
      title: "valid high-value row", type, amount: native ? 0 : 999999999.99,
      ...(native ? { incomeBaht: type === "income" ? 999999999.99 : 0, expenseBaht: type === "expense" ? 999999999.99 : 0,
        incomeKip: type === "income" ? 1 : 0, expenseKip: type === "expense" ? 1 : 0 } : {}) })));
    const original = structuredClone(source);
    const result = buildReportPresentation(source);
    expect(formatMoney(type === "income" ? result.totals.income : result.totals.expense)).toBe("999,999,999,990.00");
    expect(formatMoney(result.totals.balance)).toBe(type === "income" ? "999,999,999,990.00" : "-999,999,999,990.00");
    expect(result.counts.incomeExpense).toBe(1000);
    expect(source).toEqual(original);
  });
}
