import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { DEFAULT_FSC_NOTICE } from "../src/lib/rubber-bills/fsc-purchase";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const owner = "ae000000-0000-4000-8000-000000000001";
const branch = "ae000000-0000-4000-8000-000000000002";
const commandId = "ae000000-0000-4000-8000-000000000003";
const payload = { contractVersion: 2, centralQueue: true, actorUserId: owner, commandId, idempotencyKey: commandId,
  locationId: branch, clientTempId: "local", operation: "create", expectedCommandGeneration: 0, expectedQueueVersion: 0, expectedRevisionNo: 0 };
const accepted = { commandId, actorUserId: owner, locationId: branch, clientTempId: "local", action: "create", state: "queued",
  acceptedAt: "2026-10-28T00:00:00Z", version: 1, attempts: 0, nextAttemptAt: "2026-10-28T00:00:00Z",
  errorCode: null, result: null, completedAt: null, canRetire: false };
type Routes = typeof import("../src/app/api/lanflow/rubber-bills/queue/route");
function route(data: unknown, error: unknown = null, authOk = true,
  immediate: () => Promise<boolean> = async () => false, refreshed: unknown = data,
  file = "src/app/api/lanflow/rubber-bills/queue/route.ts") {
  let calls = 0; const names: string[] = []; const args: unknown[] = [];
  const tasks: Array<() => Promise<void>> = [], drained: string[] = [];
  const handlers = loadSourceModule<Routes>(file, {
    "next/server": { NextResponse, after: (task: () => Promise<void>) => tasks.push(task) },
    "@/lib/server/rubber-queue-immediate": { processRubberQueueImmediately: immediate,
      drainRubberQueueAfterUnlock: async (location: string) => { drained.push(location); } },
    "@/lib/server/auth": { requireAuth: async () => authOk ? { ok: true, auth: { sub: owner },
      supabase: { rpc: async (name: string, params: unknown) => { names.push(name); args.push(params); calls++; return { data: calls === 1 ? data : typeof refreshed === 'function' ? await refreshed() : refreshed, error, status: error ? 400 : 200 }; } } } : { ok: false, response: Response.json({}, { status: 401 }) } },
  });
  return { ...handlers, calls: () => calls, names, args, tasks, drained };
}

test("an attempt that processes an older job schedules a bounded drain for the accepted branch", async () => {
  const source = process.env.PURCHASE_QUEUE_ROUTE_CONTROL ?? "src/app/api/lanflow/rubber-bills/queue/route.ts";
  const api = route(accepted, null, true, async () => true, accepted, source);
  expect((await api.POST(post(payload))).status).toBe(202);
  expect(api.tasks).toHaveLength(1);
  expect(api.drained).toEqual([]);
  await api.tasks[0]();
  expect(api.drained).toEqual([branch]);
});
const post = (value: unknown) => new Request("https://example.test/api/lanflow/rubber-bills/queue", {
  method: "POST", body: JSON.stringify(value), headers: { "Content-Type": "application/json" },
});

for (const productType of [undefined, "cassava", "dried_cassava"]) {
  test(`ordinary permission rejection recovers receipts and binds a conclusive absence (${productType ?? "rubber"})`, async () => {
    test.setTimeout(180_000);
    for (const operation of ["create", "update", "delete"]) for (const numbered of [false, true]) {
      const command = { ...payload, productType, operation, expectedRevisionNo: operation === "create" ? 0 : 1, ...(numbered ? {
        billNumbering: { version: 1, issuerId: owner, date: "2026-12-24", sequence: 1 },
      } : {}) };
      for (const message of ["PURCHASE_CORRECTION_FORBIDDEN", "PURCHASE_CORRECTION_FORBIDDEN: private detail", "FORBIDDEN"]) {
        const receipt = { ...accepted, productType, action: operation };
        for (const previous of [null, receipt, { ...receipt, actorUserId: branch },
          { ...receipt, locationId: owner }, { ...receipt, action: "cancel" }, { ...receipt, commandId: owner },
          { ...receipt, clientTempId: "other" }, { ...receipt, productType: productType ? undefined : "cassava" },
          "unavailable", 204, 404]) {
          const names: string[] = [];
          const api = loadSourceModule<Routes>("src/app/api/lanflow/rubber-bills/queue/route.ts", {
            "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase: {
              rpc: async (name: string) => {
                names.push(name);
                return name.startsWith("submit_") ? { error: { code: "P0001", message }, status: 400 }
                  : previous === "unavailable" ? { error: { message: "timeout" } }
                  : { data: typeof previous === "number" ? null : previous, error: null,
                    status: typeof previous === "number" ? previous : 200 };
              },
            } }) },
            "@/lib/server/rubber-queue-immediate": {},
          });
          const request = post(command);
          if (productType) request.headers.set("X-LanFlow-Product", productType);
          const response = await api.POST(request);
          expect(names).toEqual([numbered ? "submit_numbered_rubber_queue" : "submit_rubber_queue", "get_rubber_queue"]);
          if (previous === null) {
            expect(response.status).toBe(403);
            expect(await response.json()).toEqual({ status: "failed", errorCode: "PURCHASE_CORRECTION_FORBIDDEN",
              commandId, clientTempId: "local", operation, actorUserId: owner, locationId: branch,
              productType: productType ?? "rubber", errorMessage: "ไม่มีสิทธิ์ส่งคำสั่งบิลนี้ กรุณาตรวจสิทธิ์แล้วลองใหม่" });
          } else if (previous === receipt) {
            expect(response.status).toBe(202);
            expect(await response.json()).toEqual(receipt);
          } else expect(response.status).toBe(503);
        }
      }
    }
  });
}

