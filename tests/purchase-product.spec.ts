import { expect, test } from "@playwright/test";
import { purchaseProductHeaders, isPurchasePayloadProduct } from "../src/lib/purchase-product";
import { moneyFlowQueryKeys } from "../src/lib/money-flow/query-keys";
import { buildRubberBillRpcPayload } from "../src/lib/rubber-bills/submission";
import { buildRubberBillReceiptModel, renderRubberBillReceiptHtml } from "../src/components/rubber-bills/bill-display";
import { parseIndividualBonus } from "../src/lib/branch-bonus/individual-input";
import { parseBranchThresholdCheck } from "../src/lib/lanflow/branch-threshold-alert";
import { loadSourceModule } from "./helpers/load-source-module";
import type { RubberBill } from "../src/types";
import { rubberExportDetails } from "./rubber-export-pdf.fixture";
import { rubberExportShareTitle, buildRubberExportPresentation } from "../src/lib/rubber-exports/rubber-export-presentation";

const location = "ca020000-0000-4000-8000-000000000001";
const bill: RubberBill = { id: "local", clientTempId: "local", locationId: location, billDate: "2026-12-02",
  idempotencyKey: "local", weight: 100.25, netWeight: 100.25, weighValueTotal: 205, rubberValue: 205, price: 2.04,
  deductionTotal: 0, payableBeforeRounding: 205, netTotal: 205, acidPackCount: 0, approvalState: "not_required", revisionNo: 0, recordStatus: "active",
  localBillNo: "0001-261202-D01", billNo: "0001-261202-D01", billType: "บิลเครื่องชั่งเล็ก", customerName: "ร้านยางของลูกค้า",
  weighItems: [{ id: "weigh", label: "ชั่ง 1", inWeight: 100.25, outWeight: 0, netWeight: 100.25, price: 2.05 }],
  acidItems: [], debtItems: [], deductWeight: 0, syncStatus: "pending", createdByUserId: location,
  clientRecordedAt: "2026-12-02T01:00:00Z", createdByName: "Synthetic", createdByPhone: "0890000001", clientCreatedAt: "2026-12-02T01:00:00Z",
};

test("legacy payload remains unchanged; cassava uses the exact same calculation", () => {
  const rubber = buildRubberBillRpcPayload(bill, "create");
  const cassava = buildRubberBillRpcPayload({ ...bill, productType: "cassava" }, "create");
  expect(rubber.payload).not.toHaveProperty("productType");
  const { productType, ...rest } = cassava.payload;
  expect(productType).toBe("cassava");
  expect(rest).toEqual(rubber.payload);
  expect(cassava.calculatedBill.netTotal).toBe(rubber.calculatedBill.netTotal);
});

test("printing identifies cassava and preserves customer names containing rubber text", () => {
  const html = renderRubberBillReceiptHtml(buildRubberBillReceiptModel({ ...bill, productType: "cassava" }));
  expect(html).toContain("ใบรับซื้อหัวมัน");
  expect(html).toContain("มูลค่าหัวมัน");
  expect(html).toContain("ร้านยางของลูกค้า");
  const details = rubberExportDetails({ productType: "cassava", locationName: "สาขายางของเรา" });
  expect(rubberExportShareTitle(details)).toContain("รายการส่งออกหัวมัน");
  expect(rubberExportShareTitle(details)).toContain("สาขายางของเรา");
  expect(buildRubberExportPresentation(details).summary).toContainEqual(["มูลค่าหัวมันรวม", expect.any(String)]);
});

test("shared transfer work details resolve persisted product before opening its route", async () => {
  let url = "";
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { product_type: "cassava" }, error: null }) };
  const module = loadSourceModule<typeof import("../src/lib/money-transfer-export-details")>("src/lib/money-transfer-export-details.ts", {
    "@/lib/supabase/client": { createSupabaseBrowserClient: () => ({ from: () => query }) },
    "@/lib/auth-fetch": { assertApiResponse: async () => {}, authFetch: async (value: string) => { url = value; return Response.json({ id: "export" }); } },
  });
  expect(await module.loadMoneyTransferExportDetails("export")).toEqual({ id: "export" });
  expect(url).toBe("/api/lanflow/cassava-exports/export");
});

test("request headers and cache scope isolate products without adding commodity queues", () => {
  expect(purchaseProductHeaders("cassava", { Authorization: "test" }).get("Authorization")).toBe("test");
  expect(purchaseProductHeaders("cassava").get("X-Lanflow-Product")).toBe("cassava");
  expect(purchaseProductHeaders("rubber").has("X-Lanflow-Product")).toBe(false);
  expect(moneyFlowQueryKeys.rubberBillWorkCounts("owner", location, "cassava"))
    .not.toEqual(moneyFlowQueryKeys.rubberBillWorkCounts("owner", location));
  expect(isPurchasePayloadProduct(undefined, "rubber")).toBe(true);
  for (const invalid of [undefined, null, "rubber", "potato"]) expect(isPurchasePayloadProduct(invalid, "cassava")).toBe(false);
});

