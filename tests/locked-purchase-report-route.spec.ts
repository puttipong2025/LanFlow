import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { rubberQueueMessage } from "../src/lib/rubber-bills/central-queue-contract";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { createRequire } from "node:module";

const reportId = "a1320000-0000-4000-8000-000000000003";
const transferId = "a1320000-0000-4000-8000-000000000005";
const billId = "a1320000-0000-4000-8000-000000000006";
const live = { id: transferId, customer_name: "Fixture", transfer_status: "partial", net_amount_to_pay: 4200,
  is_payment_bundle: true, money_transfer_slips: [{ amount: 4000, fee: 0 }] };
const frozen = { ...live, transfer_status: "paid", net_amount_to_pay: 4000,
  purchase_bundle_children: [{ id: billId, customer_name: "Fixture", net_amount_to_pay: 4000,
    bundle_allocated_amount: 4000, money_transfer_slips: [] }] };

function route(supplement: boolean, evidenceError = false, evidenceOverride?: unknown, concurrentApproval = false, cancellations: unknown[] = [], currentCustomerClass?: string, cancellationItem = supplement && cancellations.length > 0) {
  let bankRead = false;
  const tables: Record<string, Record<string, unknown>[]> = {
    report_items: supplement ? [{ id: billId, entity_type: "purchase_transfer_supplement", entity_id: billId }]
      : [{ id: transferId, entity_type: "bank_transfer_source", entity_id: transferId },
        { id: billId, entity_type: "rubber_bill", entity_id: billId }],
    rubber_bills: [{ id: billId, product_type: "cassava", net_weight: 105, net_total: 4200, net_rubber_value: 4200,
      customers: currentCustomerClass ? { class: currentCustomerClass } : null }],
    money_transfers: [evidenceOverride === undefined && !concurrentApproval ? live : { ...live, is_payment_bundle: false }],
  };
  if (cancellationItem) tables.report_items.push({
    id: reportId, entity_type: "purchase_cancellation", entity_id: billId,
  });
  const client = {
    from: (table: string) => {
      const query = { select: () => query, eq: () => query, in: () => query, not: () => query, order: () => query,
        range: async () => {
          if (table === "money_transfers" && concurrentApproval) {
            await new Promise<void>(resolve => setImmediate(resolve));
            bankRead = true;
          }
          return { data: tables[table] ?? [], error: null };
        },
        maybeSingle: async () => ({ data: { id: reportId, location_id: billId, locations: { name: "Fixture" } }, error: null }) };
      return query;
    },
    rpc: async (name: string) => {
      if (name === "get_purchase_cancellation_report") return { data: cancellations, error: null };
      if (name === "get_payment_bundle_detail") throw new Error("Frozen reports must not depend on live allocations");
      if (name === "get_purchase_report_transfer_evidence") return { error: evidenceError ? { message: "connection failed" } : null,
        data: concurrentApproval ? { snapshots: bankRead ? [{ ...frozen, is_payment_bundle: false }] : [], supplements: [] }
          : evidenceOverride !== undefined ? evidenceOverride : supplement ? { snapshots: [], supplements: [{ ...live, is_payment_bundle: false, branch_paid_amount: 0, net_amount_to_pay: 200,
          money_transfer_slips: [{ id: billId, amount: 200, fee: 2 }] }] } : { snapshots: [frozen], supplements: [] } };
      return { data: [], error: null };
    },
  };
  const module = loadSourceModule<typeof import("../src/app/api/lanflow/reports/[reportId]/route")>(
    "src/app/api/lanflow/reports/[reportId]/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: client }) },
    });
  return () => module.GET(new NextRequest(`http://localhost/api/lanflow/reports/${reportId}`), { params: Promise.resolve({ reportId }) });
}