test("ordinary permission rejection requires PostgreSQL P0001/400, not matching error text", async () => {
  for (const status of [400, 401, 403, 500, 502, 503]) for (const code of ["P0001", "42501", undefined]) {
    let lookups = 0;
    const api = loadSourceModule<Routes>("src/app/api/lanflow/rubber-bills/queue/route.ts", {
      "@/lib/server/rubber-queue-immediate": {},
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase: {
        rpc: async (name: string) => name.startsWith("submit_")
          ? { error: { code, message: "PURCHASE_CORRECTION_FORBIDDEN" }, status }
          : (lookups++, { data: null, error: null, status: 200 }),
      } }) },
    });
    const response = await api.POST(post(payload));
    expect(response.status).toBe(status === 400 && code === "P0001" ? 403 : 503);
    expect(lookups).toBe(status === 400 && code === "P0001" ? 1 : 0);
  }
});

for (const [label, file] of [
  ["central queue", "src/app/api/lanflow/rubber-bills/queue/route.ts"],
  ["direct sync", "src/app/api/lanflow/rubber-bills/route.ts"],
] as const) {
  test(`${label} stops an invalid marked kip payment before issuing an RPC`, async () => {
    const api = route(accepted, null, true, async () => false, accepted, file);
    const payment = { kind: "bill", mode: "kip", rate: 700, rateRevision: 1, baht: 0,
      kip: 3500000, kipBeforeRounding: 3499300, roundingDifference: 700, kipRoundingStep: 5000 };
    for (const patch of [
      { kip: 3499500, roundingDifference: 200 },
      { kip: 3495000, roundingDifference: -4300 },
      { kipBeforeRounding: 3499200, roundingDifference: 800 },
      { rateRevision: undefined },
    ]) {
      const response = await api.POST(post({ ...payload, netTotal: 4999, currencyPayment: { ...payment, ...patch } }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ status: "failed", errorCode: "PURCHASE_PAYMENT_REJECTED",
        commandId, clientTempId: "local", operation: "create" });
    }
    expect(api.calls()).toBe(0);
  });
}

test("the queue admits both current and legacy kip payments with their original amounts", async () => {
  for (const [kip, step] of [[3500000, 5000], [3499500, undefined]] as const) {
    const api = route(accepted);
    const currencyPayment = { kind: "bill", mode: "kip", rate: 700, rateRevision: 1, baht: 0,
      kip, kipBeforeRounding: 3499300, roundingDifference: kip - 3499300,
      ...(step === undefined ? {} : { kipRoundingStep: step }) };
    expect((await api.POST(post({ ...payload, netTotal: 4999, currencyPayment }))).status).toBe(202);
    expect(api.args).toEqual([{ payload: expect.objectContaining({ currencyPayment }) }]);
  }
});

for (const [reason, status] of [["FSC_SETTINGS_CHANGED", 409], ["FSC_SNAPSHOT_IMMUTABLE", 409], ["FSC_PRICE_INVALID", 400], ["FSC_DOCUMENTS_INVALID", 400], ["FSC_FORBIDDEN", 403]] as const) {
  test(`FSC admission rejection ${reason} identifies a permanent business failure`, async () => {
    const response = await route(null, { code: "P0001", message: reason }).POST(post(payload));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ errorCode: "FSC_REJECTED", commandId, clientTempId: "local", operation: "create" });
  });
}
test("malformed FSC metadata is rejected before admission with its command identity", async () => {
  const handler = route(accepted);
  const response = await handler.POST(post({ ...payload, purchaseFsc: { kind: "fsc", documents: [1] } }));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ errorCode: "FSC_REJECTED", commandId });
  expect(handler.calls()).toBe(0);
});

