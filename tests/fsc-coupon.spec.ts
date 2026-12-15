import { expect, test } from "@playwright/test";
import { renderRubberBillReceiptHtml, type RubberBillReceiptModel } from "../src/components/rubber-bills/bill-display";
import { fscBonus, renderFscCoupon } from "../src/lib/rubber-bills/fsc-coupon";
import { latestFscSettings, rememberFscSettings, locationFscSettings } from "../src/lib/rubber-bills/fsc-settings";
import { loadSourceModule } from "./helpers/load-source-module";
import { readFileSync } from "node:fs";
import ts from "typescript";

const model: RubberBillReceiptModel = { receiptKind: "synced", referenceLabel: "เลขที่บิล", referenceNo: "BILL-456", billDate: "2026-12-15", customerName: "ตัวอย่าง", approvalLabel: "ไม่ต้องอนุมัติ", hasZeroPrice: false, weighItems: [], deductions: [], totalWeight: 1000, deductWeight: 0, netWeight: 1000, rubberValue: 20000, averagePrice: 20, deductionTotal: 0, netTotal: 20000, netTotalText: "สองหมื่นบาทถ้วน" };
test("both coupon tiers use net kg, current bill reference, and preserve payable", () => {
  for (const productType of ["rubber", "cassava", "dried_cassava"] as const) {
    const bill = { ...model, productType }, before = JSON.stringify(bill);
    const html = renderRubberBillReceiptHtml(bill, { fscCouponHtml: renderFscCoupon(model) });
    expect(html).toContain("+1,500"); expect(html).toContain("+1,000");
    expect(html).toContain("เพิ่ม 1.50 บาท/กก. BILL-456"); expect(html).toContain("เพิ่ม 1 บาท/กก. BILL-456");
    expect(html).toContain("20,000 บาท"); expect(html).not.toContain("21,500");
    expect(html.indexOf("เอกสารครบ</h3>")).toBeLessThan(html.indexOf("ยื่นเอกสารข้อ 1–2</h3>"));
    expect(html.match(/คูปองรับเงิน/g)).toHaveLength(2);
    expect(html.match(/รับเงินที่ลานใกล้บ้าน/g)).toHaveLength(2);
    expect(html.match(/ขอสงวนสิทธิ์ 1 สมุดเกษตรกร ต่อ 1 คูปองเท่านั้น/g)).toHaveLength(2);
    expect(html).not.toContain("รับรางวัล / เงินโอน เตรียมเพิ่ม");
    expect(html).not.toContain("รูปบิล / ใบเสร็จขายยาง");
    expect(html).not.toContain("เลขบัญชีธนาคาร + เบอร์โทร");
    expect(html.match(/ชื่อผู้รับ/g)).toHaveLength(2); expect(html.match(/เบอร์โทร/g)).toHaveLength(2);
    expect(html).toContain("สำเนาสมุดเกษตรกร (1 อย่าง)"); expect(html).toContain("สำเนาเอกสารสิทธิ์ที่ดิน (1 อย่าง)");
    expect(html).toContain("grayscale(1)"); expect(html).toContain("data:image/png;base64,");
    expect(JSON.stringify(bill)).toBe(before);
  }
});
test("disabled, zero-price and branch-transfer receipts do not advertise money coupons", () => {
  expect(renderRubberBillReceiptHtml(model)).not.toContain('class="campaign"');
  expect(renderRubberBillReceiptHtml({ ...model, hasZeroPrice: true }, { fscCouponHtml: renderFscCoupon(model) })).not.toContain('class="campaign"');
  expect(renderRubberBillReceiptHtml({ ...model, sourceExportNo: "REX-1" }, { fscCouponHtml: renderFscCoupon(model) })).not.toContain('class="campaign"');
});
test("fractional net weights round to satang, unsafe references cannot inject markup", () => {
  expect(fscBonus(12.35, 1)).toBe(12.35); expect(fscBonus(12.35, 1.5)).toBe(18.53);
  expect(fscBonus(0, 1.5)).toBe(0); expect(() => fscBonus(NaN, 1)).toThrow();
  const html = renderFscCoupon({ netWeight: 1, referenceNo: '<img src=x onerror="alert(1)">' });
  expect(html).not.toContain('<img src=x'); expect(html).toContain('&lt;img');
});
test("the production browser PDF renderer accepts the embedded monochrome QR for all products", async ({ page }) => {
  const code = ts.transpileModule(readFileSync("src/lib/rubber-bills/print-receipt.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const productType of ["rubber", "cassava", "dried_cassava"] as const) {
    const html = renderRubberBillReceiptHtml({ ...model, productType }, { fscCouponHtml: renderFscCoupon(model) });
    await page.setContent(html);
    expect(await page.locator(".line-qr").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 540)).toBe(true);
    expect(await page.locator(".coupon").count()).toBe(2);
    expect(await page.locator(".coupons").evaluate(el => el.getBoundingClientRect().right <= document.body.getBoundingClientRect().right + 1)).toBe(true);
    await page.addScriptTag({ content: `var exports={};${code};window.fscPdf = exports.createReceiptPdfFile;` });
    const result = await page.evaluate(async html => {
      const create = Reflect.get(window, "fscPdf") as (html: string, name: string) => Promise<File>;
      const file = await create(html, "coupon.pdf");
      return { type: file.type, size: file.size, header: new TextDecoder().decode((await file.arrayBuffer()).slice(0, 8)) };
    }, html);
    expect(result.type).toBe("application/pdf"); expect(result.size).toBeGreaterThan(10000); expect(result.header).toBe("%PDF-1.4");
  }
});
test("offline settings are scoped to user and branch and newer disabled revisions win", () => {
  const data = new Map<string, string>();
  const storage = { get length() { return data.size; }, key: (n: number) => [...data.keys()][n], getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v) };
  const api = loadSourceModule<{ latestFscSettings: typeof latestFscSettings; rememberFscSettings: typeof rememberFscSettings }>("src/lib/rubber-bills/fsc-settings.ts", {}, { localStorage: storage });
  api.rememberFscSettings("A", "branch1", { enabled: true, revision: 1 });
  expect(api.latestFscSettings("A", "branch1").enabled).toBe(true);
  expect(api.latestFscSettings("B", "branch1").enabled).toBe(false);
  expect(api.latestFscSettings("A", "branch2").enabled).toBe(false);
  api.rememberFscSettings("A", "branch1", { enabled: false, revision: 2 });
  expect(api.latestFscSettings("A", "branch1", { enabled: true, revision: 1 })).toEqual({ enabled: false, revision: 2 });
});