test("cancelled purchase retains original report values and exposes its later cancellation", async () => {
  const response = await route(false, false, undefined, false, [{ adjustment: false, cancelledAt: "2026-12-14T10:00:00Z",
    bill: { id: billId, product_type: "cassava", customer_name: "Fixture", net_weight: 100,
      net_total: 4000, net_rubber_value: 4000, average_price: 40, deduction_total: 0 } }])();
  expect(response.status).toBe(200);
  const details = await response.json();
  expect(details.rubberBills[0]).toMatchObject({ net: 4000, netWeight: 100, customer: "Fixture (ยกเลิกภายหลัง)" });
});

for (const product of ["rubber", "cassava", "dried_cassava"]) test(`compacted ${product} evidence preserves the report contract without creator history`, async () => {
  const response = await route(false, false, undefined, false, [{ adjustment: false, cancelledAt: "2026-12-14T10:00:00Z",
    bill: { id: billId, bill_date: "2026-12-13", server_bill_no: "PURCHASE-1", customer_name: "Fixture",
      customer_class: "สาขาใหญ่จ่าย", product_type: product, bill_type: "บิลเครื่องชั่งเล็ก",
      net_weight: 100, average_price: 40, net_rubber_value: 4000, deduction_total: 0, net_total: 4000 } }])();
  expect(response.status).toBe(200);
  expect((await response.json()).rubberBills[0]).toMatchObject({ date: "2026-12-13", number: "PURCHASE-1",
    customerGroup: "trader", net: 4000, netWeight: 100, averagePrice: 40,
    ...(product === "rubber" ? {} : { productType: product }) });
});

test("current report carries one negative purchase adjustment independently of cash", async () => {
  const response = await route(true, false, undefined, false, [{ adjustment: true, cancelledAt: "2026-12-14T18:30:00Z",
    bill: { id: billId, product_type: "cassava", customer_name: "Fixture", net_weight: 100,
      net_total: 4000, net_rubber_value: 4000, average_price: 40, deduction_total: 0 } }])();
  expect(response.status).toBe(200);
  const details = await response.json();
  expect(details.rubberBills.find((row: { net: number }) => row.net < 0)).toMatchObject({
    net: -4000, netWeight: -100, date: "2026-12-15", customer: "Fixture (ปรับยอดจากยกเลิกบิล)",
  });
  expect(details.bankTransfers[0].amount).toBe(200);
});

for (const adjustment of [false, true]) test(`cancelled trader purchase keeps its customer group: adjustment=${adjustment}`, async () => {
  const response = await route(adjustment, false, undefined, false, [{ adjustment, cancelledAt: "2026-12-14T10:00:00Z",
    bill: { id: billId, product_type: "cassava", customer_name: "Trader fixture", customer_class: "สาขาใหญ่จ่าย",
      net_weight: 100, net_total: 4000, net_rubber_value: 4000, average_price: 40, deduction_total: 0 } }])();
  expect(response.status).toBe(200);
  const details = await response.json();
  expect(details.rubberBills.find((row: { customer: string }) => row.customer.startsWith("Trader fixture")))
    .toMatchObject({ customerGroup: "trader" });
});

test("an originally unclassified customer keeps its frozen group after the master data changes", async () => {
  const response = await route(false, false, undefined, false, [{ adjustment: false, cancelledAt: "2026-12-14T10:00:00Z",
    bill: { id: billId, customer_name: "Unclassified fixture", customer_class: null, net_weight: 100,
      net_total: 4000, net_rubber_value: 4000, average_price: 40, deduction_total: 0 } }], "สาขาใหญ่จ่าย")();
  expect(response.status).toBe(200);
  expect((await response.json()).rubberBills[0]).toMatchObject({ customerGroup: "farmer" });
});

const validCancellation = { adjustment: true, cancelledAt: "2026-12-14T10:00:00Z",
  bill: { id: billId, product_type: "cassava", customer_name: "Fixture", net_weight: 100,
    net_total: 4000, net_rubber_value: 4000, average_price: 40, deduction_total: 0 } };