test("both bill routes reject PostgreSQL-incompatible FSC notices before RPC", async () => {
  for (const text of ["bad\u0000", "bad\ud800", "bad\udfff"]) {
    const purchaseFsc = { kind: "fsc", documents: [1, 2], sixCuts: true, basePrice: 20, rate: 1.5, price: 21.5,
      settingsRevision: 1, notice: { ...DEFAULT_FSC_NOTICE, headline: text } };
    const handler = route(null, { code: "22P05", message: "unsupported Unicode escape sequence" });
    const response = await handler.POST(post({ ...payload, purchaseFsc }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ errorCode: "FSC_REJECTED", commandId });
    expect(handler.calls()).toBe(0);
    let calls = 0;
    const legacy = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/route")>("src/app/api/lanflow/rubber-bills/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { rpc: async () => {
        calls++; return { data: null, error: { code: "22P05", message: "unsupported Unicode escape sequence" } };
      } } }) },
    });
    expect((await legacy.POST(post({ ...payload, centralQueue: undefined, contractVersion: undefined, purchaseFsc }))).status).toBe(400);
    expect(calls).toBe(0);
  }
});
test("a legacy null FSC snapshot has the same admission behavior as an absent snapshot", async () => {
  const handler = route(accepted);
  const response = await handler.POST(post({ ...payload, purchaseFsc: null }));
  expect(response.status).toBe(202); expect(handler.calls()).toBe(1);
  const persisted = { select: () => persisted, eq: () => persisted, maybeSingle: async () => ({ data: { id: branch }, error: null }) };
  const legacy = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/route")>("src/app/api/lanflow/rubber-bills/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { from: () => persisted, rpc: async () => ({
      data: { status: "synced", id: branch, revisionNo: 1, serverBillNo: "LEGACY-NULL", serverReceivedAt: "2026-12-17T00:00:00Z" }, error: null,
    }) } }) },
  });
  const oldPayload = { ...payload, centralQueue: undefined, contractVersion: undefined, purchaseFsc: null };
  expect((await legacy.POST(post(oldPayload))).status).toBe(200);
});
test("unknown FSC-like failures remain retryable and actor checks precede FSC validation", async () => {
  expect((await route(null, { message: "FSC_BACKEND_UNAVAILABLE" }).POST(post(payload))).status).toBe(503);
  const handler = route(accepted);
  const response = await handler.POST(post({ ...payload, actorUserId: branch, purchaseFsc: null }));
  expect(response.status).toBe(403); expect((await response.json()).errorCode).toBeUndefined();
  expect(handler.calls()).toBe(0);
});

test("queue reads, drafts and retry responses reject the other product", async () => {
  for (const product of ["rubber", "cassava"] as const) {
    const other = product === "rubber" ? "cassava" : undefined;
    const headers: HeadersInit = product === "cassava" ? { "X-Lanflow-Product": "cassava" } : {};
    const url = `https://example.test/api/lanflow/rubber-bills/queue?locationId=${branch}`;
    const wrong = { ...accepted, productType: other };
    expect((await route(wrong).GET(new Request(`${url}&commandId=${commandId}`, { headers }))).status).toBe(503);
    const draft = { commandId, locationId: branch, clientTempId: "local", actorUserId: owner,
      payload: { ...payload, productType: other } };
    expect((await route(draft).GET(new Request(`${url}&draftCommandId=${commandId}`, { headers }))).status).toBe(503);
    expect((await route({ ...wrong, version: 2 }).PATCH(new Request(url, {
      method: "PATCH", headers, body: JSON.stringify({ commandId, version: 1, action: "retry" }),
    }))).status).toBe(503);
    const correct = { ...accepted, productType: product === "cassava" ? product : undefined };
    expect((await route(correct).GET(new Request(`${url}&commandId=${commandId}`, { headers }))).status).toBe(200);
  }
});

test("queue pages and admission acknowledgements bind their product", async () => {
  for (const product of ["rubber", "cassava"] as const) {
    const headers: HeadersInit = product === "cassava" ? { "X-Lanflow-Product": "cassava" } : {};
    const correct = { ...accepted, ...(product === "cassava" ? { productType: product } : {}) };
    const wrong = { ...accepted, ...(product === "rubber" ? { productType: "cassava" } : {}) };
    const page = (rows: unknown[], notices: unknown[] = []) => ({ rows, notices, counts: { pending: 1, attention: 0 } });
    const request = () => new Request(`https://example.test?locationId=${branch}`, { headers });
    expect((await route(page([correct])).GET(request())).status).toBe(200);
    expect((await route(page([wrong])).GET(request())).status).toBe(503);
    const notice = { ...wrong, state: "done", completedAt: accepted.acceptedAt,
      result: { status: "discarded", commandId, clientTempId: "local", operation: "create" } };
    expect((await route(page([], [notice])).GET(request())).status).toBe(503);
    const summary = await route(page([correct], [notice])).GET(new Request(
      `https://example.test?locationId=${branch}&includeNotices=false`, { headers },
    ));
    expect.soft(summary.status).toBe(200);
    expect.soft(await summary.json()).toEqual({ rows: [correct], counts: { pending: 1, attention: 0 } });
    const submit = () => new Request("https://example.test", { method: "POST", headers,
      body: JSON.stringify({ ...payload, ...(product === "cassava" ? { productType: product } : {}) }) });
    expect((await route(wrong).POST(submit())).status).toBe(503);
    const response = await route(correct, null, true, async () => true, wrong).POST(submit());
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual(correct);
  }
});

