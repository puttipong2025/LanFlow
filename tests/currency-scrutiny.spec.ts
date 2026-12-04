import { expect, test } from "@playwright/test";
import { directPayment, exchangePayment, isCurrencyPayment, billPayment } from "@/lib/currency/payment";
import { parseKipSettings } from "@/lib/currency/settings";
import { loadSourceModule } from "./helpers/load-source-module";

const branch = "fa120000-0000-4000-8000-000000000001";
const actor = "fa120000-0000-4000-8000-000000000002";
const context = { params: Promise.resolve({ locationId: branch }) };
const bodyLimit = 1024 * 1024;
function settingsRoute(options: { row?: unknown; code?: string; denied?: boolean } = {}) {
  let calls = 0;
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: options.row, error: null }) };
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/kip-settings/route")>(
    "src/app/api/lanflow/admin/locations/[locationId]/kip-settings/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => options.denied
        ? { ok: false, response: Response.json({}, { status: 403 }) }
        : { ok: true, supabase: { from: () => query, rpc: async () => {
          calls++; return { data: { visible: true, rate: 600, revision: 2 }, error: options.code ? { code: options.code, message: "private.secret_failure" } : null };
        } } } },
    });
  return { ...api, calls: () => calls };
}

test("decimal controls keep legitimate cents, rate precision and native integers", () => {
  for (const baht of [.29, 12.34, 999999999.99]) expect(directPayment("baht", baht, 0, 600.1234).baht).toBe(baht);
  expect(directPayment("kip", 0, 600250, 600).kip).toBe(600250);
  expect(billPayment("mixed", 12.34, .29, 600.1234).baht).toBe(.29);
  expect(parseKipSettings({ visible: false, rate: 0, revision: 0 })).not.toBeNull();
});

test("over-precision native amounts cannot pass payment validation and become stuck server commands", () => {
  expect(() => directPayment("kip", 0, 1.00001, 600)).toThrow();
  expect(() => exchangePayment("to_baht", 600250.00001, 600)).toThrow();
  expect(() => directPayment("baht", 1.0000001, 0, 600)).toThrow();
  expect(() => directPayment("baht", 1, 0, 600.000000001)).toThrow();
  expect(isCurrencyPayment({ ...directPayment("kip", 0, 1, 600), kip: 1.00001, kipBeforeRounding: 1.00001 })).toBe(false);
  expect(parseKipSettings({ visible: true, rate: 600.000000001, revision: 1 })).toBeNull();
  expect(parseKipSettings({ visible: true, rate: 600, revision: 2147483648 })).toBeNull();
});

test("KIP settings GET rejects unusable enabled settings and keeps valid defaults", async () => {
  const request = new Request("http://localhost/settings");
  const valid = await settingsRoute({ row: { show_kip_ui: false, kip_exchange_rate: null, kip_ui_revision: 0 } }).GET(request, context);
  expect(valid.status).toBe(200);
  expect(await valid.json()).toEqual({ settings: { visible: false, rate: 0, revision: 0 } });
  const invalid = await settingsRoute({ row: { show_kip_ui: true, kip_exchange_rate: null, kip_ui_revision: 1 } }).GET(request, context);
  expect(invalid.status).toBe(503);
  expect(invalid.headers.get("cache-control")).toContain("no-store");
});

for (const [code, status] of [["P0002", 404], ["40001", 409], ["42501", 403], ["22023", 400], ["08006", 503]] as const) {
  test(`KIP settings database failure ${code} keeps HTTP meaning ${status}`, async () => {
    const response = await settingsRoute({ code }).PATCH(new Request("http://localhost/settings", {
      method: "PATCH", body: JSON.stringify({ visible: true, rate: 600, revision: 1 }),
    }), context);
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain("secret_failure");
  });
}

function payload() {
  return { operation: "create", clientTempId: "currency-scrutiny", expectedRevisionNo: 0,
    idempotencyKey: "create:currency-scrutiny:0", locationId: branch, recordStatus: "active",
    localBillNo: "LOCAL-1", txDate: "2026-12-04", type: "income", title: "fixture", cost: 1,
    billOption: "รายรับ", clientRecordedAt: "2026-12-04T00:00:00Z", clientCreatedAt: "2026-12-04T00:00:00Z" };
}
for (const kind of ["sync", "background", "approval"] as const) {
  const file = kind === "sync" ? "src/app/api/lanflow/income-expense/route.ts"
    : `src/app/api/lanflow/income-expense/${kind === "approval" ? "approval-requests" : "background"}/route.ts`;
  const submission = () => kind === "background" ? { ...payload(), actorUserId: actor, commandId: branch,
    contractVersion: 2, background: true, expectedServerId: actor, expectedRevisionNo: 1,
    operation: "update", idempotencyKey: "update:currency-scrutiny:1" } : payload();
  function route() {
    let calls = 0;
    const api = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>(file, {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: actor }, supabase: { rpc: async () => {
        calls++; return { data: kind === "approval" ? { status: "no_approval" } : { status: "failed", errorMessage: "fixture" }, error: null };
      } } }) },
    });
    return { ...api, calls: () => calls };
  }
  test(`${kind} rejects oversized body before reading it or invoking RPC`, async () => {
    const api = route();
    const request = new Request("http://localhost/sync", { method: "POST", body: "{}", headers: { "Content-Length": String(bodyLimit + 1) } });
    const response = await api.POST(request);
    expect(response.status).toBe(413); expect(request.bodyUsed).toBe(false); expect(api.calls()).toBe(0);
  });
  test(`${kind} bounds chunked body and cancels upstream stream`, async () => {
    const api = route(); let cancelled = false, reads = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) {
      reads++; if (reads === 5) controller.close(); else controller.enqueue(new Uint8Array(bodyLimit / 2).fill(32));
    }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
    const response = await api.POST(new Request("http://localhost/sync", { method: "POST", body: stream, duplex: "half" } as RequestInit));
    expect(response.status).toBe(413); expect(cancelled).toBe(true); expect(reads).toBe(3); expect(api.calls()).toBe(0);
  });
  test(`${kind} rejects invalid UTF-8 before replacement text reaches RPC`, async () => {
    const api = route();
    const content = Buffer.from(JSON.stringify(submission()));
    const body = Buffer.concat([content.subarray(0, content.length - 1), Buffer.from(',"title":"bad'), Buffer.from([0xff]), Buffer.from('"}')]);
    const response = await api.POST(new Request("http://localhost/sync", { method: "POST", body }));
    expect(response.status).toBe(400); expect(api.calls()).toBe(0);
  });
  test(`${kind} still accepts a valid body at the byte limit`, async () => {
    const api = route();
    const raw = JSON.stringify(submission());
    await api.POST(new Request("http://localhost/sync", { method: "POST", body: raw + " ".repeat(bodyLimit - Buffer.byteLength(raw)) }));
    expect(api.calls()).toBe(1);
  });
}