function route(options: { denied?: boolean; error?: string; row?: unknown; readError?: boolean; throwRpc?: boolean; receipt?: unknown } = {}) {
  let calls = 0;
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: options.row === undefined ? { show_fsc_coupon: false, fsc_coupon_revision: 0 } : options.row, error: options.readError ? { message: "private-read-diagnostic" } : null }) };
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route")>("src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => options.denied ? { ok: false, response: Response.json({}, { status: 403 }) } : { ok: true, supabase: { from: () => query, rpc: async () => { calls++; if (options.throwRpc) throw new Error("private-transport-diagnostic"); return { data: options.receipt === undefined ? { enabled: true, revision: 1 } : options.receipt, error: options.error ? { code: options.error, message: "private-rpc-diagnostic" } : null }; } } } },
  });
  return { ...api, calls: () => calls };
}
const context = { params: Promise.resolve({ locationId: "fa020000-0000-4000-8000-000000000001" }) };
const request = (body: unknown) => new Request("http://localhost/", { method: "PATCH", body: JSON.stringify(body) });
test("online bootstrap carries each branch's saved coupon setting into the print context", async () => {
  const rows = [true, false].map((enabled, index) => ({ id: `branch-${index}`, name: `สาขา ${index}`, code: `B${index}`, is_active: true, show_fsc_coupon: enabled, fsc_coupon_revision: 3 }));
  expect(locationFscSettings(rows[0])).toEqual({ enabled: true, revision: 3 });
  const query = { select: () => query, eq: () => query, order: async () => ({ data: rows, error: null }) };
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/route")>("src/app/api/lanflow/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: "owner", role: "admin", locationIds: rows.map(row => row.id) }, supabase: { from: () => query, rpc: async (name: string) => ({ data: name === "get_branch_create_confirmation_minutes" ? 60 : {}, error: null }) } }) },
    "@/lib/lanflow/rubber-weight-alert": { parseRubberWeightAlertConfig: () => ({}) },
  });
  const response = await api.GET(new Request("http://localhost/api/lanflow") as never);
  expect(response.status).toBe(200);
  expect((await response.json()).locations.map((location: { fscSettings?: unknown }) => location.fscSettings)).toEqual([
    { enabled: true, revision: 3 }, { enabled: false, revision: 3 },
  ]);
});
test("coupon fields stay inside 80mm paper for long references and accepted large amounts", async ({ page }) => {
  for (const patch of [{ referenceNo: "BILL-456", netWeight: 1000 }, { referenceNo: "R".repeat(80), netWeight: 1000 }, { referenceNo: "BILL-456", netWeight: 1e9 }, { referenceNo: "BILL-456", netWeight: 999999999.99 }]) {
    const bill = { ...model, ...patch };
    await page.setContent(renderRubberBillReceiptHtml(bill, { fscCouponHtml: renderFscCoupon(bill) }));
    const overflow = await page.locator(".rate,.extra").evaluateAll(elements => elements.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => ({ field: el.className, content: el.scrollWidth, width: el.clientWidth })));
    expect.soft(overflow, JSON.stringify(patch)).toEqual([]);
  }
});
test("settings API enforces manager authorization, input limits and CAS conflict", async () => {
  const denied = route({ denied: true }); expect((await denied.PATCH(request({ enabled: true, revision: 0 }), context)).status).toBe(403); expect(denied.calls()).toBe(0);
  for (const body of [{ enabled: "true", revision: 0 }, { enabled: true, revision: -1 }, { enabled: true, revision: 0, other: 1 }]) {
    const api = route(); expect((await api.PATCH(request(body), context)).status).toBe(400); expect(api.calls()).toBe(0);
  }
  const large = route(); expect((await large.PATCH(new Request("http://localhost/", { method: "PATCH", body: " ".repeat(4097) }), context)).status).toBe(413); expect(large.calls()).toBe(0);
  expect((await route({ error: "40001" }).PATCH(request({ enabled: true, revision: 0 }), context)).status).toBe(409);
  expect((await route().PATCH(request({ enabled: true, revision: 0 }), context)).status).toBe(200);
  expect(await (await route().GET(new Request("http://localhost/"), context)).json()).toEqual({ settings: { enabled: false, revision: 0 } });
});
test("FSC route failures return bounded private responses without leaking database details", async () => {
  for (const [code, status] of [["40001", 409], ["42501", 403], ["P0002", 404], ["22023", 400], ["XX000", 503]] as const) {
    const api = route({ error: code });
    const response = await api.PATCH(request({ enabled: true, revision: 0 }), context);
    expect(response.status).toBe(status); expect(api.calls()).toBe(1);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.text()).not.toContain("private-");
  }
  for (const options of [{ throwRpc: true }, { receipt: null }, { receipt: { enabled: true, revision: -1 } }]) {
    const response = await route(options).PATCH(request({ enabled: true, revision: 0 }), context);
    expect(response.status).toBe(503); expect(await response.text()).not.toContain("private-");
  }
  expect((await route({ row: null }).GET(new Request("http://localhost/"), context)).status).toBe(404);
  const readFailure = await route({ readError: true }).GET(new Request("http://localhost/"), context);
  expect(readFailure.status).toBe(503); expect(await readFailure.text()).not.toContain("private-");
});
test("malformed path, chunked oversize and invalid UTF-8 cannot reach the FSC save RPC", async () => {
  const badPath = route();
  expect((await badPath.PATCH(request({ enabled: true, revision: 0 }), { params: Promise.resolve({ locationId: "invalid" }) })).status).toBe(400);
  expect(badPath.calls()).toBe(0);
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(" ".repeat(4097))); controller.close(); } });
  const chunked = route();
  expect((await chunked.PATCH(new Request("http://localhost/", { method: "PATCH", body: stream, duplex: "half" } as RequestInit), context)).status).toBe(413);
  expect(chunked.calls()).toBe(0);
  const invalid = route();
  expect((await invalid.PATCH(new Request("http://localhost/", { method: "PATCH", body: new Uint8Array([0xff]) }), context)).status).toBe(400);
  expect(invalid.calls()).toBe(0);
});
test("offline settings ignore corrupt entries, later stale writes and unavailable localStorage", () => {
  const data = new Map<string, string>();
  const storage = { get length() { return data.size; }, key: (i: number) => [...data.keys()][i], getItem: (k: string) => data.get(k), setItem: (k: string, value: string) => data.set(k, value) };
  const api = loadSourceModule<{ latestFscSettings: typeof latestFscSettings; rememberFscSettings: typeof rememberFscSettings }>("src/lib/rubber-bills/fsc-settings.ts", {}, { localStorage: storage });
  api.rememberFscSettings("owner", "A", { enabled: false, revision: 3 });
  api.rememberFscSettings("owner", "A", { enabled: true, revision: 1 });
  data.set("lanflow:fsc-coupon:owner:A:99", '{"enabled":true,"revision":1}');
  data.set("lanflow:fsc-coupon:owner:A:100", "broken-json");
  expect(api.latestFscSettings("owner", "A", { enabled: true, revision: 2 })).toEqual({ enabled: false, revision: 3 });
  const blocked = loadSourceModule<typeof api>("src/lib/rubber-bills/fsc-settings.ts", {}, { localStorage: { get length() { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } } });
  expect(() => blocked.rememberFscSettings("owner", "A", { enabled: false, revision: 4 })).not.toThrow();
  expect(blocked.latestFscSettings("owner", "A", { enabled: true, revision: 2 })).toEqual({ enabled: true, revision: 2 });
});