for (const queueAction of ["approve", "cancel"]) test(`permission rejection checks earlier admission before ending ${queueAction}`, async () => {
  const manager = { ...payload, operation: "update", queueAction, targetRequestId: owner, clientTempId: `request:${owner}` };
  const receipt = { ...accepted, action: queueAction, clientTempId: manager.clientTempId };
  for (const message of ["PURCHASE_CORRECTION_FORBIDDEN", "FORBIDDEN", "FORBIDDEN: สิทธิ์สาขาเปลี่ยนแล้ว"]) {
    for (const previous of [null, receipt, { ...receipt, actorUserId: branch }, "unavailable"]) {
      const api = loadSourceModule<Routes>("src/app/api/lanflow/rubber-bills/queue/route.ts", {
        "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase: {
          rpc: async (name: string) => name === "submit_rubber_queue"
            ? { error: { code: "P0001", message }, status: 400 }
            : previous === "unavailable" ? { error: { message: "timeout" } } : { data: previous, error: null, status: 200 },
        } }) },
        "@/lib/server/rubber-queue-immediate": {},
      });
      const response = await api.POST(post(manager));
      if (previous === null) {
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ commandId, queueAction, clientTempId: manager.clientTempId,
          targetRequestId: owner, errorCode: "APPROVAL_FORBIDDEN" });
      } else if (previous === receipt) {
        expect(response.status).toBe(202);
        expect(await response.json()).toEqual(receipt);
      } else expect(response.status).toBe(503);
    }
  }
});

test("permission rejection requires a conclusive receipt lookup before releasing local work", async () => {
  const manager = { ...payload, operation: "update", queueAction: "approve", targetRequestId: owner, clientTempId: `request:${owner}` };
  for (const status of [200, 404, 204, "empty", "blank"]) {
    const { createSupabaseServerTransport } = loadSourceModule<typeof import("../src/lib/supabase/server-fetch")>(
      "src/lib/supabase/server-fetch.ts", {}, {
        fetch: async (url: string) => {
          if (String(url).endsWith("/submit_rubber_queue")) return Response.json({ code: "P0001", message: "FORBIDDEN" }, { status: 400 });
          if (status === "empty" || status === "blank") return new Response(status === "empty" ? null : "");
          return status === 200 ? Response.json(null) : new Response(null, { status: Number(status) });
        },
      });
    const supabase = createClient("http://127.0.0.1:54321", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: createSupabaseServerTransport().fetch },
    });
    const api = loadSourceModule<Routes>("src/app/api/lanflow/rubber-bills/queue/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase }) },
      "@/lib/server/rubber-queue-immediate": {},
    });
    const response = await api.POST(post(manager));
    expect(response.status).toBe(status === 200 ? 403 : 503);
    const lookup = await api.GET(new Request(`http://local/?locationId=${branch}&commandId=${commandId}`));
    expect(lookup.status).toBe(status === 200 ? 404 : 503);
  }
});

for (const message of ["REQUEST_CHANGED", "APPROVAL_PRICE_LIMIT_EXCEEDED: price changed", "APPROVAL_PRICE_LIMIT_EXCEEDED: ยังไม่ตั้งราคากลาง"]) {
  test(`only a database rejection can close an approval on ${message}`, async () => {
    const manager = { ...payload, operation: "update", queueAction: "approve", targetRequestId: owner, clientTempId: `request:${owner}` };
    for (const kind of ["database", "text", "gateway", "unknown"]) {
      const supabase = createClient("http://127.0.0.1:54321", "test-key", {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: async () => kind === "database" ? Response.json({ code: "P0001", message, details: message.endsWith("ยังไม่ตั้งราคากลาง") ? "NOT_READY" : null }, { status: 400 })
          : kind === "text" ? new Response(message)
          : kind === "gateway" ? Response.json({ code: "P0001", message }, { status: 502 })
          : Response.json({ message }, { status: 400 }) },
      });
      const api = loadSourceModule<Routes>("src/app/api/lanflow/rubber-bills/queue/route.ts", {
        "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase }) },
        "@/lib/server/rubber-queue-immediate": {},
      });
      const response = await api.POST(post(manager));
      if (kind === "database") {
        expect(response.status).toBe(message === "REQUEST_CHANGED" ? 409 : 403);
        if (message.endsWith("ยังไม่ตั้งราคากลาง")) expect(await response.json()).toMatchObject({
          commandId, clientTempId: manager.clientTempId, queueAction: "approve", targetRequestId: owner,
          errorCode: "APPROVAL_PRICE_LIMIT_EXCEEDED", reason: "NOT_READY", errorMessage: "ยังไม่ตั้งราคากลาง",
        });
      }
      else {
        expect(response.status).toBe(503);
        expect(await response.json()).not.toHaveProperty("commandId");
      }
    }
  });
}

