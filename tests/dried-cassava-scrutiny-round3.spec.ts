import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { canAccessRubberExports, canAdministerRubberExports } from "../src/lib/server/rubber-export-response";
import type { AuthTokenPayload } from "../src/lib/server/auth";
import { deriveEffectiveCapabilities } from "../src/lib/permissions";

const locationId = "ca320000-0000-4000-8000-000000000001";
const otherLocation = "ca320000-0000-4000-8000-000000000002";
const owner = "ca310000-0000-4000-8000-000000000001";
const a = "ca330000-0000-4000-8000-000000000001", b = "ca330000-0000-4000-8000-000000000002";
const products = ["rubber", "cassava", "dried_cassava"] as const;
function auth(): AuthTokenPayload {
  return { sub: owner, role: "admin", locationIds: [locationId], primaryLocationId: locationId,
    name: "Synthetic", phone: "", canAccessSystemManager: false, canManageRubberExports: true,
    canAccessMoneyTransfer: false, canManageTimePayroll: false };
}
function row(id: string, product: string) {
  return { id, product_type: product, location_id: locationId, export_no: `REX-${id}`, status: "draft", previous_status: null,
    created_at: id === a ? "2026-12-04T00:00:00.123457Z" : "2026-12-04T00:00:00.123456Z",
    sold_out_at: null, original_weight_total: 100, paid_total: 200, rubber_value_total: 200, average_price: 2,
    current_weight: null, work_rate: null, work_total: null, locations: { name: "Synthetic branch" } };
}
const page = { ids: [a, b], hasMore: true, nextCreatedAt: "2026-12-04T00:00:00.123456Z", nextId: b };
function harness(product: string, value: unknown = page, rows: unknown = [row(b, product), row(a, product)], actor = { ...auth(), canAccessSystemManager: true }) {
  let queries = 0, calls = 0;
  const query = { select: () => query, in: () => query, eq: () => query,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve) };
  const dependencies = { "@/lib/server/auth": { hasSystemManagerAccess: (profile: AuthTokenPayload) => deriveEffectiveCapabilities(profile).canManageSystem,
    requireAuth: async () => ({ ok: true, auth: actor, supabase: {
      from: () => { queries++; return query; }, rpc: async (name: string) => { calls++; return { data: name === "get_rubber_export_page_ids" ? value : [], error: null }; },
    } }),
  } };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/route")>("src/app/api/lanflow/rubber-exports/route.ts", dependencies);
  return { route, dependencies, counts: () => ({ queries, calls }) };
}
const request = (product: string) => new NextRequest(`http://local/api/lanflow/rubber-exports?${new URLSearchParams({ locationId, limit: "2" })}`,
  { headers: { "X-Lanflow-Product": product } });