test("offline command preparation carries persisted product instead of active-page state", async () => {
  let header: string | null = null;
  const command = loadSourceModule<typeof import("../src/lib/rubber-bills/command")>("src/lib/rubber-bills/command.ts", {
    "@/lib/auth-fetch": { assertApiResponse: async () => {}, authFetch: async (_url: string, init: RequestInit) => {
      header = new Headers(init.headers).get("X-Lanflow-Product");
      return Response.json({ generation: 0, revisionNo: 0, queueVersion: 0 });
    } },
  });
  const payload = await command.prepareRubberBillCommand({ productType: "cassava", locationId: location, clientTempId: "local", operation: "create" });
  expect(payload).toMatchObject({ productType: "cassava" }); expect(header).toBe("cassava");
});

test("both bonus configurations are validated; products cannot be excluded or count bonuses multiplied", () => {
  const settings = { locationId: location, rate: 0.03, countRate: 10, lossTarget: 2, ageTarget: 4, lossWeight: 70, ageWeight: 30 };
  const input = { profileId: location, days: [{ date: "2026-12-02", locationId: location }], branches: [settings] };
  const cassava = { rate: 0.1, lossTarget: 2, ageTarget: 4, lossWeight: 70, ageWeight: 30 };
  expect(parseIndividualBonus({ ...input, branches: [{ ...settings, cassava }] })?.branches[0].cassava).toEqual(cassava);
  for (const bad of [{ ...cassava, countRate: 10 }, { ...cassava, excluded: true }, { ...cassava, ageWeight: 20 }, null]) {
    expect(parseIndividualBonus({ ...input, branches: [{ ...settings, cassava: bad }] })).toBeNull();
  }
});

test("the existing threshold response supports cassava in the same check", () => {
  const result = parseBranchThresholdCheck({ config: { intervalMinutes: 30, thresholdKg: 100 }, configuredCount: 1, checkedCount: 1,
    candidates: [{ kind: "cassava_weight", locationId: location, locationName: "Synthetic", groupId: location,
      groupOrder: 1, value: 120, threshold: 100, calculatedAt: "2026-12-02T01:00:00Z" }], unavailable: [] });
  expect(result?.candidates[0].kind).toBe("cassava_weight");
});

function productAuth(capability: unknown) {
  const calls: string[] = [];
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { id: location, role: "admin", is_active: true }, error: null }) };
  const module = loadSourceModule<typeof import("../src/lib/server/auth")>("src/lib/server/auth.ts", {
    "@/lib/supabase/server": { parseBearerToken: () => "test", createSupabaseRequestClient: async () => ({
      auth: { getClaims: async () => ({ data: { claims: { sub: location } }, error: null }) }, from: () => query,
      rpc: async (name: string) => { calls.push(name); return { error: null, data: name === "sms_login_status" ? { status: "READY" }
        : name === "get_my_effective_active_location_scope" ? [{ location_id: location, is_primary: true }] : capability }; },
    }) },
  });
  return { module, calls };
}

for (const capability of [null, {}, { version: 0, cassavaReady: true }, { version: 1, cassavaReady: "true" }]) {
  test(`old or malformed backend cannot admit cassava writes: ${JSON.stringify(capability)}`, async () => {
    const f = productAuth(capability);
    for (const path of ["rubber-bills", "rubber-bills/queue"]) {
      const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>(`src/app/api/lanflow/${path}/route.ts`, {
        "@/lib/server/auth": { requireAuth: f.module.requireAuth },
        "server-only": {},
      });
      const response = await route.POST(new Request(`http://local/api/lanflow/${path}`, {
        method: "POST", headers: { "X-Lanflow-Product": "cassava", "Content-Type": "application/json" }, body: "{}",
      }));
      expect(response.status).toBe(503);
    }
    expect(f.calls).not.toContain("sync_numbered_rubber_bill"); expect(f.calls).not.toContain("submit_rubber_queue");
  });
}
for (const cassavaReady of [false, true]) test(`versioned backend permits cassava management with readiness ${cassavaReady}`, async () => {
  const f = productAuth({ version: 1, cassavaReady });
  const result = await f.module.requireAuth(new Request("http://local/api/lanflow/cassava-bills/approval-groups", { headers: { "X-Lanflow-Product": "cassava" } }));
  expect(result.ok).toBe(true);
  expect(f.calls.filter(name => name === "get_purchase_product_capabilities")).toHaveLength(1);
});

for (const capability of [{ version: 1, cassavaReady: true }, { version: 1, cassavaReady: true, driedCassavaReady: false, products: ["rubber", "cassava"] }]) {
  test(`new dried client rejects an older backend before commands: ${JSON.stringify(capability)}`, async () => {
    const f = productAuth(capability);
    const result = await f.module.requireAuth(new Request("http://local/api/lanflow/rubber-bills", { headers: { "X-Lanflow-Product": "dried_cassava" } }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
    expect(f.calls).not.toContain("submit_rubber_queue");
  });
}