test("bearer-authenticated receipt lookups distinguish valid JSON from missing bytes", async () => {
  let empty = false;
  const { createSupabaseRequestClient } = loadSourceModule<typeof import("../src/lib/supabase/server")>(
    "src/lib/supabase/server.ts", {
      "@/lib/supabase/config": { getSupabaseUrl: () => "http://127.0.0.1:54321", getSupabasePublishableKey: () => "test-key" },
    }, { fetch: async () => empty ? new Response("") : Response.json(accepted) });
  const request = new Request(`http://local/?locationId=${branch}&commandId=${commandId}`, { headers: { Authorization: "Bearer test-token" } });
  const supabase = await createSupabaseRequestClient(request);
  const api = loadSourceModule<Routes>("src/app/api/lanflow/rubber-bills/queue/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase }) },
    "@/lib/server/rubber-queue-immediate": {},
  });
  expect(await (await api.GET(request)).json()).toEqual(accepted);
  empty = true;
  expect((await api.GET(request)).status).toBe(503);
});

test("a changed manager request returns an identity-bound admission rejection", async () => {
  const manager = { ...payload, operation: "update", queueAction: "approve",
    targetRequestId: owner, clientTempId: `request:${owner}` };
  const response = await route(null, { code: "P0001", message: "REQUEST_CHANGED" }).POST(post(manager));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    errorCode: "REQUEST_CHANGED", commandId, clientTempId: manager.clientTempId,
    queueAction: "approve", targetRequestId: owner,
  });
});

test("manager admission sends a canonical request UUID and receipt namespace to PostgreSQL", async () => {
  const targetRequestId = owner.toUpperCase();
  const manager = { ...payload, operation: "update", queueAction: "approve",
    targetRequestId, clientTempId: `request:${targetRequestId}` };
  const handlers = route({ ...accepted, action: "approve", clientTempId: `request:${owner}` });
  const response = await handlers.POST(post(manager));
  expect(response.status).toBe(202);
  expect(handlers.args[0]).toEqual({ payload: expect.objectContaining({ targetRequestId: owner, clientTempId: `request:${owner}` }) });
});

test("numbering validation rejection identifies the unchanged command instead of masquerading as an outage", async () => {
  const numbered = { ...payload, localBillNo: "2610310001-D01", billNumbering: { version: 1, issuerId: branch, date: "2026-10-31", sequence: 1 } };
  const response = await route(null, { message: "INVALID_BILL_NUMBER" }).POST(post(numbered));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ errorCode: "NUMBERING_REJECTED", commandId, clientTempId: "local", operation: "create" });
});
for (const metadata of [null, false, { version: 1, issuerId: "bad", date: "2026-10-31", sequence: 1 }]) {
  test(`malformed numbering is a bound permanent rejection before RPC: ${JSON.stringify(metadata)}`, async () => {
    const h = route(accepted);
    const response = await h.POST(post({ ...payload, billNumbering: metadata }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ errorCode: "NUMBERING_REJECTED", commandId, clientTempId: "local", operation: "create" });
    expect(h.calls()).toBe(0);
  });
}
test("malformed numbering cannot bind a failure to another actor or an invalid command envelope", async () => {
  for (const change of [{ actorUserId: branch }, { commandId: "invalid" }]) {
    const h = route(accepted), response = await h.POST(post({ ...payload, ...change, billNumbering: null }));
    expect([400, 403]).toContain(response.status);
    expect((await response.json()).errorCode).toBeUndefined(); expect(h.calls()).toBe(0);
  }
});

test("a missing numbered backend cannot silently allocate a legacy bill number", async () => {
  const numbered = { ...payload, localBillNo: "2610310001-D01", billNumbering: { version: 1, issuerId: branch, date: "2026-10-31", sequence: 1 } };
  const handlers = route(null, { code: "PGRST202", message: "Function not found" });
  expect((await handlers.POST(post(numbered))).status).toBe(503);
  expect(handlers.names).toEqual(["submit_numbered_rubber_queue"]);
});

