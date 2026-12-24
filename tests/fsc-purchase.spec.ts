import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import type { RubberBill, EffectiveRubberApprovalSettings } from "../src/types";
import { bangkokDateString } from "../src/lib/bangkok-date";
import { DEFAULT_FSC_NOTICE, parseFscNotice, parseFscPurchase, hasExactFscPrice } from "../src/lib/rubber-bills/fsc-purchase";
import { buildRubberBillReceiptModel, renderRubberBillReceiptHtml } from "../src/components/rubber-bills/bill-display";
import { rubberReceiptEligibility } from "../src/lib/rubber-bills/immediate-receipt";
import { buildRubberBillRpcPayload } from "../src/lib/rubber-bills/submission";
import { rubberBillFromSyncEvent } from "../src/lib/rubber-bills/local-feed";
import { mapRubberBillFeedRow } from "../src/lib/rubber-bills/map-feed-row";
const branch = "fa020000-0000-4000-8000-000000000001";
const fsc = { kind: "fsc" as const, documents: [3, 4], sixCuts: true, basePrice: 20, rate: 1.5, price: 21.5, settingsRevision: 1, notice: DEFAULT_FSC_NOTICE };
test("FSC phone survives parse, submission and display data while PDFs keep the customer name", () => {
  const purchase = { ...fsc, contactPhone: "0800000000" };
  expect(parseFscPurchase(purchase)).toEqual(purchase);
  expect(Object.hasOwn(parseFscPurchase(fsc)!, "contactPhone")).toBe(false);
  for (const contactPhone of [null, 800000000, "", "080000000", "08000000000", "080000000a", "0800000000\n", " 0800000000"]) {
    expect(parseFscPurchase({ ...fsc, contactPhone })).toBeNull();
  }
  const source = { ...bill(21.5), customerName: "ทอน", purchaseFsc: purchase };
  const { payload } = buildRubberBillRpcPayload(source, "create", 20);
  expect(payload.purchaseFsc).toEqual(purchase);
  expect(payload.customerName).toBe("ทอน");
  const local = rubberBillFromSyncEvent({ id: source.clientTempId, entity: "rubber_bills", operation: "create",
    ownerUserId: "owner", locationId: branch, status: "pending", timestamp: 1, payload }, "owner")!;
  expect(local.purchaseFsc).toEqual(purchase);
  expect(mapRubberBillFeedRow({ purchase_fsc: purchase, items: [], customer_name: "ทอน" }).purchaseFsc).toEqual(purchase);
  const html = renderRubberBillReceiptHtml(buildRubberBillReceiptModel(source));
  expect(html).toContain("ทอน"); expect(html).not.toContain("0800000000");
});
const policy = { locationId: branch, centralPrice: 19, priceAllowance: 1, effectivePriceCap: 20, editWindowMinutes: 60, priceRuleRevision: 1, nonCurrentDateRequiresApproval: true, groupId: null, ruleSource: "ungrouped" } satisfies EffectiveRubberApprovalSettings;
function bill(price = 20, weight = 1000, debt = 0, rows = 1): RubberBill {
  return { id: "local", clientTempId: "local", localBillNo: "DEMO-001", billNo: "DEMO-001", locationId: branch,
    billDate: bangkokDateString(), syncStatus: "pending", recordStatus: "active", billType: "บิลเครื่องชั่งเล็ก",
    purchaseFsc: { ...fsc, kind: "normal", documents: [], sixCuts: false },
    weighItems: Array.from({ length: rows }, (_, i) => ({ id: String(i), label: String(i), inWeight: weight, outWeight: 0, netWeight: weight, price })),
    deductWeight: 0, acidItems: [], debtItems: debt ? [{ id: "d", title: "หักเงิน", amount: debt }] : [],
    customerName: "ตัวอย่าง", createdByUserId: "owner", createdByName: "ผู้สร้าง", createdByPhone: "",
    clientCreatedAt: new Date().toISOString(), clientRecordedAt: new Date().toISOString(),
    revisionNo: 0, approvalState: "not_required", idempotencyKey: "local", netTotal: 0, weight: weight * rows, netWeight: weight * rows,
    weighValueTotal: 0, rubberValue: 0, price, deductionTotal: 0, payableBeforeRounding: 0, acidPackCount: 0,
  };
}
test("optional notice fields preserve the promotion and FSC purchase snapshot", () => {
  const empty = { headline: "", intro: "", documents: "", note: "", deadline: "" };
  const promotion = { mode: "text" as const, text: "ชวนสมัคร" };
  for (const key of Object.keys(empty)) {
    const partial = { ...DEFAULT_FSC_NOTICE, [key]: "\n\u00a0 " };
    expect(parseFscNotice(partial)).toEqual({ ...partial, [key]: "" });
    expect(parseFscNotice({ ...partial, [key]: null })).toBeNull();
  }
  const notice = { ...empty, promotion };
  const source = bill();
  source.purchaseFsc!.notice = notice;
  expect(parseFscPurchase({ ...fsc, notice })?.notice).toEqual(notice);
  const html = renderRubberBillReceiptHtml(buildRubberBillReceiptModel(source));
  expect(html).toContain(promotion.text);
  expect(html).not.toContain("border-top:2px solid;padding-top:8px");
  source.purchaseFsc!.notice = { ...notice, intro: "<สมัคร>" };
  const partial = renderRubberBillReceiptHtml(buildRubberBillReceiptModel(source));
  expect(partial).toContain("&lt;สมัคร&gt;");
  expect(partial.match(/<p style="white-space:pre-wrap;/g)).toHaveLength(1);
});
test("FSC exemption preserves the cap invariant and every other approval rule", () => {
  const source = { ...bill(21.5), purchaseFsc: fsc };
  expect(rubberReceiptEligibility(source, policy)).toBe("allowed");
  expect(policy.effectivePriceCap).toBe(20);
  expect(rubberReceiptEligibility(bill(21.5), policy)).toBe("approval_required");
  expect(rubberReceiptEligibility({ ...source, billDate: "2000-01-01" }, policy)).toBe("approval_required");
  expect(rubberReceiptEligibility({ ...source, transferLockId: "transfer" }, policy)).toBe("approval_required");
  expect(hasExactFscPrice({ ...source, weighItems: bill(22).weighItems })).toBe(false);
  expect(parseFscPurchase({ ...fsc, documents: [1, 1] })).toBeNull();
  expect(parseFscPurchase({ ...fsc, documents: [1] })).toBeNull();
});
for (const [price, weight, debt, rows, increase] of [[19,1000,0,1,1500],[20,1000,0,1,1500],[21.5,1000,0,1,1500],[22,1000,0,1,1500],[20,1,0,2,2],[20,1000,20500,1,1000]]) {
  test(`real receipt calculation ${price}/${weight}/${debt}/${rows} yields ${increase}`, () => {
    const model = buildRubberBillReceiptModel(bill(price, weight, debt, rows));
    expect(model.fscIncrease).toBe(increase);
    expect(renderRubberBillReceiptHtml(model).includes("สมัครสมาชิก FSC รับเงินเพิ่ม")).toBe(increase > 0);
    expect(renderRubberBillReceiptHtml(model)).not.toContain("คูปองรับเงิน");
    expect(renderRubberBillReceiptHtml(model)).not.toContain("รวมบิลได้เฉพาะบิลวันที่");
  });
}
test("promotion modes calculate from each real price, render escaped text or hide only the frame", () => {
  const source = bill(19, 1000, 0, 2);
  source.weighItems![1].price = 22;
  const before = JSON.stringify(source);
  expect(buildRubberBillReceiptModel(source).fscIncrease).toBe(3000);
  for (const mode of ["calculate", "text", "hidden"] as const) {
    const input = { ...source, purchaseFsc: { ...source.purchaseFsc!, notice: { ...DEFAULT_FSC_NOTICE,
      promotion: { mode, text: "ข้อความเอง <script>\nสมัครรับสิทธิ์" } } } };
    const model = buildRubberBillReceiptModel(input), html = renderRubberBillReceiptHtml(model);
    expect(model.netTotal).toBe(41000);
    expect(model.fscIncrease).toBe(mode === "calculate" ? 3000 : 0);
    expect(html).toContain("เตรียมเอกสาร สมัครสมาชิก FSC");
    expect(html).not.toContain("[object Object]");
    expect(html).not.toContain("รวมบิลได้เฉพาะบิลวันที่");
    expect(html.includes("สมัครสมาชิก FSC รับเงินเพิ่ม")).toBe(mode === "calculate");
    expect(html.includes("ข้อความเอง &lt;script&gt;")).toBe(mode === "text");
    expect(html).not.toContain("<script>");
    for (const hidden of [{ ...model, productType: "cassava" as const }, { ...model, sourceExportNo: "REX" }, { ...model, hasZeroPrice: true }]) {
      expect(renderRubberBillReceiptHtml(hidden)).not.toContain("ข้อความเอง &lt;script&gt;");
    }
  }
  expect(JSON.stringify(source)).toBe(before);
  for (const promotion of [null, { mode: "bad", text: "text" }, { mode: "text", text: " " }, { mode: "hidden", text: "x".repeat(501) }, { mode: "text", text: "x\u0000" }]) {
    expect(parseFscNotice({ ...DEFAULT_FSC_NOTICE, promotion })).toBeNull();
  }
});
test("FSC edit recalculates from original price and transports immutable metadata", () => {
  const source = { ...bill(21.5, 900, 350), purchaseFsc: fsc };
  const { payload, calculatedBill } = buildRubberBillRpcPayload(source, "update", 20);
  expect(calculatedBill.netTotal).toBe(19000);
  expect(payload.purchaseFsc).toEqual(fsc);
  const html = renderRubberBillReceiptHtml(buildRubberBillReceiptModel(source));
  expect(html).toContain("ใบรับซื้อยาง FSC"); expect(html).toContain("ราคา FSC");
  expect(html).not.toContain("สมัครสมาชิก FSC รับเงินเพิ่ม");
});
test("legacy or corrupt optional FSC metadata cannot break an otherwise valid receipt", () => {
  for (const value of [{ ...fsc, kind: "normal", price: 1e308 }, null, { ...fsc, kind: "normal", price: "broken" }, { ...fsc, kind: "normal", documents: null }]) {
    const source = { ...bill(), purchaseFsc: value } as unknown as RubberBill;
    const model = buildRubberBillReceiptModel(source);
    expect(model.netTotal).toBe(20000); expect(model.fscIncrease).toBe(0);
    expect(model.purchaseFsc).toBeUndefined();
    expect(renderRubberBillReceiptHtml(model)).not.toContain("สมัครสมาชิก FSC รับเงินเพิ่ม");
  }
});
test("settings route accepts complete Thai notices up to the specified field limits", async () => {
  let args: Record<string, unknown> = {};
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route")>("src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { rpc: (_: string, input: Record<string, unknown>) => ({ abortSignal: async () => { args = input; return { data: { enabled: false, revision: 2, mode: "choice", rate: 1.5, notice: input.p_notice }, error: null }; } }) } }) },
  });
  const body = { enabled: false, revision: 1, mode: "choice", rate: 1.5, notice: { ...DEFAULT_FSC_NOTICE, headline: "สมัคร FSC 📱\nรับสิทธิ์ 🌱", documents: "ก".repeat(1800) } };
  const response = await api.PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ locationId: branch }) });
  expect(response.status).toBe(200); expect(args.p_notice).toEqual(body.notice);
});

