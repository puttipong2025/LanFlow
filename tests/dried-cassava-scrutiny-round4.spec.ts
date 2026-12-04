import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "dc440000-abcd-4000-8000-abcdef000001";
const otherId = "dc440000-abcd-4000-8000-abcdef000002";
const locationId = "dc420000-abcd-4000-8000-abcdef000001";
const products = ["rubber", "cassava", "dried_cassava"] as const;
function harness(product: string, transfers: string[] = [id], options: { missing?: boolean; error?: boolean; unauthenticated?: boolean } = {}) {
  const row = { id, location_id: locationId, product_type: product, status: "verified", export_no: "REX-CASE-1",
    created_at: "2026-12-04T00:00:00Z", rubber_export_items: [], current_weight: 100, work_total: 20 };
  const query = { select: () => query, eq: () => query, in: () => query, order: () => query, limit: () => query,
    maybeSingle: async () => ({ data: options.missing ? null : row, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve) };
  let calls = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/[exportId]/route")>(
    "src/app/api/lanflow/rubber-exports/[exportId]/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => options.unauthenticated
        ? { ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) }
        : { ok: true, supabase: {
          from: () => { calls++; return query; },
          rpc: async (name: string) => { calls++; return name === "get_rubber_export_work_transfer_ids"
            ? { data: transfers, error: options.error ? { message: "upstream unavailable" } : null }
            : { data: { items: [], officialItems: [] }, error: null }; },
        } } },
    });
  return { read: (requested = id) => route.GET(new NextRequest("http://local/api/lanflow/rubber-exports/" + requested,
    { headers: { "X-Lanflow-Product": product } }), { params: Promise.resolve({ exportId: requested }) }), calls: () => calls };
}

for (const product of products) {
  for (const requested of [id, id.toUpperCase(), id.replace("abcd", "AbCd")]) {
    test(`${product} export detail retains linked work transfer for UUID ${requested}`, async () => {
      const response = await harness(product).read(requested);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.id).toBe(id);
      expect(body.productType ?? "rubber").toBe(product);
      expect(body.hasWorkTransfer).toBe(true);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
    });
  }
  for (const transfers of [[], [otherId]]) {
    test(`${product} export detail does not invent a work transfer from ${transfers.length ? "another export" : "an empty result"}`, async () => {
      const response = await harness(product, transfers).read(id.toUpperCase());
      expect(response.status).toBe(200);
      expect((await response.json()).hasWorkTransfer).toBe(false);
    });
  }
  test(`${product} inaccessible or product-filtered detail remains 404`, async () => {
    const response = await harness(product, [id], { missing: true }).read(id.toUpperCase());
    expect(response.status).toBe(404);
    expect((await response.json()).hasWorkTransfer).toBeUndefined();
  });
}
test("detail requires authentication before querying any data", async () => {
  const f = harness("rubber", [id], { unauthenticated: true });
  expect((await f.read()).status).toBe(401); expect(f.calls()).toBe(0);
});
test("work-transfer RPC failure remains an error instead of reporting absence", async () => {
  const response = await harness("rubber", [id], { error: true }).read();
  expect(response.status).toBe(500); expect((await response.json()).hasWorkTransfer).toBeUndefined();
});
test("invalid export ID is rejected before database queries", async () => {
  const f = harness("rubber");
  expect((await f.read("not-a-uuid")).status).toBe(400); expect(f.calls()).toBe(0);
});