test("GET accepts UUID case variations without losing a valid admitted receipt", async () => {
  const handlers = route(accepted);
  const response = await handlers.GET(new Request(`https://example.test/api/lanflow/rubber-bills/queue?locationId=${branch.toUpperCase()}&commandId=${commandId.toUpperCase()}`));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(accepted);
  expect(handlers.calls()).toBe(1);
});

test("admission and queue reads accept PostgreSQL's character-limited Unicode references", async () => {
  const reference = "📋".repeat(128);
  const row = { ...accepted, reference };
  expect((await route(row).POST(post({ ...payload, localBillNo: reference }))).status).toBe(202);
  const url = `https://example.test?locationId=${branch}`;
  expect((await route(row).GET(new Request(`${url}&commandId=${commandId}`))).status).toBe(200);
  const feed = { rows: [row], counts: { pending: 1, attention: 0 } };
  expect((await route(feed).GET(new Request(url))).status).toBe(200);
  expect((await route({ ...feed, rows: [{ ...row, reference: `${reference}ก` }] }).GET(new Request(url))).status).toBe(503);
});

test("queue submission and receipts use the database's client ID character limit", async () => {
  const clientTempId = "📋".repeat(512);
  const handlers = route({ ...accepted, clientTempId });
  expect((await handlers.POST(post({ ...payload, clientTempId }))).status).toBe(202);
  expect((await handlers.POST(post({ ...payload, clientTempId: `${clientTempId}ก` }))).status).toBe(400);
  expect(handlers.calls()).toBe(1);
});

test("POST accepts equivalent UUID casing without reporting an already committed admission as unavailable", async () => {
  for (const changed of [{ commandId: commandId.toUpperCase(), idempotencyKey: commandId.toUpperCase() },
    { actorUserId: owner.toUpperCase(), locationId: branch.toUpperCase() }]) {
    const handlers = route(accepted);
    const response = await handlers.POST(post({ ...payload, ...changed }));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual(accepted);
    expect(handlers.calls()).toBe(1);
    expect(handlers.args[0]).toEqual({ payload: expect.objectContaining({ commandId, idempotencyKey: commandId }) });
  }
});

test("PATCH accepts a canonical receipt for a differently cased UUID", async () => {
  const response = await route({ ...accepted, version: 2 }).PATCH(new Request("https://example.test", {
    method: "PATCH", body: JSON.stringify({ commandId: commandId.toUpperCase(), version: 1, action: "retry" }),
  }));
  expect(response.status).toBe(200);
});

test("PATCH only acknowledges the next version and state for the requested action", async () => {
  const mutate = (row: unknown, action: "retry" | "retire") => route(row).PATCH(new Request("https://example.test", {
    method: "PATCH", body: JSON.stringify({ commandId, version: 1, action }),
  }));
  const queued = { ...accepted, version: 2 };
  const retired = {
    ...queued, state: "done", errorCode: "ACCOUNT_CLOSED", completedAt: accepted.acceptedAt,
    result: { status: "discarded", operation: accepted.action, clientTempId: accepted.clientTempId, commandId },
  };
  expect((await mutate(queued, "retry")).status).toBe(200);
  expect((await mutate(retired, "retire")).status).toBe(200);
  expect((await mutate(accepted, "retry")).status).toBe(503);
  expect((await mutate(retired, "retry")).status).toBe(503);
  expect((await mutate(queued, "retire")).status).toBe(503);
});

test("GET rejects ambiguous command selectors and a cursor ID without its timestamp", async () => {
  for (const query of [`commandId=${commandId}&draftCommandId=${owner}`, `beforeId=${commandId}`]) {
    const handlers = route(accepted);
    const response = await handlers.GET(new Request(`https://example.test?locationId=${branch}&${query}`));
    expect(response.status).toBe(400);
    expect(handlers.calls()).toBe(0);
  }
});

test("queue search preserves full Unicode characters and rejects NUL before RPC", async () => {
  const data = { rows: [], counts: { pending: 0, attention: 0 } };
  const request = (search: string) => new Request(`https://example.test?${new URLSearchParams({ locationId: branch, search })}`);
  const valid = route(data);
  const atLimit = "ก".repeat(511) + "📋";
  expect((await valid.GET(request(atLimit + "x"))).status).toBe(200);
  expect(valid.args).toEqual([expect.objectContaining({ p_search: atLimit })]);
  const invalid = route(data);
  expect((await invalid.GET(request("ก\u0000"))).status).toBe(400);
  expect(invalid.calls()).toBe(0);
});