test("FSC notices reject PostgreSQL-incompatible text while preserving Thai, emoji and line breaks", () => {
  for (const key of Object.keys(DEFAULT_FSC_NOTICE)) {
    for (const invalid of ["text\u0000", "text\ud800", "text\udfff"]) {
      const notice = { ...DEFAULT_FSC_NOTICE, [key]: invalid };
      expect(parseFscNotice(notice)).toBeNull();
      expect(parseFscPurchase({ ...fsc, notice })).toBeNull();
    }
  }
  const notice = { ...DEFAULT_FSC_NOTICE, headline: "  สมัคร FSC 📱\nรับสิทธิ์ 🌱  " };
  expect(parseFscNotice(notice)?.headline).toBe(notice.headline.trim());
});

test("settings GET preserves a database-valid FSC notice with supplementary characters", async () => {
  const notice = { ...DEFAULT_FSC_NOTICE, promotion: { mode: "text", text: "🌱".repeat(500) } };
  const query = {
    select: () => query,
    eq: () => query,
    abortSignal: () => query,
    maybeSingle: async () => ({
      data: { show_fsc_coupon: true, fsc_coupon_revision: 7, rubber_bill_mode: "choice", fsc_rate: 1.5, fsc_notice: notice }, error: null,
    }),
  };
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route")>(
    "src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { from: () => query } }) },
    },
  );
  const response = await api.GET(new Request("http://localhost"), { params: Promise.resolve({ locationId: branch }) });
  expect(await response.json()).toEqual({ settings: { enabled: true, revision: 7, mode: "choice", rate: 1.5, notice } });
});

test("settings route rejects escaped nulls and lone surrogates before the database call", async () => {
  let calls = 0;
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route")>("src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { rpc: async () => {
      calls++; return { data: null, error: { code: "22P05", message: "unsupported Unicode escape sequence" } };
    } } }) },
  });
  for (const key of Object.keys(DEFAULT_FSC_NOTICE)) {
    for (const invalid of ["text\u0000", "text\ud800", "text\udfff"]) {
      const body = { enabled: false, revision: 1, mode: "choice", rate: 1.5, notice: { ...DEFAULT_FSC_NOTICE, [key]: invalid } };
      const response = await api.PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ locationId: branch }) });
      expect(response.status).toBe(400);
      expect(calls).toBe(0);
    }
  }
});
