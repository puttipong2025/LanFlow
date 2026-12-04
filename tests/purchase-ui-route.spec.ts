import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "fa020000-0000-4000-8000-000000000001";
const params = { params: Promise.resolve({ locationId: id }) };
function route(options: { denied?: boolean; error?: string; receipt?: unknown; row?: unknown; readError?: string } = {}) {
  let calls = 0;
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: options.row, error: options.readError ? { message: options.readError } : null }) };
  const module = loadSourceModule<typeof import("../src/app/api/lanflow/admin/locations/[locationId]/purchase-ui/route")>("src/app/api/lanflow/admin/locations/[locationId]/purchase-ui/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => options.denied ? { ok: false, response: Response.json({}, { status: 403 }) }
      : { ok: true, supabase: { from: () => query, rpc: async () => { calls++; return { data: options.receipt ?? { rubber: false, cassava: true, revision: 1 }, error: options.error ? { code: options.error } : null }; } } } },
  });
  return { ...module, calls: () => calls };
}
const request = (body: unknown) => new Request("http://localhost/", { method: "PATCH", body: JSON.stringify(body) });

test("GET settings validates branch data and safely handles missing rows and upstream failures", async () => {
  const request = new Request("http://localhost/");
  const api = route({ row: { show_rubber_ui: false, show_cassava_ui: true, purchase_ui_revision: 3 } });
  const response = await api.GET(request, params);
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ purchaseUi: { rubber: false, cassava: true, revision: 3 } });
  expect(api.calls()).toBe(0);
  expect((await route({ row: null }).GET(request, params)).status).toBe(404);
  for (const options of [{ row: { show_rubber_ui: null } }, { readError: "private.location_internal does not exist" }]) {
    const failed = await route(options).GET(request, params);
    expect(failed.status).toBe(503); expect(await failed.text()).not.toContain("location_internal");
  }
});

test("route preserves false and returns no-store server receipt", async () => {
  const api = route(); const response = await api.PATCH(request({ rubber: false, cassava: true, revision: 0 }), params);
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
  expect((await response.json()).purchaseUi.rubber).toBe(false); expect(api.calls()).toBe(1);
});
test("malformed input or missing permission never reaches the RPC", async () => {
  for (const body of [null, {}, { rubber: false, cassava: true, revision: -1 }, { rubber: false, cassava: true, revision: 0, isActive: false }]) {
    const api = route(); expect((await api.PATCH(request(body), params)).status).toBe(400); expect(api.calls()).toBe(0);
  }
  const api = route({ denied: true }); expect((await api.PATCH(request({}), params)).status).toBe(403); expect(api.calls()).toBe(0);
});
test("database conflict, revocation and missing branch map to explicit safe failures", async () => {
  for (const [error, status] of [["40001", 409], ["42501", 403], ["P0002", 404], ["22023", 400], ["unknown", 500]] as const) {
    expect((await route({ error }).PATCH(request({ rubber: false, cassava: true, revision: 0 }), params)).status).toBe(status);
  }
  expect((await route({ receipt: {} }).PATCH(request({ rubber: false, cassava: true, revision: 0 }), params)).status).toBe(503);
});

test("settings route bounds valid JSON before parsing or reaching the RPC", async () => {
  const payload = JSON.stringify({ rubber: false, cassava: true, revision: 0 });
  const body = payload + " ".repeat(4096);
  const api = route();
  const response = await api.PATCH(new Request("http://localhost/", { method: "PATCH", body,
    headers: { "Content-Length": String(Buffer.byteLength(body)) } }), params);
  expect(response.status).toBe(413);
  expect(api.calls()).toBe(0);
});

test("chunked settings JSON has the same byte limit without Content-Length", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ rubber: false, cassava: true, revision: 0 }) + " ".repeat(4096));
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(bytes.subarray(0, 100)); controller.enqueue(bytes.subarray(100)); controller.close();
  } });
  const api = route();
  const input = new Request("http://localhost/", { method: "PATCH", body, duplex: "half" } as RequestInit);
  expect((await api.PATCH(input, params)).status).toBe(413);
  expect(api.calls()).toBe(0);
});

test("invalid UTF-8 cannot disappear inside an overwritten JSON property", async () => {
  const body = Buffer.concat([Buffer.from('{"rubber":"'), Buffer.from([0xff]),
    Buffer.from('","rubber":false,"cassava":true,"revision":0}')]);
  const api = route();
  expect((await api.PATCH(new Request("http://localhost/", { method: "PATCH", body }), params)).status).toBe(400);
  expect(api.calls()).toBe(0);
});

test("valid settings at the byte boundary keep normal save behavior", async () => {
  const payload = JSON.stringify({ rubber: false, cassava: true, revision: 0 });
  const api = route();
  expect((await api.PATCH(new Request("http://localhost/", { method: "PATCH", body: payload.padEnd(4096, " ") }), params)).status).toBe(200);
  expect(api.calls()).toBe(1);
});
