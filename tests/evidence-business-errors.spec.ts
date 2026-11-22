import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const locationId = "a5000000-0000-4000-8000-000000000001";
const billId = "a5000000-0000-4000-8000-000000000002";
const completionId = "a5000000-0000-4000-8000-000000000003";

for (const action of ["claim", "release"] as const) {
  for (const [code, message, status, retryable] of [
    ["P0001", "WEIGHT_EVIDENCE_INVALID_INPUT", 400, false],
    ["P0001", "WEIGHT_EVIDENCE_INVALID_COUNT", 400, false],
    ["P0001", "WEIGHT_EVIDENCE_ACCESS_DENIED", 403, false],
    ["08006", "private connection diagnostics", 503, true],
    ["P0001", "private unexpected diagnostics", 503, true],
  ] as const) {
    test(`${action} maps ${code}/${message} to ${status} and retryable=${retryable}`, async () => {
      const route = loadSourceModule<{ POST: (request: Request, context: unknown) => Promise<Response> }>(
        `src/app/api/lanflow/evidence/bills/[billId]/${action}/route.ts`, {
          "@/lib/server/auth": { hasSystemManagerAccess: () => false,
            requireAuth: async () => ({ ok: true, auth: { locationIds: [locationId] },
              supabase: { rpc: async () => ({ data: null, error: { code, message } }) } }) },
        },
      );
      const response = await route.POST(new Request("http://local/completion", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
          locationId, completionId, revisionNo: 1,
          ...(action === "claim" ? { manualCorrectionCount: 10 } : {}),
        }),
      }), { params: Promise.resolve({ billId }) });
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const body = await response.json();
      expect(body.error.retryable).toBe(retryable);
      expect(JSON.stringify(body)).not.toContain("private");
    });
  }
}

for (const sourceExport of [null, "a5000000-0000-4000-8000-000000000004"]) {
  test(`status uses the same evidence eligibility as claim for source export ${String(sourceExport)}`, async () => {
    const builder = {
      select: () => builder, eq: () => builder, maybeSingle: async () => ({ data: {
        revision_no: 1, record_status: "active", evidence_completion_id: null, source_rubber_export_id: sourceExport,
      }, error: null }),
    };
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/bills/[billId]/status/route")>(
      "src/app/api/lanflow/evidence/bills/[billId]/status/route.ts", {
        "@/lib/server/auth": { hasSystemManagerAccess: () => false,
          requireAuth: async () => ({ ok: true, auth: { locationIds: [locationId] }, supabase: { from: () => builder } }) },
      },
    );
    const response = await route.GET(new Request(`http://local/status?${new URLSearchParams({ locationId, completionId, revisionNo: "1" })}`),
      { params: Promise.resolve({ billId }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: sourceExport === null ? "available" : "inactive", active: sourceExport === null });
  });
}
