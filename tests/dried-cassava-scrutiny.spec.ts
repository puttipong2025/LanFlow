import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const branch = "a8020000-0000-4000-8000-000000000001";
const owner = "a8010000-0000-4000-8000-000000000001";
const rowId = "a8030000-0000-4000-8000-000000000001";

function storageFixture() {
  const entries = new Map<string, string>();
  const localStorage = {
    get length() { return entries.size; }, key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value), removeItem: (key: string) => entries.delete(key),
  };
  const cache = loadSourceModule<typeof import("../src/lib/lanflow/purchase-ui-cache")>(
    "src/lib/lanflow/purchase-ui-cache.ts", {}, { localStorage });
  return { cache, localStorage };
}

test("an older tab overwriting the same revision cannot erase the known dried flag on offline restart", () => {
  const { cache, localStorage } = storageFixture();
  const current = { rubber: true, cassava: false, dried_cassava: true, revision: 4 };
  const oldReceipt = { rubber: true, cassava: false, revision: 4 };
  cache.rememberPurchaseUi(owner, branch, current);
  // Old deployed code writes this key directly and cannot preserve the unknown field.
  localStorage.setItem(`lanflow:purchase-ui:${owner}:${branch}:4`, JSON.stringify(oldReceipt));
  expect(cache.latestPurchaseUi(owner, branch, oldReceipt)).toEqual(current);
});

test("newer legacy receipts preserve dried state while explicit new settings and account cleanup win", () => {
  const { cache, localStorage } = storageFixture();
  const old = { rubber: true, cassava: true, revision: 0 };
  cache.rememberPurchaseUi(owner, branch, { ...old, dried_cassava: true, revision: 4 });
  cache.rememberPurchaseUi(owner, branch, { rubber: false, cassava: true, revision: 5 });
  expect(cache.latestPurchaseUi(owner, branch, old)).toEqual({ rubber: false, cassava: true, dried_cassava: true, revision: 5 });
  cache.rememberPurchaseUi(owner, branch, { rubber: false, cassava: true, dried_cassava: false, revision: 6 });
  localStorage.setItem(`lanflow:purchase-ui:${owner}:${branch}:6`, JSON.stringify({ rubber: false, cassava: true, revision: 6 }));
  expect(cache.latestPurchaseUi(owner, branch, old).dried_cassava === true).toBe(false);
  expect(cache.latestPurchaseUi("other-account", branch, old)).toEqual(old);
  cache.clearPurchaseUiCache(owner);
  expect(localStorage.length).toBe(0);
});

function wexRoute() {
  let queries = 0;
  const query = {
    select: () => query, eq: () => query, order: () => query, limit: () => query, or: () => query,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/export-vehicle-weigh-bills/route")>(
    "src/app/api/lanflow/export-vehicle-weigh-bills/route.ts", {
      "@/lib/server/auth": { hasSystemManagerAccess: () => true, requireAuth: async () => ({ ok: true,
        auth: { sub: owner, role: "super_admin", locationIds: [branch], canAccessSystemManager: true },
        supabase: { from: () => { queries++; return query; } },
      }) },
    });
  return { route, calls: () => queries };
}

function request(createdAt: string, product: string, extra = {}) {
  const cursor = Buffer.from(JSON.stringify({ version: 1, ...(product === "rubber" ? {} : { productType: product }),
    ownerUserId: owner, locationId: branch, createdAt, id: rowId, ...extra })).toString("base64url");
  return new NextRequest(`http://local/api/lanflow/export-vehicle-weigh-bills?${new URLSearchParams({ locationId: branch, cursor })}`,
    { headers: { "X-Lanflow-Product": product } });
}

for (const product of ["rubber", "cassava", "dried_cassava"]) {
  for (const at of ["2026-02-31T00:00:00.123456Z", "Fri, 04 Dec 2026 00:00:00 GMT", "0"]) {
    test(`WEX ${product} rejects noncanonical cursor ${at} before querying PostgreSQL`, async () => {
      const f = wexRoute();
      const response = await f.route.GET(request(at, product));
      expect(response.status).toBe(400);
      expect(f.calls()).toBe(0);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
    });
  }
  test(`WEX ${product} retains valid microsecond cursors and blocks oversized cursors`, async () => {
    const f = wexRoute();
    expect((await f.route.GET(request("2026-12-04T00:00:00.123456Z", product))).status).toBe(200);
    expect(f.calls()).toBe(1);
    const response = await f.route.GET(request("2026-12-04T00:00:00.123456Z", product, { padding: "x".repeat(4096) }));
    expect(response.status).toBe(400);
    expect(f.calls()).toBe(1);
  });
}