test("draft lookup binds the editable payload to the selected queue entry", async () => {
  const clientTempId = "local-draft";
  const draft = {
    commandId, actorUserId: owner, locationId: branch, clientTempId,
    payload: { commandId, locationId: branch, clientTempId, operation: "create" },
  };
  const read = (result: unknown) => route(result).GET(new Request(
    `https://example.test?locationId=${branch}&draftCommandId=${commandId}`,
  ));
  expect((await read(draft)).status).toBe(200);
  for (const mismatch of [{ locationId: owner }, { clientTempId: "other" },
    { commandId: owner }, { operation: "delete" }, { actorUserId: branch }]) {
    expect((await read({ ...draft, payload: { ...draft.payload, ...mismatch } })).status).toBe(503);
  }
});

test("POST returns 202 admission without claiming business success and disables caching", async () => {
  const response = await route(accepted).POST(post(payload));
  expect(response.status).toBe(202);
  expect((await response.json()).state).toBe("queued");
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("an immediate attempt cannot replace the admitted command with another receipt", async () => {
  for (const refreshed of [null, {}, { ...accepted, commandId: owner }, { ...accepted, locationId: owner }]) {
    const handlers = route(accepted, null, true, async () => true, refreshed);
    const response = await handlers.POST(post(payload));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual(accepted);
    expect(handlers.calls()).toBe(2);
  }
});

test("only verified committed business success can return 200 from immediate processing", async () => {
  const done = { ...accepted, state: "done", completedAt: accepted.acceptedAt,
    result: { status: "synced", commandId, id: branch, revisionNo: 1, serverBillNo: "S-1", serverReceivedAt: accepted.acceptedAt } };
  const response = await route(accepted, null, true, async () => true, done).POST(post(payload));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(done);
});

test("failed acceleration keeps durable admission and unauthorized requests never run a worker", async () => {
  let starts = 0;
  const immediate = async () => { starts++; return false; };
  expect((await route(accepted, null, false, immediate).POST(post(payload))).status).toBe(401);
  expect((await route(accepted, null, true, immediate).POST(post({ ...payload, actorUserId: branch }))).status).toBe(403);
  expect(starts).toBe(0);
  expect((await route(accepted, null, true, immediate).POST(post(payload))).status).toBe(202);
  expect(starts).toBe(1);
});

test("optional acceleration and receipt-read exceptions cannot erase a validated durable admission", async () => {
  const unavailable = async () => { throw new Error('transport unavailable'); };
  for (const handlers of [route(accepted, null, true, unavailable), route(accepted, null, true, async () => true, unavailable)]) {
    const response = await handlers.POST(post(payload));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual(accepted);
  }
});

test("non-central envelopes are rejected before RPC", async () => {
  for (const centralQueue of [undefined, false, 'true', 1]) {
    const handlers = route(accepted);
    expect((await handlers.POST(post({ ...payload, centralQueue }))).status).toBe(400);
    expect(handlers.calls()).toBe(0);
  }
});
test("malformed timestamp cursors are rejected before RPC while ISO cursors remain valid", async () => {
  for (const before of ['0', '2026-02-30T00:00:00Z', '2026-10-29']) {
    const handlers = route(accepted);
    expect((await handlers.GET(new Request(`https://example.test?locationId=${branch}&before=${encodeURIComponent(before)}`))).status).toBe(400);
    expect(handlers.calls()).toBe(0);
  }
  const handlers = route({ rows: [], counts: { pending: 0, attention: 0 } });
  expect((await handlers.GET(new Request(`https://example.test?locationId=${branch}&before=2026-10-29T00:00:00Z`))).status).toBe(200);
  expect(handlers.calls()).toBe(1);
});
for (const bad of [null, {}, { ...accepted, commandId: owner }, { ...accepted, locationId: owner },
  { ...accepted, actorUserId: branch }, { ...accepted, action: "delete" }, { ...accepted, state: "done", result: {} }]) {
  test(`POST contains malformed or mismatched central receipt ${JSON.stringify(bad)}`, async () => {
    const response = await route(bad).POST(post(payload)); expect(response.status).toBe(503);
  });
}
test("local staging markers cannot reach admission RPC", async () => {
  for (const localContextPending of [true, false, null]) {
    const handlers = route(accepted);
    expect((await handlers.POST(post({ ...payload, localContextPending }))).status).toBe(400);
    expect(handlers.calls()).toBe(0);
  }
});

test("account mismatch and oversized body are rejected before RPC", async () => {
  const handlers = route(accepted);
  expect((await handlers.POST(post({ ...payload, actorUserId: branch }))).status).toBe(403);
  expect((await handlers.POST(post({ ...payload, items: "x".repeat(1024 * 1024) }))).status).toBe(400);
  expect(handlers.calls()).toBe(0);
});

test("queue rejects malformed UTF-8 before admission", async () => {
  const json = JSON.stringify({ ...payload, note: "marker" });
  const bytes = Buffer.from(json);
  bytes[bytes.indexOf("marker")] = 0xff;
  const handler = route(accepted);
  const response = await handler.POST(new Request("https://example.test", {
    method: "POST", body: Uint8Array.from(bytes),
  }));
  expect(response.status).toBe(400);
  expect(handler.calls()).toBe(0);
  expect((await route(accepted).POST(post({ ...payload, note: "ภาษาไทย 📋" }))).status).toBe(202);
});
test("authentication and database details never become success receipts", async () => {
  expect((await route(accepted, null, false).POST(post(payload))).status).toBe(401);
  const response = await route(null, { message: 'relation private.secret does not exist' }).POST(post(payload));
  expect(response.status).toBe(503); expect(JSON.stringify(await response.json())).not.toContain("secret");
});
test("shared feed rejects another branch and invalid counts", async () => {
  for (const data of [{ rows: [{ ...accepted, locationId: owner }], counts: { pending: 1, attention: 0 } },
    { rows: [accepted], counts: { pending: -1, attention: 0 } }]) {
    expect((await route(data).GET(new Request(`https://example.test?locationId=${branch}`))).status).toBe(503);
  }
  const response = await route({ rows: [accepted], counts: { pending: 1, attention: 0 } }).GET(new Request(`https://example.test?locationId=${branch}`));
  expect(response.status).toBe(200);
});
test("queue actions bind the exact row version and contain changed-row conflicts", async () => {
  const handlers = route(null, { message: "QUEUE_CHANGED" });
  const response = await handlers.PATCH(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({ commandId, version: 1, action: "retire" }) }));
  expect(response.status).toBe(409);
  expect((await route(accepted).PATCH(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({ commandId, version: 0, action: "retry" }) }))).status).toBe(400);
});