for (const product of products) {
  test(`${product} complete hydration preserves page order, microseconds and product scope`, async () => {
    const f = harness(product), response = await f.route.GET(request(product));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exports.map((r: { id: string }) => r.id)).toEqual([a, b]);
    expect(JSON.parse(Buffer.from(body.nextCursor, "base64url").toString()).createdAt).toBe(page.nextCreatedAt);
  });
  test(`${product} valid empty page stays an empty success`, async () => {
    const f = harness(product, { ids: [], hasMore: false, nextCreatedAt: null, nextId: null }, []);
    const response = await f.route.GET(request(product));
    expect(response.status).toBe(200); expect((await response.json()).exports).toEqual([]);
    expect(f.counts()).toEqual({ queries: 0, calls: 1 });
  });
  test(`${product} final SQL page may retain tail metadata without advertising another page`, async () => {
    for (const next of [{ ...page, hasMore: false }, { ...page, ids: [a], hasMore: false, nextCreatedAt: row(a, product).created_at, nextId: a }]) {
      const f = harness(product, next, next.ids.map(id => row(id, product)));
      const response = await f.route.GET(request(product));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.exports.map((r: { id: string }) => r.id)).toEqual(next.ids);
      expect(body.hasMore).toBe(false); expect(body.nextCursor).toBeNull();
    }
  });
  test(`${product} assigned Admin UUID aliases work through routes and cursors without widening access`, async () => {
    const f = harness(product, page, [row(a, product), row(b, product)], auth());
    const upper = request(product); upper.nextUrl.searchParams.set("locationId", locationId.toUpperCase());
    const first = await f.route.GET(upper); expect(first.status).toBe(200);
    const cursor = (await first.json()).nextCursor;
    const next = harness(product, { ids: [], hasMore: false, nextCreatedAt: null, nextId: null }, [], auth());
    const lower = request(product); lower.nextUrl.searchParams.set("cursor", cursor);
    expect((await next.route.GET(lower)).status).toBe(200);
    const foreign = request(product); foreign.nextUrl.searchParams.set("locationId", otherLocation.toUpperCase());
    const denied = harness(product, page, [], auth());
    expect((await denied.route.GET(foreign)).status).toBe(403); expect(denied.counts().calls).toBe(0);
    const reader = harness(product, page, [row(a, product), row(b, product)], { ...auth(), canManageRubberExports: false });
    const read = await reader.route.GET(upper);
    expect(read.status).toBe(200); expect((await read.json()).permissions).toEqual({ canVerify: false, canDelete: false });
    const options = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/options/route")>("src/app/api/lanflow/rubber-exports/options/route.ts", f.dependencies);
    expect((await options.GET(upper)).status).toBe(200);
  });
  for (const [name, invalidPage] of [
    ["null", null], ["duplicate IDs", { ...page, ids: [a, a] }], ["invalid IDs", { ...page, ids: [a, "bad"] }],
    ["oversized page", { ...page, ids: [a, b, otherLocation] }], ["missing cursor", { ...page, nextId: null }],
    ["wrong cursor ID", { ...page, nextId: a }], ["rolled date", { ...page, nextCreatedAt: "2026-02-31T00:00:00Z" }],
  ] as const) test(`${product} rejects malformed export page ${name}`, async () => {
    const f = harness(product, invalidPage), response = await f.route.GET(request(product));
    expect(response.status).toBe(503); expect(response.headers.get("cache-control")).toContain("no-store");
    expect(f.counts()).toEqual({ queries: 0, calls: 1 });
  });
  for (const [name, rows] of [
    ["missing row", [row(a, product)]], ["duplicate row", [row(a, product), row(a, product)]],
    ["wrong branch", [row(a, product), { ...row(b, product), location_id: otherLocation }]],
    ["wrong product", [row(a, product), { ...row(b, product), product_type: product === "rubber" ? "cassava" : "rubber" }]],
    ["deleted during fetch", [row(a, product), { ...row(b, product), status: "deleted" }]],
    ["cursor lost microseconds", [row(a, product), { ...row(b, product), created_at: "2026-12-04T00:00:00.123455Z" }]],
  ] as const) test(`${product} never publishes partial or mismatched export hydration: ${name}`, async () => {
    const f = harness(product, page, rows), response = await f.route.GET(request(product));
    expect(response.status).toBe(503); expect((await response.json()).exports).toBeUndefined();
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  for (const value of ["", "not-uuid", "x\u0000y"]) test(`${product} export options reject invalid location ${JSON.stringify(value)}`, async () => {
    const f = harness(product);
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/options/route")>("src/app/api/lanflow/rubber-exports/options/route.ts", f.dependencies);
    const response = await route.GET(new NextRequest(`http://local/?${new URLSearchParams({ locationId: value })}`, { headers: { "X-Lanflow-Product": product } }));
    expect(response.status).toBe(400); expect(f.counts().calls).toBe(0);
  });
}

test("assigned export admins retain UUID case equivalence without gaining another branch", () => {
  for (const can of [canAccessRubberExports, canAdministerRubberExports]) {
    expect(can(auth(), locationId)).toBe(true);
    expect(can(auth(), locationId.toUpperCase())).toBe(true);
    expect(can({ ...auth(), locationIds: [locationId.toUpperCase()] }, locationId)).toBe(true);
    expect(can(auth(), otherLocation.toUpperCase())).toBe(false);
    expect(can({ ...auth(), role: "user", canAccessSystemManager: true }, locationId)).toBe(false);
  }
  const reader = { ...auth(), canManageRubberExports: false };
  expect(canAccessRubberExports(reader, locationId.toUpperCase())).toBe(true);
  expect(canAdministerRubberExports(reader, locationId.toUpperCase())).toBe(false);
});
