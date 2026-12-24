import { expect, test } from "@playwright/test";
import { renderRubberBillReceiptHtml, type RubberBillReceiptModel } from "../src/components/rubber-bills/bill-display";
import { fscBonus, renderFscCoupon } from "../src/lib/rubber-bills/fsc-coupon";
import { latestFscSettings, rememberFscSettings, locationFscSettings } from "../src/lib/rubber-bills/fsc-settings";
import { loadSourceModule } from "./helpers/load-source-module";



const model: RubberBillReceiptModel = { receiptKind: "synced", referenceLabel: "เลขที่บิล", referenceNo: "BILL-456", billDate: "2026-12-15", customerName: "ตัวอย่าง", approvalLabel: "ไม่ต้องอนุมัติ", hasZeroPrice: false, weighItems: [], deductions: [], totalWeight: 1000, deductWeight: 0, netWeight: 1000, rubberValue: 20000, averagePrice: 20, deductionTotal: 0, netTotal: 20000, netTotalText: "สองหมื่นบาทถ้วน" };
test("both coupon tiers use net kg, current bill reference, and preserve payable", () => {
  for (const productType of ["cassava", "dried_cassava"] as const) {
    const bill = { ...model, productType }, before = JSON.stringify(bill);
    const html = renderRubberBillReceiptHtml(bill, { fscCouponHtml: renderFscCoupon(model) });
    expect(html).toContain("+1,500"); expect(html).toContain("+1,000");
    expect(html).toContain("เพิ่ม 1.50 บาท/กก. BILL-456"); expect(html).toContain("เพิ่ม 1 บาท/กก. BILL-456");
    expect(html).toContain("20,000 บาท"); expect(html).not.toContain("21,500");
    expect(html.indexOf("เอกสารครบ</h3>")).toBeLessThan(html.indexOf("ยื่นเอกสารข้อ 1–2</h3>"));
    expect(html.match(/คูปองรับเงิน/g)).toHaveLength(2);
    expect(html.match(/รับเงินที่ลานใกล้บ้าน/g)).toHaveLength(2);
    expect(html.split("สมุดเกษตรกร 1 เล่ม รวมคูปองวันเดียวกันได้ (ชั่งหลายรอบ) • รับสิทธิ์ได้ครั้งเดียว")).toHaveLength(3);
    expect(html).not.toContain("รับรางวัล / เงินโอน เตรียมเพิ่ม");
    expect(html).not.toContain("รูปบิล / ใบเสร็จขายยาง");
    expect(html).not.toContain("เลขบัญชีธนาคาร + เบอร์โทร");
    expect(html.match(/ชื่อ–นามสกุลผู้รับ/g)).toHaveLength(2); expect(html.match(/เบอร์โทร/g)).toHaveLength(2);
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
  const query = { select: () => query, eq: () => query, abortSignal: () => query, maybeSingle: async () => ({ data: options.row === undefined ? { show_fsc_coupon: false, fsc_coupon_revision: 0 } : options.row, error: options.readError ? { message: "private-read-diagnostic" } : null }) };
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route")>("src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => options.denied ? { ok: false, response: Response.json({}, { status: 403 }) } : { ok: true, supabase: { from: () => query, rpc: () => ({ abortSignal: async () => { calls++; if (options.throwRpc) throw new Error("private-transport-diagnostic"); return { data: options.receipt === undefined ? { enabled: true, revision: 1 } : options.receipt, error: options.error ? { code: options.error, message: "private-rpc-diagnostic" } : null }; } }) } } },
  });
  return { ...api, calls: () => calls };
}
const context = { params: Promise.resolve({ locationId: "fa020000-0000-4000-8000-000000000001" }) };
const request = (body: unknown) => new Request("http://localhost/", { method: "PATCH", body: JSON.stringify(body) });
for (const scenario of [
  { method: "GET", waiting: "database" },
  { method: "PATCH", waiting: "database" },
  { method: "PATCH", waiting: "body" },
] as const) for (const cancellation of ["request", "deadline"] as const) {
  test(`FSC ${scenario.method} cancels pending ${scenario.waiting} on ${cancellation}`, async () => {
    const controller = new AbortController(), deadline = new AbortController();
    type Result = { data: null; error: { code: string; message: string } };
    let finish!: (result: Result) => void;
    const database = new Promise<Result>(resolve => { finish = resolve; });
    let databaseCalls = 0, cancelledBody = false, timeoutMs = 0;
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    const result: { response: Response | null } = { response: null };
    const query = {
      select: () => query, eq: () => query, maybeSingle: () => query,
      abortSignal(signal: AbortSignal) {
        const cancel = () => finish({ data: null, error: { code: "57014", message: "private-test-timeout" } });
        if (signal.aborted) cancel(); else signal.addEventListener("abort", cancel, { once: true });
        return query;
      },
      then(resolve: (value: Result) => void) { return database.then(resolve); },
    };
    const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route")>(
      "src/app/api/lanflow/admin/locations/[locationId]/fsc-coupon/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: {
          from: () => { databaseCalls++; return query; }, rpc: () => { databaseCalls++; return query; },
        } }) },
      }, { AbortSignal: { any: AbortSignal.any.bind(AbortSignal), timeout(ms: number) { timeoutMs = ms; return deadline.signal; } } });
    const body = scenario.waiting === "body" ? new ReadableStream<Uint8Array>({
      start(value) { stream = value; value.enqueue(new TextEncoder().encode('{"enabled":')); },
      cancel() { cancelledBody = true; },
    }) : JSON.stringify({ enabled: true, revision: 0 });
    const pending = api[scenario.method](new Request("http://localhost", {
      method: scenario.method, signal: controller.signal,
      ...(scenario.method === "PATCH" ? { body, duplex: "half" } : {}),
    } as RequestInit & { duplex?: "half" }), context);
    void pending.then(response => { result.response = response; });
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      (cancellation === "request" ? controller : deadline).abort();
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(result.response?.status).toBe(503);
      expect(timeoutMs).toBe(15_000);
      if (scenario.waiting === "body") {
        expect(cancelledBody).toBe(true); expect(databaseCalls).toBe(0);
      } else expect(databaseCalls).toBe(1);
      expect(await result.response!.text()).not.toContain("private-test-timeout");
    } finally {
      try { stream?.close(); } catch { /* The route already cancelled the stream. */ }
      finish({ data: null, error: { code: "57014", message: "private-test-timeout" } });
      await pending;
    }
  });
}