for (const [name, cancellations] of [
  ["string adjustment flag", [{ ...validCancellation, adjustment: "false" }]],
  ["invalid cancellation timestamp", [{ ...validCancellation, cancelledAt: "broken" }]],
  ["non-numeric purchase amount", [{ ...validCancellation, bill: { ...validCancellation.bill, net_total: "broken" } }]],
  ["foreign purchase", [{ ...validCancellation, bill: { ...validCancellation.bill, id: transferId } }]],
  ["duplicate adjustment", [validCancellation, validCancellation]],
  ["original snapshot outside the report", [{ ...validCancellation, adjustment: false }]],
] as const) test(`report rejects cancellation evidence with ${name}`, async () => {
  const response = await route(true, false, undefined, false, [...cancellations])();
  expect(response.status).not.toBe(200);
});

test("report rejects a missing cancellation adjustment snapshot instead of omitting the negative purchase", async () => {
  expect((await route(true, false, undefined, false, [], undefined, true)()).status).not.toBe(200);
});

test("report matches cancellation evidence by case-insensitive purchase identity", async () => {
  const snapshot = { ...validCancellation, adjustment: false, bill: { ...validCancellation.bill, id: billId.toUpperCase() } };
  const response = await route(false, false, undefined, false, [snapshot])();
  expect(response.status).toBe(200);
  expect((await response.json()).rubberBills[0].customer).toContain("ยกเลิกภายหลัง");
});

test("the real PDF renderer preserves the negative purchase adjustment and its cancellation label", async () => {
  const response = await route(true, false, undefined, false, [{ adjustment: true, cancelledAt: "2026-12-14T10:00:00Z",
    bill: { id: billId, product_type: "cassava", customer_name: "Fixture", net_weight: 100,
      net_total: 4000, net_rubber_value: 4000, average_price: 40, deduction_total: 0 } }])();
  const details = await response.json();
  details.report = { id: reportId, reportNo: "RPT-CANCELLATION", locationId: billId, locationName: "Fixture",
    cutoffAt: "2026-12-14T10:00:00Z", createdAt: "2026-12-14T10:00:00Z", createdByName: "Fixture", itemCount: 1 };
  const PDFDocument = createRequire(resolve("package.json"))("pdfkit/js/pdfkit.standalone");
  const pdf = loadSourceModule<typeof import("../src/lib/reports/report-pdf")>("src/lib/reports/report-pdf.ts", {
    "pdfkit/js/pdfkit.standalone": { default: PDFDocument },
  }, {
    Blob, DOMException, Uint8Array, ArrayBuffer,
    fetch: async (url: string) => new Response(readFileSync(resolve("public", url.split("?")[0].slice(1)))),
  });
  const file = await pdf.createReportPdfFile(details, new AbortController().signal);
  const bytes = Buffer.from(await file.arrayBuffer());
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  const actualText: string[] = [];
  for (const stream of bytes.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let decoded: string;
    try { decoded = inflateSync(Buffer.from(stream[1], "latin1")).toString("latin1"); }
    catch { continue; }
    for (const text of decoded.matchAll(/ActualText\s*<([A-Fa-f0-9]+)>/g)) {
      const utf16 = Buffer.from(text[1], "hex");
      actualText.push(utf16.swap16().toString("utf16le").replace(/^\uFEFF/, ""));
    }
    for (const text of decoded.matchAll(/ActualText\s*\(((?:\\[\s\S]|[^\\)])*)\)/g)) {
      const literal = text[1].replace(/\\([nrtbf\\()])/g, (_, character: string) =>
        ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[character] ?? character));
      const bytes = Buffer.from(literal, "latin1");
      actualText.push(bytes[0] === 0xfe && bytes[1] === 0xff ? bytes.swap16().toString("utf16le").slice(1) : literal);
    }
  }
  expect(actualText.join(" ")).toContain("ปรับยอดจากยกเลิกบิล");
  expect(actualText.join(" ")).toContain("-4,000");
});

