import { test, expect } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { validSpacing } from "../src/lib/rubber-bills/receipt-spacing";
import { parseReceiptSpacing } from "../src/lib/rubber-bills/receipt-spacing-settings";

test("spacing validates bounds without coercion", () => {
  for (const n of [10, 20, 40, 50]) expect(validSpacing(n)).toBe(true);
  for (const n of [null, "", "20", 9, 51, 20.2, NaN, Infinity]) expect(validSpacing(n)).toBe(false);
  expect(parseReceiptSpacing({ spacingMm: 20, revision: -1 })).toBeNull();
  expect(parseReceiptSpacing({ spacingMm: 20, revision: 2147483648 })).toBeNull();
});

test("bootstrap remains available if the optional spacing module cannot load", async () => {
  const bootstrap = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-request")>(
    "src/lib/lanflow/bootstrap-request.ts", {
      "@/lib/auth-fetch": { assertApiResponse: async () => {}, authFetch: async () => ({
        ok: true, status: 200, json: async () => ({
          locations: [], profile: { id: "a", locationIds: [] }, receiptSpacing: { spacingMm: 20, revision: 1 },
        }),
      }) },
      "@/lib/permissions": { profileAccessKey: () => "a" },
      "@/lib/lanflow/bootstrap-cache": { invalidateBootstrapSnapshot: () => {} },
      "@/lib/rubber-bills/receipt-spacing-client": Object.defineProperty({}, "rememberReceiptSpacing", {
        get() { throw new Error("Chunk unavailable"); },
      }),
    });
  const data = await bootstrap.fetchBootstrap({ ownerId: "a", access: "a", signal: new AbortController().signal, refreshProfile: async () => true });
  expect(data.profile.id).toBe("a");
});

test("bootstrap cancellation during lazy loading cannot write to the cache", async () => {
  const controller = new AbortController();
  let writes = 0;
  const bootstrap = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-request")>(
    "src/lib/lanflow/bootstrap-request.ts", {
      "@/lib/auth-fetch": { assertApiResponse: async () => {}, authFetch: async () => ({
        ok: true, status: 200, json: async () => ({
          locations: [], profile: { id: "a", locationIds: [] }, receiptSpacing: { spacingMm: 20, revision: 1 },
        }),
      }) },
      "@/lib/permissions": { profileAccessKey: () => "a" },
      "@/lib/lanflow/bootstrap-cache": { invalidateBootstrapSnapshot: () => {} },
      "@/lib/rubber-bills/receipt-spacing-client": Object.defineProperty({}, "rememberReceiptSpacing", {
        get() { controller.abort(); return () => { writes++; }; },
      }),
    });
  let rejected = false;
  try { await bootstrap.fetchBootstrap({ ownerId: "a", access: "a", signal: controller.signal, refreshProfile: async () => true }); }
  catch { rejected = true; }
  expect(writes).toBe(0); expect(rejected).toBe(true);
});

for (const method of ["GET", "PUT"] as const) for (const cancellation of ["request", "deadline"] as const) {
test(`spacing ${method} ends its database request on ${cancellation}`, async () => {
  const controller = new AbortController(), deadline = new AbortController();
  let timeoutMs: number | null = null;
  let received: AbortSignal | null = null;
  const requireAuth = async () => ({ ok: true, supabase: { rpc: () => ({
    abortSignal(signal: AbortSignal) {
      received = signal;
      return new Promise(resolve => {
        const finish = () => resolve({ data: null, error: { code: "57014" } });
        if (signal.aborted) finish(); else signal.addEventListener("abort", finish, { once: true });
      });
    },
    then(resolve: (value: unknown) => void) { resolve({ data: { spacingMm: 40, revision: 0 }, error: null }); },
  }) } });
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/receipt-spacing/route")>(
    "src/app/api/lanflow/receipt-spacing/route.ts", {
      "@/lib/server/auth": { requireAuth, requireSystemManager: requireAuth },
    }, { AbortSignal: { any: AbortSignal.any.bind(AbortSignal), timeout(ms: number) { timeoutMs = ms; return deadline.signal; } } });
  const response = api[method](new Request("http://localhost", { signal: controller.signal, method,
    ...(method === "PUT" ? { body: JSON.stringify({ spacingMm: 20, revision: 0 }) } : {}),
  }));
  await new Promise<void>(resolve => setImmediate(resolve));
  (cancellation === "request" ? controller : deadline).abort();
  expect((await response).status).toBe(503);
  expect(received).not.toBeNull();
  expect(timeoutMs).toBe(15_000);
});
}
test("spacing API checks permissions, errors and invalid payloads before RPC", async () => {
  let permitted = false, calls = 0, rpcError: { code: string } | null = null;
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/receipt-spacing/route")>(
    "src/app/api/lanflow/receipt-spacing/route.ts", { "@/lib/server/auth": {
      requireAuth: async () => ({ ok: true, supabase: { rpc: () => ({ abortSignal: async () => ({ data: { spacingMm: 40, revision: 0 }, error: null }) }) } }),
      requireSystemManager: async () => permitted ? { ok: true, supabase: { rpc: () => ({ abortSignal: async () => {
        calls++; return { data: { spacingMm: 20, revision: 1 }, error: rpcError };
      } }) } } : { ok: false, response: new Response(null, { status: 403 }) },
    } });
  const put = (body: unknown) => api.PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify(body) }));
  expect((await put({ spacingMm: 20, revision: 0 })).status).toBe(403);
  permitted = true;
  for (const spacingMm of [9, 51, 10.5, "", null, "20"]) expect((await put({ spacingMm, revision: 0 })).status).toBe(400);
  expect(calls).toBe(0);
  expect(await (await put({ spacingMm: 20, revision: 0 })).json()).toEqual({ settings: { spacingMm: 20, revision: 1 } });
  rpcError = { code: "40001" }; expect((await put({ spacingMm: 20, revision: 0 })).status).toBe(409);
  expect((await api.GET(new Request("http://localhost"))).headers.get("Cache-Control")).toContain("no-store");
});