test("online bootstrap carries each branch's saved coupon setting into the print context", async () => {
  const rows = [true, false].map((enabled, index) => ({ id: `branch-${index}`, name: `สาขา ${index}`, code: `B${index}`, is_active: true, show_fsc_coupon: enabled, fsc_coupon_revision: 3 }));
  expect(locationFscSettings(rows[0])).toEqual({ enabled: true, revision: 3 });
  const query = { select: () => query, eq: () => query, order: () => query, abortSignal: async () => ({ data: rows, error: null }) };
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/route")>("src/app/api/lanflow/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: "owner", role: "admin", locationIds: rows.map(row => row.id) }, supabase: { from: () => query, rpc: (name: string) => ({ abortSignal: async () => ({ data: name === "get_branch_create_confirmation_minutes" ? 60 : {}, error: null }) }) } }) },
    "@/lib/lanflow/rubber-weight-alert": { parseRubberWeightAlertConfig: () => ({}) },
  });
  const response = await api.GET(new Request("http://localhost/api/lanflow") as never);
  expect(response.status).toBe(200);
  expect((await response.json()).locations.map((location: { fscSettings?: unknown }) => location.fscSettings)).toEqual([
    { enabled: true, revision: 3 }, { enabled: false, revision: 3 },
  ]);
});
test("settings API enforces manager authorization, input limits and CAS conflict", async () => {
  const denied = route({ denied: true }); expect((await denied.PATCH(request({ enabled: true, revision: 0 }), context)).status).toBe(403); expect(denied.calls()).toBe(0);
  for (const body of [{ enabled: "true", revision: 0 }, { enabled: true, revision: -1 }, { enabled: true, revision: 0, other: 1 }]) {
    const api = route(); expect((await api.PATCH(request(body), context)).status).toBe(400); expect(api.calls()).toBe(0);
  }
  const large = route(); expect((await large.PATCH(new Request("http://localhost/", { method: "PATCH", body: " ".repeat(16385) }), context)).status).toBe(413); expect(large.calls()).toBe(0);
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
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(" ".repeat(16385))); controller.close(); } });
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
test("settings cache bounds obsolete revisions and preserves newer and foreign settings", () => {
  const data = new Map<string, string>();
  let reads = 0;
  const storage = { get length() { return data.size; }, key: (i: number) => [...data.keys()][i],
    getItem: (key: string) => { reads++; return data.get(key) ?? null; },
    setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  data.set("lanflow:fsc-coupon:other:A:1", JSON.stringify({ enabled: true, revision: 1 }));
  data.set("lanflow:fsc-coupon:owner:B:1", JSON.stringify({ enabled: true, revision: 1 }));
  const api = loadSourceModule<{ latestFscSettings: typeof latestFscSettings; rememberFscSettings: typeof rememberFscSettings }>("src/lib/rubber-bills/fsc-settings.ts", {}, { localStorage: storage });
  for (let revision = 1; revision <= 100; revision++) api.rememberFscSettings("owner", "A", { enabled: false, revision });
  expect(data.size).toBe(3);
  api.rememberFscSettings("owner", "A", { enabled: true, revision: 1 });
  expect(data.size).toBe(3);
  reads = 0;
  expect(api.latestFscSettings("owner", "A")).toEqual({ enabled: false, revision: 100 });
  expect(reads).toBe(1);
  expect(api.latestFscSettings("other", "A").enabled).toBe(true);
  expect(api.latestFscSettings("owner", "B").enabled).toBe(true);
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === "lanflow:fsc-coupon:owner:A:101") write("lanflow:fsc-coupon:owner:A:102", JSON.stringify({ enabled: true, revision: 102 }));
    write(key, value);
  };
  api.rememberFscSettings("owner", "A", { enabled: false, revision: 101 });
  expect(api.latestFscSettings("owner", "A")).toEqual({ enabled: true, revision: 102 });
  api.rememberFscSettings("owner", "A", { enabled: false, revision: 100 });
  expect(data.size).toBe(3);
  expect(api.latestFscSettings("owner", "A").revision).toBe(102);
});
test("legacy cache pruning makes room before writing but retains the latest snapshot if writing fails", () => {
  for (const failWrite of [false, true]) {
    const data = new Map<string, string>();
    for (let revision = 1; revision <= 20; revision++) data.set("lanflow:fsc-coupon:owner:A:" + revision, JSON.stringify({ enabled: false, revision }));
    const storage = { get length() { return data.size; }, key: (i: number) => [...data.keys()][i],
      getItem: (key: string) => data.get(key) ?? null, removeItem: (key: string) => { data.delete(key); },
      setItem: (key: string, value: string) => { if (failWrite || (data.size >= 2 && !data.has(key))) throw new Error("quota"); data.set(key, value); } };
    const api = loadSourceModule<{ latestFscSettings: typeof latestFscSettings; rememberFscSettings: typeof rememberFscSettings }>("src/lib/rubber-bills/fsc-settings.ts", {}, { localStorage: storage });
    api.rememberFscSettings("owner", "A", { enabled: true, revision: 21 });
    expect(api.latestFscSettings("owner", "A")).toEqual(failWrite ? { enabled: false, revision: 20 } : { enabled: true, revision: 21 });
    expect(data.size).toBe(1);
  }
});