test("original report shows corrected purchase and frozen bank evidence without live bundle allocation", async () => {
  const response = await route(false)();
  expect(response.status).toBe(200);
  const details = await response.json();
  expect(details.rubberBills[0]).toMatchObject({ net: 4200, netWeight: 105 });
  expect(details.bankTransfers).toHaveLength(1);
  expect(details.bankTransfers[0]).toMatchObject({ amount: 4000, slipAmount: 4000, status: "paid" });
  expect(details.bankTransfers[0].bundleChildren[0]).toMatchObject({ amount: 4000, allocated: 4000, remaining: 0 });
});

test("report keeps original bank evidence when approval commits between its database reads", async () => {
  const response = await route(false, false, undefined, true)();
  expect(response.status).toBe(200);
  expect((await response.json()).bankTransfers[0]).toMatchObject({ amount: 4000, slipAmount: 4000, status: "paid" });
});

test("next report exposes only its supplementary slip under the original transfer number", async () => {
  const response = await route(true)();
  expect(response.status).toBe(200);
  const details = await response.json();
  expect(details.bankTransfers).toHaveLength(1);
  expect(details.bankTransfers[0]).toMatchObject({ number: `TR-${transferId.slice(0, 8)}`, amount: 200, slipAmount: 200, fee: 2 });
});

test("frozen bundle child cash is deducted before showing outstanding and remaining", async () => {
  const evidence = { snapshots: [{ ...frozen, net_amount_to_pay: 200, branch_paid_amount: 0,
    money_transfer_slips: [{ amount: 200, fee: 0 }], purchase_bundle_children: [{ id: billId,
      net_amount_to_pay: 4400, branch_paid_amount: 200, bundle_allocated_amount: 200,
      money_transfer_slips: [{ amount: 4000, fee: 0 }] }] }], supplements: [] };
  const response = await route(false, false, evidence)();
  expect(response.status).toBe(200);
  expect((await response.json()).bankTransfers[0].bundleChildren[0])
    .toMatchObject({ previousPaid: 4200, outstanding: 200, allocated: 200, remaining: 0 });
});

test("report does not publish current evidence when frozen evidence fails to load", async () => {
  const response = await route(false, true)();
  expect(response.status).not.toBe(200);
});

test("an uncorrected transfer can use its current evidence when the complete envelope is empty", async () => {
  expect((await route(false, false, { snapshots: [], supplements: [] })()).status).toBe(200);
});

for (const [name, supplements] of [
  ["missing", []],
  ["wrong identity", [{ ...live, is_payment_bundle: false, net_amount_to_pay: 200, branch_paid_amount: 0,
    money_transfer_slips: [{ id: transferId, amount: 200, fee: 0 }] }]],
  ["duplicate", Array.from({ length: 2 }, () => ({ ...live, is_payment_bundle: false, net_amount_to_pay: 200, branch_paid_amount: 0,
    money_transfer_slips: [{ id: billId, amount: 200, fee: 0 }] }))],
] as const) test(`report rejects ${name} supplementary evidence instead of publishing an incomplete or duplicate payment`, async () => {
  expect((await route(true, false, { snapshots: [], supplements })()).status).not.toBe(200);
});

for (const [name, evidence] of [
  ["null", null], ["missing collections", {}], ["wrong envelope", []],
  ["invalid slip amount", { snapshots: [{ ...frozen, money_transfer_slips: [{ amount: "broken", fee: 0 }] }], supplements: [] }],
  ["invalid parent cash", { snapshots: [{ ...frozen, branch_paid_amount: "broken" }], supplements: [] }],
  ["missing frozen allocations", { snapshots: [{ ...frozen, purchase_bundle_children: undefined }], supplements: [] }],
  ...["broken", -1, 0.001, 10_000_000_000].map(branch_paid_amount => ["invalid child cash " + String(branch_paid_amount), {
    snapshots: [{ ...frozen, purchase_bundle_children: frozen.purchase_bundle_children.map(child => ({ ...child, branch_paid_amount })) }],
    supplements: [],
  }] as const),
] as const) test(`report rejects ${name} instead of displaying current or zero bank amounts`, async () => {
  expect((await route(false, false, evidence)()).status).not.toBe(200);
});