test("malformed command actions are rejected before admission", async () => {
  for (const change of [{ operation: ["create"] }, { queueAction: "unknown" },
    { queueAction: "delete" }, { queueAction: ["approve"] }]) {
    const handlers = route(accepted);
    expect((await handlers.POST(post({ ...payload, ...change }))).status).toBe(400);
    expect(handlers.calls()).toBe(0);
  }
});

test("PATCH rejects array actions before invoking management RPC", async () => {
  const handlers = route(accepted);
  const response = await handlers.PATCH(new Request("https://example.test", {
    method: "PATCH", body: JSON.stringify({ commandId, version: 1, action: ["retry"] }),
  }));
  expect(response.status).toBe(400);
  expect(handlers.calls()).toBe(0);
});

test("shared feed rejects array actions and states rather than trusting string coercion", async () => {
  for (const change of [{ action: ["create"] }, { state: ["done"] }]) {
    const handlers = route({ rows: [{ ...accepted, ...change }], counts: { pending: 1, attention: 0 } });
    expect((await handlers.GET(new Request(`https://example.test?locationId=${branch}`))).status).toBe(503);
  }
});

test("manager receipts require a string business operation while valid approvals remain readable", async () => {
  const result = { status: "approved", commandId, requestId: owner, billId: branch, operation: "delete",
    syncResult: { status: "synced", id: branch, revisionNo: 2, serverBillNo: "S-1", serverReceivedAt: accepted.acceptedAt } };
  for (const operation of ["delete", ["delete"]]) {
    const manager = { ...accepted, clientTempId: `request:${owner}`, action: "approve", state: "done",
      completedAt: accepted.acceptedAt, result: { ...result, operation } };
    const handlers = route({ rows: [manager], counts: { pending: 0, attention: 0 } });
    expect((await handlers.GET(new Request(`https://example.test?locationId=${branch}`))).status)
      .toBe(typeof operation === "string" ? 200 : 503);
  }
});

test("manager receipts require the request namespace and the initial revision for created bills", async () => {
  const manager = {
    ...accepted, clientTempId: `request:${owner}`, action: "approve", state: "done",
    completedAt: accepted.acceptedAt,
    result: {
      status: "approved", commandId, requestId: owner, billId: branch, operation: "create",
      syncResult: { status: "synced", id: branch, revisionNo: 1, serverBillNo: "S-1", serverReceivedAt: accepted.acceptedAt },
    },
  };
  const read = (row: unknown) => route(row).GET(new Request(`https://example.test?locationId=${branch}&commandId=${commandId}`));
  expect((await read(manager)).status).toBe(200);
  expect((await read({ ...manager, clientTempId: `invalid:${owner}` })).status).toBe(503);
  expect((await read({ ...manager, result: {
    ...manager.result, syncResult: { ...manager.result.syncResult, revisionNo: 2 },
  } })).status).toBe(503);
});
