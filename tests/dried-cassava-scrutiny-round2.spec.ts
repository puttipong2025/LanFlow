import { expect, test } from "@playwright/test";
import { IDBFactory } from "fake-indexeddb";
import { enqueueSyncEvent, getPendingEvents, type SyncEvent } from "../src/lib/idb-queue";
import { recordRubberSyncFailure } from "../src/lib/rubber-bills/sync-failure";
import { loadSourceModule } from "./helpers/load-source-module";

const branch = "b2020000-0000-4000-8000-000000000001";
const owner = "b2010000-0000-4000-8000-000000000001";
const bill = "b2030000-0000-4000-8000-000000000001";
const otherBill = "b2030000-0000-4000-8000-000000000002";
const products = ["rubber", "cassava", "dried_cassava"] as const;

function payload(product: string) {
  return { operation: "update", clientTempId: "scope-repro", idempotencyKey: "update:scope-repro:1",
    locationId: branch, expectedRevisionNo: 1, expectedServerId: bill,
    ...(product === "rubber" ? {} : { productType: product }) };
}

function fixture(found: string | null = null) {
  let reads = 0, writes = 0;
  const query = { select: () => query, eq: () => query,
    maybeSingle: async () => { reads++; return { data: found ? { id: found } : null, error: null }; } };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/route")>(
    "src/app/api/lanflow/rubber-bills/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true,
        auth: { sub: owner, role: "super_admin", locationIds: [branch] },
        supabase: { from: () => query, rpc: async (_name: string, input: { payload: Record<string, unknown> }) => {
          writes++; return { data: { status: "pending_approval", requestId: bill,
            operation: "update", clientTempId: input.payload.clientTempId }, error: null };
        } },
      }) },
    });
  return { route, counts: () => ({ reads, writes }) };
}

function request(product: string, value: unknown) {
  return new Request("http://local/api/lanflow/rubber-bills", { method: "POST",
    headers: { "X-Lanflow-Product": product, "Content-Type": "application/json" }, body: JSON.stringify(value) });
}

for (const product of products) {
  for (const header of products.filter(value => value !== product)) for (const found of [null, otherBill]) {
    test(`mismatched ${product} body / ${header} header cannot authorize discard (lookup ${found ? "other" : "missing"})`, async () => {
      const f = fixture(found);
      const response = await f.route.POST(request(header, payload(product)));
      const body = await response.json();
      expect(response.status).toBe(400);
      expect(body.resolution).toBeUndefined();
      expect(f.counts()).toEqual({ reads: 0, writes: 0 });
    });
  }
  test(`matching ${product} header retains the verified legacy missing-bill resolution`, async () => {
    const f = fixture();
    const response = await f.route.POST(request(product, payload(product)));
    expect(response.status).toBe(409);
    expect((await response.json()).resolution).toBe("discard_local");
    expect(f.counts()).toEqual({ reads: 1, writes: 0 });
  });
  for (const [field, value] of [
    ["clientTempId", "x\u0000y"], ["clientTempId", "\ud800"], ["clientTempId", "x".repeat(513)], ["clientTempId", "📋".repeat(513)],
    ["idempotencyKey", "x\u0000y"], ["idempotencyKey", "\ud800"],
  ]) test(`${product} rejects PostgreSQL-incompatible identity ${field} ${JSON.stringify(value).slice(0, 30)}`, async () => {
    const f = fixture();
    const response = await f.route.POST(request(product, { ...payload(product), [field]: value }));
    expect(response.status).toBe(400);
    expect((await response.json()).resolution).toBeUndefined();
    expect(f.counts()).toEqual({ reads: 0, writes: 0 });
  });
  for (const clientTempId of ["x".repeat(512), "📋".repeat(512)]) test(`${product} retains 512 Unicode characters (${clientTempId.length} UTF16 units)`, async () => {
    const f = fixture();
    const { expectedServerId: _expectedServerId, ...value } = payload(product);
    const response = await f.route.POST(request(product, { ...value, clientTempId }));
    expect(response.status).toBe(200);
    expect((await response.json()).clientTempId).toBe(clientTempId);
    expect(f.counts()).toEqual({ reads: 0, writes: 1 });
  });
}

test("wrong-product response preserves a real legacy offline draft instead of deleting it from IndexedDB", async () => {
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  const event: SyncEvent = { entity: "rubber_bills", id: "scope-repro", ownerUserId: owner, locationId: branch,
    operation: "update", timestamp: 1, status: "pending", serverSubmissionAttempted: true, payload: payload("dried_cassava") };
  event.queueId = await enqueueSyncEvent(event);
  const f = fixture(), response = await f.route.POST(request("cassava", event.payload));
  await recordRubberSyncFailure(event, response.status, await response.json());
  const remaining = await getPendingEvents(event);
  expect(remaining).toHaveLength(1);
  expect(remaining[0].payload).toEqual(event.payload);
});
