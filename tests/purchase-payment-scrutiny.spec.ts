import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const branch = "ab100000-0000-4000-8000-000000000021";
const serverId = "ab100000-0000-4000-8000-000000000022";

async function absentSource(locationId: string, locationIds: string[], manager = false, product = "rubber") {
  let mutations = 0;
  const selection = { eq: () => selection, maybeSingle: async () => ({ data: null, error: null }) };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/route")>(
    "src/app/api/lanflow/rubber-bills/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true,
        auth: { role: "admin", canAccessSystemManager: manager, locationIds },
        supabase: { from: () => ({ select: () => selection }), rpc: async () => { mutations++; throw new Error("must not mutate"); } },
      }) },
    });
  const response = await route.POST(new Request("http://local/api/lanflow/rubber-bills", {
    method: "POST", headers: product === "rubber" ? {} : { "X-Lanflow-Product": product },
    body: JSON.stringify({ operation: "update", expectedRevisionNo: 1, expectedServerId: serverId,
      locationId, clientTempId: "missing-source", idempotencyKey: "update:missing-source:1",
      ...(product === "rubber" ? {} : { productType: product }) }),
  }));
  return { status: response.status, body: await response.json(), mutations };
}

for (const product of ["rubber", "cassava", "dried_cassava"]) {
  test(`${product}: an assigned uppercase branch UUID preserves missing-source recovery`, async () => {
    const result = await absentSource(branch.toUpperCase(), [branch], false, product);
    expect(result.status).toBe(409); expect(result.mutations).toBe(0);
    expect(result.body).toMatchObject({ resolution: "discard_local", clientTempId: "missing-source", operation: "update" });
  });
  test(`${product}: missing-source recovery does not expand branch authorization`, async () => {
    for (const locationId of [branch, branch.toUpperCase()]) {
      const denied = await absentSource(locationId, [], false, product);
      expect(denied.status).toBe(409); expect(denied.body.resolution).toBeUndefined(); expect(denied.mutations).toBe(0);
    }
    expect((await absentSource(branch, [branch], false, product)).body.resolution).toBe("discard_local");
    expect((await absentSource(branch.toUpperCase(), [], true, product)).body.resolution).toBe("discard_local");
  });
}