for (const cancellation of ["request", "deadline"] as const) {
test(`spacing PUT stops an unfinished request body on ${cancellation}`, async () => {
  const controller = new AbortController(), deadline = new AbortController();
  let stream!: ReadableStreamDefaultController<Uint8Array>, cancelled = false, calls = 0;
  const body = new ReadableStream<Uint8Array>({
    start(value) { stream = value; value.enqueue(new TextEncoder().encode('{"spacingMm":')); },
    cancel() { cancelled = true; },
  });
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/receipt-spacing/route")>(
    "src/app/api/lanflow/receipt-spacing/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { rpc: () => {
        calls++; return { abortSignal: async () => ({ data: { spacingMm: 20, revision: 1 }, error: null }) };
      } } }) },
    }, { AbortSignal: { any: AbortSignal.any.bind(AbortSignal), timeout: () => deadline.signal } });
  const request = new Request("http://localhost", {
    method: "PUT", signal: controller.signal, body, duplex: "half",
  } as RequestInit & { duplex: "half" });
  const pending = api.PUT(request);
  let response: Response | null = null;
  void pending.then(value => { response = value; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    (cancellation === "request" ? controller : deadline).abort();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(response).not.toBeNull();
    expect((response as unknown as Response).status).toBe(503);
    expect(cancelled).toBe(true);
    expect(calls).toBe(0);
  } finally {
    try { stream.close(); } catch { /* Already cancelled by the route. */ }
    await pending;
  }
});
}
test("print cache survives failure, rejects older responses and respects cancellation", async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k: string) => entries.get(k) ?? null, setItem: (k: string, v: string) => entries.set(k, v),
  } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  let fail = false, value = { spacingMm: 20, revision: 2 };
  const client = loadSourceModule<typeof import("../src/lib/rubber-bills/receipt-spacing-client")>(
    "src/lib/rubber-bills/receipt-spacing-client.ts", { "@/lib/auth-fetch": { authFetch: async () => {
      if (fail) throw new Error("offline");
      return { ok: true, json: async () => ({ settings: value }) };
    } } }, { localStorage: globalThis.localStorage, navigator: { onLine: true } });
  try {
    const signal = new AbortController().signal;
    entries.set("lanflow:receipt-spacing:a", JSON.stringify({ spacingMm: 50, revision: 2147483648 }));
    expect(await client.receiptSpacingForPrint("a", signal)).toBe(20);
    value = { spacingMm: 40, revision: 1 };
    expect(await client.receiptSpacingForPrint("a", signal)).toBe(20);
    fail = true;
    expect(await client.receiptSpacingForPrint("a", signal)).toBe(20);
    expect(await client.receiptSpacingForPrint("b", signal)).toBe(40);
    let aborted = false;
    try { await client.receiptSpacingForPrint("a", AbortSignal.abort()); } catch { aborted = true; }
    expect(aborted).toBe(true);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage); else Reflect.deleteProperty(globalThis, "localStorage");
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator); else Reflect.deleteProperty(globalThis, "navigator");
  }
});
