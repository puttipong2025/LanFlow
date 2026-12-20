import { readPurchaseProduct } from "@/lib/purchase-product";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireSystemManager } from "@/lib/server/auth";
import { isReportMutationReceipt, reportErrorResponse, reportMutationUnconfirmedResponse } from "@/lib/server/report-response";
import type { ReportDetails } from "@/types/reports";
import { reportDatePart as datePart } from "@/lib/reports/report-date";
import { chunkUniqueIds } from "@/lib/server/chunk-ids";
import { isUuidV1ToV8 as isUuid } from "@/lib/validation/primitives";
import { readAllSupabaseRows } from "@/lib/supabase-pages";
import { parsePaymentBundleDetailPage } from "@/lib/payment-bundle-detail";
import { parsePurchaseTransferEvidence } from "@/lib/reports/purchase-transfer-evidence";
import { parsePurchaseCancellationEvidence } from "@/lib/reports/purchase-cancellation-evidence";

export const dynamic = "force-dynamic";
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

type RouteContext = { params: Promise<{ reportId: string }> };
type Item = { entity_type: string; entity_id: string };

function ids(items: Item[], type: string) {
  return items.filter((item) => item.entity_type === type).map((item) => item.entity_id);
}

function number(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function rowsByIds(
  client: Extract<Awaited<ReturnType<typeof requireAuth>>, { ok: true }>["supabase"],
  table: string,
  columns: string,
  rowIds: string[]
): Promise<Array<Record<string, any>>> {
  return rowsByForeignIds(client, table, columns, "id", rowIds);
}

async function rowsByForeignIds(
  client: Extract<Awaited<ReturnType<typeof requireAuth>>, { ok: true }>["supabase"],
  table: string,
  columns: string,
  foreignColumn: string,
  rowIds: string[],
  notNullColumn?: string,
): Promise<Array<Record<string, any>>> {
  const chunks = chunkUniqueIds(rowIds);
  if (chunks.length === 0) return [];
  const pages = await Promise.all(chunks.map(async (chunk) => {
    return readAllSupabaseRows<Array<Record<string, any>>[number]>((from, to) => {
      let query = (client as any)
        .from(table)
        .select(columns)
        .in(foreignColumn, chunk)
        .order("id", { ascending: true });
      if (notNullColumn) query = query.not(notNullColumn, "is", null);
      return query.range(from, to);
    });
  }));
  return pages.flat();
}

async function paymentBundleChildren(
  client: Extract<Awaited<ReturnType<typeof requireAuth>>, { ok: true }>["supabase"],
  bundleIds: string[],
) {
  const entries = await Promise.all(bundleIds.map(async (bundleId) => {
    const children: Array<Record<string, any>> = [];
    const seenCursors = new Set<string>();
    const seenChildIds = new Set<string>();
    let cursorCreatedAt: string | null = null;
    let cursorId: string | null = null;
    do {
      const { data, error } = await client.rpc("get_payment_bundle_detail", {
        p_bundle_id: bundleId, p_cursor_created_at: cursorCreatedAt,
        p_cursor_id: cursorId, p_page_size: 100,
      });
      if (error) throw new Error(error.message);
      const page = parsePaymentBundleDetailPage(data, seenCursors, bundleId, seenChildIds);
      children.push(...page.children);
      cursorCreatedAt = page.nextCreatedAt;
      cursorId = page.nextId;
    } while (cursorCreatedAt && cursorId);
    return [bundleId, children] as const;
  }));
  return new Map(entries);
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;

    const { reportId } = await context.params;
    if (!isUuid(reportId)) {
      return NextResponse.json({ error: "รหัสรายงานไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
    }
    const { data: header, error: headerError } = await result.supabase
      .from("report_batches")
      .select("id, report_no, location_id, cutoff_at, previous_report_id, created_by_name, created_at, locations(name)")
      .eq("id", reportId)
      .eq("status", "active")
      .maybeSingle();
    if (headerError) return reportErrorResponse(headerError.message);
    if (!header) return NextResponse.json({ error: "ไม่พบรายงาน" }, { status: 404, headers: NO_STORE_HEADERS });

    const items = await readAllSupabaseRows<Item>((from, to) => result.supabase
      .from("report_items")
      .select("entity_type, entity_id, id")
      .eq("report_id", reportId)
      .order("id", { ascending: true })
      .range(from, to)
      .then(({ data, error }) => ({
        data: data?.map(({ entity_type, entity_id }) => ({ entity_type, entity_id })) ?? null,
        error,
      })));
    const client = result.supabase;
    const [
      rubber,
      stock,
      stockIncome,
      stockRubberResult,
      stockBalanceResult,
      segments,
      financial,
      payroll,
      bank,
      ledgerResult,
    ] = await Promise.all([
      rowsByIds(client, "rubber_bills", "id, product_type, bill_date, server_bill_no, local_bill_no, customer_name, bill_type, net_weight, average_price, net_rubber_value, deduction_total, net_total, source_rubber_export_id, customers(class)", ids(items, "rubber_bill")),
      rowsByIds(client, "stock_entries", "id, tx_date, server_bill_no, transfer_bill_no, product_name, tx_type, quantity_delta, amount", ids(items, "acid_stock_entry")),
      rowsByForeignIds(
        client,
        "income_expense_sale_lines",
        "id, income_expense_id, quantity, line_total, stock_product_id, income_expense!inner(tx_date, server_bill_no, local_bill_no), stock_products(name)",
        "income_expense_id",
        ids(items, "income_expense"),
      ),
      rowsByForeignIds(
        client,
        "rubber_bill_items",
        "id, bill_id, quantity, total, stock_product_id, rubber_bills!inner(bill_date, server_bill_no, local_bill_no, product_type), stock_products(name)",
        "bill_id",
        ids(items, "rubber_bill"),
        "stock_product_id",
      ),
      result.supabase.rpc("get_report_stock_balances", {
        p_location_id: header.location_id,
        p_cutoff_at: header.cutoff_at,
      }),
      rowsByIds(client, "time_segments", "id, profile_id, start_time, end_time", ids(items, "time_segment")),
      rowsByIds(client, "financial_transactions", "id, profile_id, type, amount, description, approved_at, updated_at", ids(items, "financial_transaction")),
      rowsByIds(client, "payroll_slips", "id, profile_id, month, gross_pay, total_deductions, net_pay, approved_at, updated_at", ids(items, "payroll_slip")),
      rowsByIds(
        client,
        "money_transfers",
        "id, location_id, rubber_export_id, target_location_id, target_location_name, customer_name, transport_staff_name, transfer_type, transfer_status, net_amount_to_pay, branch_paid_amount, time_payroll_source_label, time_payroll_employee_name, server_received_at, updated_at, created_at, is_payment_bundle, money_transfer_slips(amount, fee)",
        [...ids(items, "bank_transfer_source"), ...ids(items, "bank_transfer_target")]
      ),
      result.supabase.rpc("get_report_income_expense_rows_json", { p_report_id: reportId }),
    ]);

    if (ledgerResult.error) throw new Error(ledgerResult.error.message);
    if (stockBalanceResult.error) throw new Error(stockBalanceResult.error.message);
    // Read evidence after bank rows: an approval may commit while those rows are loading.
    const transferEvidenceResult = await client.rpc("get_purchase_report_transfer_evidence", { p_report_id: reportId });
    if (transferEvidenceResult.error) throw new Error(transferEvidenceResult.error.message);
    const transferEvidence = parsePurchaseTransferEvidence(transferEvidenceResult.data, {
      transferIds: ids(items, "bank_transfer_source"), supplementIds: ids(items, "purchase_transfer_supplement"),
    });
    const frozenBankById = new Map(transferEvidence.snapshots.map(row => [row.id, row]));
    const reportBank = bank.map(row => frozenBankById.get(row.id) ?? row).concat(transferEvidence.supplements);

    const bundleChildrenById = await paymentBundleChildren(
      client, reportBank.filter((row) => row.is_payment_bundle && !Array.isArray(row.purchase_bundle_children)).map((row) => row.id),
    );
    const bundleChildren = reportBank.flatMap(row => row.purchase_bundle_children ?? bundleChildrenById.get(row.id) ?? []);
    const profileIds = [...new Set([
      ...segments.map((row) => row.profile_id),
      ...financial.map((row) => row.profile_id),
      ...payroll.map((row) => row.profile_id),
    ].filter(Boolean))];
    const profileRows = await rowsByIds(client, "profiles", "id, name", profileIds);
    const profileName = new Map(profileRows.map((row) => [row.id, row.name]));
    const [exportRows, sourceLocationRows] = await Promise.all([
      rowsByIds(client, "rubber_exports", "id, export_no, product_type", [...bank, ...bundleChildren].map((row) => row.rubber_export_id).filter(Boolean)),
      rowsByIds(client, "locations", "id, name", bank.map((row) => row.location_id).filter(Boolean)),
    ]);
    const exportNoById = new Map(exportRows.map((row) => [row.id, row.export_no]));
    const exportProductById = new Map(exportRows.map((row) => [row.id, row.product_type]));
    const exportProductLabel = (id: string) => exportProductById.get(id) === "dried_cassava" ? "มันแห้ง" : exportProductById.get(id) === "cassava" ? "หัวมัน"
      : exportProductById.get(id) === "rubber" ? "ยางพารา" : "สินค้า";
    const sourceLocationNameById = new Map(sourceLocationRows.map((row) => [row.id, row.name]));

    const location = Array.isArray(header.locations) ? header.locations[0] : header.locations;
    const report = {
      id: header.id,
      reportNo: header.report_no,
      locationId: header.location_id,
      locationName: location?.name ?? "",
      cutoffAt: header.cutoff_at,
      createdByName: header.created_by_name,
      createdAt: header.created_at,
      itemCount: items.length,
    } as ReportDetails["report"];

    const directionById = new Map<string, "out" | "in">([
      ...ids(items, "bank_transfer_source").map((id) => [id, "out" as const]),
      ...ids(items, "bank_transfer_target").map((id) => [id, "in" as const]),
    ] as Array<[string, "out" | "in"]>);

    const cancellationResult = await client.rpc("get_purchase_cancellation_report", { p_report_id: reportId });
    if (cancellationResult.error) throw cancellationResult.error;
    const cancellations = parsePurchaseCancellationEvidence(cancellationResult.data, {
      originalIds: ids(items, "rubber_bill"), adjustmentIds: ids(items, "purchase_cancellation"),
    });
    const originalById = new Map(cancellations.filter(item => !item.adjustment).map(item => [item.bill.id, item]));
    const purchaseRows: Array<Record<string, any>> = [
      ...rubber.map(row => {
        const original = originalById.get(row.id.toLowerCase());
        return original ? { ...original.bill, customers: row.customers, cancellation_label: "ยกเลิกภายหลัง" } : row;
      }),
      ...cancellations.filter(item => item.adjustment).map(item => ({ ...item.bill,
        bill_date: item.cancelledAt, cancellation_label: "ปรับยอดจากยกเลิกบิล",
        net_weight: -number(item.bill.net_weight), net_rubber_value: -number(item.bill.net_rubber_value),
        deduction_total: -number(item.bill.deduction_total), net_total: -number(item.bill.net_total) })),
    ];
    const details: ReportDetails = {
      report,
      rubberBills: purchaseRows.map((row) => {
        const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
        const customerClass = row.cancellation_label && Object.hasOwn(row, "customer_class")
          ? row.customer_class : customer?.class;
        return {
          date: datePart(row.bill_date),
          number: row.server_bill_no ?? row.local_bill_no ?? "",
          customer: `${row.customer_name ?? ""}${row.cancellation_label ? ` (${row.cancellation_label})` : ""}`,
          customerGroup: row.source_rubber_export_id
            ? "branch_receipt"
            : customerClass === "สาขาใหญ่จ่าย" ? "trader" : "farmer",
          billType: row.bill_type ?? "",
          ...(row.product_type !== undefined && row.product_type !== "rubber" ? { productType: readPurchaseProduct(row.product_type) } : {}),
          netWeight: number(row.net_weight),
          averagePrice: number(row.average_price),
          rubberValue: number(row.net_rubber_value),
          deduction: number(row.deduction_total),
          net: number(row.net_total),
        };
      }),
      incomeExpense: ((ledgerResult.data ?? []) as Array<Record<string, any>>).map((row, index) => ({
        date: datePart(row.tx_date),
        number: row.number ?? "",
        type: row.entry_type as "income" | "expense",
        title: row.title ?? "",
        amount: number(row.amount),
        ...(row.income_baht === undefined ? {} : { incomeBaht: number(row.income_baht), expenseBaht: number(row.expense_baht), incomeKip: number(row.income_kip), expenseKip: number(row.expense_kip) }),
        isOpeningBalance: header.previous_report_id !== null && index === 0,
      })),
      stock: [
        ...stock.map((row) => ({
          date: datePart(row.tx_date),
          number: row.server_bill_no ?? row.transfer_bill_no ?? "",
          product: row.product_name ?? "",
          type: row.tx_type ?? "",
          quantity: number(row.quantity_delta),
          amount: number(row.amount),
        })),
        ...stockIncome
          .filter((row) => row.stock_product_id && number(row.quantity) > 0)
          .map((row) => {
            const bill = Array.isArray(row.income_expense) ? row.income_expense[0] : row.income_expense;
            const product = Array.isArray(row.stock_products) ? row.stock_products[0] : row.stock_products;
            return {
              date: datePart(bill?.tx_date),
              number: bill?.server_bill_no ?? bill?.local_bill_no ?? "",
              product: product?.name ?? "",
              type: "ขายสินค้า",
              quantity: -Math.abs(number(row.quantity)),
              amount: number(row.line_total),
            };
          }),
        ...stockRubberResult.map((row) => {
          const bill = Array.isArray(row.rubber_bills) ? row.rubber_bills[0] : row.rubber_bills;
          const product = Array.isArray(row.stock_products) ? row.stock_products[0] : row.stock_products;
          return {
            date: datePart(bill?.bill_date),
            number: bill?.server_bill_no ?? bill?.local_bill_no ?? "",
            product: product?.name ?? "",
            type: bill?.product_type === "dried_cassava" ? "หักจากบิลมันแห้ง" : bill?.product_type === "cassava" ? "หักจากบิลหัวมัน" : "หักจากบิลยาง",
            quantity: -Math.abs(number(row.quantity)),
            amount: number(row.total),
          };
        }),
      ],
      stockBalances: ((stockBalanceResult.data ?? []) as Array<Record<string, any>>).map((row) => ({
        product: row.product ?? "",
        quantity: number(row.quantity),
      })),
      timePayroll: [
        ...segments.map((row) => ({
          date: datePart(row.end_time),
          number: `TS-${row.id.slice(0, 8)}`,
          category: "เวลาทำงาน",
          employee: profileName.get(row.profile_id) ?? "",
          detail: `${row.start_time} – ${row.end_time}`,
          quantity: Math.max(0, (new Date(row.end_time).getTime() - new Date(row.start_time).getTime()) / 3_600_000),
          amount: null,
        })),
        ...financial.map((row) => ({
          date: datePart(row.approved_at ?? row.updated_at),
          number: `FT-${row.id.slice(0, 8)}`,
          category: row.type ?? "ธุรกรรมการเงิน",
          employee: profileName.get(row.profile_id) ?? "",
          detail: row.description ?? "",
          quantity: null,
          amount: number(row.amount),
        })),
        ...payroll.map((row) => ({
          date: datePart(row.approved_at ?? row.updated_at),
          number: `PS-${row.id.slice(0, 8)}`,
          category: "เงินเดือน",
          employee: profileName.get(row.profile_id) ?? "",
          detail: `${row.month} (ขั้นต้น ${number(row.gross_pay).toFixed(2)} / หัก ${number(row.total_deductions).toFixed(2)})`,
          quantity: null,
          amount: number(row.net_pay),
        })),
      ],
      bankTransfers: reportBank.map((row) => {
        const slips = (Array.isArray(row.money_transfer_slips) ? row.money_transfer_slips : []) as Array<Record<string, any>>;
        const children = ((row.purchase_bundle_children as Record<string, any>[] | undefined) ?? bundleChildrenById.get(row.id) ?? [])
          .map((child) => {
            const childSlips = Array.isArray(child.money_transfer_slips) ? child.money_transfer_slips : [];
            const previousPaid = number(child.branch_paid_amount)
              + childSlips.reduce((sum: number, slip: Record<string, any>) => sum + number(slip.amount), 0);
            const outstanding = Math.max(0, number(child.net_amount_to_pay) - previousPaid);
            const allocated = number(child.bundle_allocated_amount);
            return {
              number: `${child.transfer_type === "rubber_export_work" ? "REX" : "TR"}-${child.id.slice(0, 8)}`,
              party: child.transfer_type === "rubber_export_work"
                ? `ค่าทำงานส่งออก${exportProductLabel(child.rubber_export_id)} ${exportNoById.get(child.rubber_export_id) ?? "REX"}`
                : child.customer_name ?? "",
              amount: number(child.net_amount_to_pay), previousPaid, outstanding, allocated,
              remaining: outstanding - allocated,
              slips: childSlips.map((slip: Record<string, any>) => ({ amount: number(slip.amount), fee: number(slip.fee) })),
            };
          });
        const direction = directionById.get(row.id) ?? "out";
        return {
          date: datePart(row.server_received_at ?? row.updated_at ?? row.created_at),
          number: `TR-${row.id.slice(0, 8)}`,
          direction,
          party: row.is_payment_bundle
            ? row.transfer_type === "rubber_export_work" ? `ชุดรวมค่าทำงาน ${children.length} รายการ` : `ชุดรวม ${row.customer_name ?? "ลูกค้า"} ${children.length} รายการ`
            : row.transfer_type === "rubber_export_work"
            ? `ค่าทำงานส่งออก${exportProductLabel(row.rubber_export_id)} ${exportNoById.get(row.rubber_export_id) ?? "REX"} · สาขาต้นทาง: ${sourceLocationNameById.get(row.location_id) ?? "ไม่ระบุสาขา"}`
            : row.transfer_type === "time_payroll"
              ? `${row.time_payroll_source_label ?? "เวลาและเงินเดือน"} · ${row.time_payroll_employee_name ?? "พนักงาน"}`
            : direction === "in"
            ? "สาขาต้นทาง"
            : row.target_location_name ?? row.customer_name ?? row.transport_staff_name ?? "",
          status: row.transfer_status ?? "",
          amount: number(row.net_amount_to_pay),
          slipAmount: slips.reduce((sum, slip) => sum + number(slip.amount), 0),
          fee: slips.reduce((sum, slip) => sum + number(slip.fee), 0),
          branchPaid: number(row.branch_paid_amount),
          bundleSlips: row.is_payment_bundle ? slips.map((slip) => ({ amount: number(slip.amount), fee: number(slip.fee) })) : undefined,
          bundleChildren: row.is_payment_bundle ? children : undefined,
        };
      }),
    };

    return NextResponse.json(details, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return reportErrorResponse(error instanceof Error ? error.message : "โหลดรายงานไม่สำเร็จ");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const result = await requireSystemManager(request);
    if (!result.ok) return result.response;
    const { reportId } = await context.params;
    if (!isUuid(reportId)) {
      return NextResponse.json({ error: "รหัสรายงานไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
    }
    const { data, error } = await result.supabase.rpc("delete_report_batch", {
      p_report_id: reportId,
    });
    if (error) return reportErrorResponse(error.message);
    if (!isReportMutationReceipt(data) || data.status !== "deleted" || data.id.toLowerCase() !== reportId.toLowerCase()) {
      return reportMutationUnconfirmedResponse();
    }
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return reportErrorResponse(error instanceof Error ? error.message : "ลบรายงานไม่สำเร็จ");
  }
}