test("approval route accepts a durable cancellation result without reading cleaned request history", async () => {
  const result = { status: "approved", requestId: reportId, billId, operation: "delete",
    affectedLocationIds: [billId], syncResult: { status: "synced", id: billId, revisionNo: 2,
      serverBillNo: "FIXTURE", serverReceivedAt: "2026-12-14T10:00:00Z" } };
  let calls = 0;
  const module = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/approval-requests/[id]/approve/route")>(
    "src/app/api/lanflow/rubber-bills/approval-requests/[id]/approve/route.ts", {
      "@/lib/server/auth": { requireRubberApprover: async () => ({ ok: true, supabase: {
        from: () => { throw new Error("Temporary request history has already been cleaned"); },
        rpc: async (name: string, body: unknown) => {
          expect(name).toBe("approve_rubber_bill_approval_request");
          expect(body).toEqual({ p_request_id: reportId });
          calls += 1;
          return { data: result, error: null };
        },
      } }) },
    });
  const response = await module.POST({} as NextRequest, { params: Promise.resolve({ id: reportId.toUpperCase() }) });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  expect(calls).toBe(1);
});

test("manager rejection displays the export and both weights instead of a retry message", () => {
  expect(rubberQueueMessage({ state: "done", errorCode: "PURCHASE_CORRECTION_WEIGHT", result: {
    errorMessage: "PURCHASE_CORRECTION_WEIGHT: REX-TEST ต้นทาง 85 กก. ชั่งจริง 90 กก.",
  } } )).toContain("REX-TEST ต้นทาง 85 กก. ชั่งจริง 90 กก.");
});

for (const [affectedLocationIds, status] of [[undefined, 200], [[billId], 200], [[], 500], [["invalid"], 500], ["invalid", 500]] as const) {
  test(`approval route validates affected branch identities: ${JSON.stringify(affectedLocationIds)}`, async () => {
    const module = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/approval-requests/[id]/approve/route")>(
      "src/app/api/lanflow/rubber-bills/approval-requests/[id]/approve/route.ts", {
        "@/lib/server/auth": { requireRubberApprover: async () => ({ ok: true, supabase: {
          rpc: async () => ({ error: null, data: { status: "approved", requestId: reportId, operation: "update", billId,
            syncResult: { status: "synced", id: billId.toUpperCase(), serverBillNo: "FIXTURE", revisionNo: 2, serverReceivedAt: "2026-12-13T10:00:00Z" },
            ...(affectedLocationIds === undefined ? {} : { affectedLocationIds }) } }),
        } }) },
      });
    const response = await module.POST({} as NextRequest, { params: Promise.resolve({ id: reportId }) });
    expect(response.status).toBe(status);
  });
}

for (const [code, message, status] of [
  ["P0001", "ไม่พบคำขอที่รออนุมัติ", 400],
  ["55P03", "could not obtain lock on internal_private_table", 409],
  ["P0001", "PURCHASE_CORRECTION_FORBIDDEN: private context", 403],
  ["P0001", "PURCHASE_CORRECTION_WEIGHT: REX-TEST ต้นทาง 85 กก. ชั่งจริง 90 กก.", 400],
] as const) test(`approval route maps ${message.split(":")[0]} to an actionable business response`, async () => {
  const module = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/approval-requests/[id]/approve/route")>(
    "src/app/api/lanflow/rubber-bills/approval-requests/[id]/approve/route.ts", {
      "@/lib/server/auth": { requireRubberApprover: async () => ({ ok: true, supabase: {
        rpc: async () => ({ data: null, error: { code, message } }),
      } }) },
    });
  const response = await module.POST({} as NextRequest, { params: Promise.resolve({ id: reportId }) });
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body.errorMessage).not.toContain("private");
  if (message.startsWith("PURCHASE_CORRECTION_WEIGHT")) expect(body.errorMessage).toContain("REX-TEST ต้นทาง 85 กก. ชั่งจริง 90 กก.");
});
