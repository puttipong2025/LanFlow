import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { isPurchaseHistory } from "../src/lib/rubber-bills/purchase-history";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "71000000-0000-4000-8000-000000000021";
const row = { id, locationId: id, locationName: "สาขา", productType: "rubber", operation: "create", status: "rejected",
  requester: "ผู้ขอ", requestedAt: "2026-12-24T00:00:00Z", decider: "ผู้พิจารณา", decidedAt: "2026-12-24T01:00:00Z",
  snapshot: { incomplete: false, netWeight: 100, averagePrice: 33, netRubberValue: 3300, deductionTotal: 0, netTotal: 3300 } };
for (const [status, code] of [[0,"UPSTREAM"],[502,"UPSTREAM"],[503,"UPSTREAM"],[504,"UPSTREAM"],[500,"57014"],[500,"55P03"],[500,"UPSTREAM"]] as const) test(`history route maps upstream fault ${status} ${code}`, async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/history/route")>("src/app/api/lanflow/rubber-bills/history/route.ts", {
    "@/lib/server/auth": { requireRubberApprover: async () => ({ ok: true, supabase: { rpc: async () =>
      ({ data: null, error: { code, message: "private upstream error" }, status }) } }) },
  });
  const response = await route.GET(new NextRequest("https://test.local/api/lanflow/rubber-bills/history"));
  expect(response.status).toBe(status === 500 && code === "UPSTREAM" ? 500 : 503);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(JSON.stringify(await response.json())).not.toContain("private");
});
test("history rejects reversed chronology", () => {
  expect(isPurchaseHistory({ retentionDays: 10, rows: [row, { ...row, id: "71000000-0000-4000-8000-000000000022", decidedAt: "2026-12-24T02:00:00Z" }] }, "rubber")).toBe(false);
});
test("history rejects nonnumeric completed amounts", () => {
  expect(isPurchaseHistory({ retentionDays: 10, rows: [{ ...row, snapshot: { ...row.snapshot, netTotal: "3300" } }] }, "rubber")).toBe(false);
});
test("history keeps legacy partial snapshots and respects microsecond ordering and cursor", () => {
  expect(isPurchaseHistory({ retentionDays: 10, rows: [{ ...row, snapshot: { incomplete: true } }] }, "rubber")).toBe(true);
  const older = { ...row, id: "71000000-0000-4000-8000-000000000022", decidedAt: "2026-12-24T01:00:00.000001Z" };
  const newer = { ...row, decidedAt: "2026-12-24T01:00:00.000002Z" };
  expect(isPurchaseHistory({ retentionDays: 10, rows: [newer,older] }, "rubber")).toBe(true);
  expect(isPurchaseHistory({ retentionDays: 10, rows: [older,newer] }, "rubber")).toBe(false);
  expect(isPurchaseHistory({ retentionDays: 10, rows: [newer] }, "rubber", null, null, { at: older.decidedAt, id: older.id })).toBe(false);
  expect(isPurchaseHistory({ retentionDays: 10, rows: [older] }, "rubber", null, null, { at: newer.decidedAt, id: newer.id })).toBe(true);
  expect(isPurchaseHistory({ retentionDays: 10, rows: [{ ...row, id: older.id },row] }, "rubber")).toBe(true);
  expect(isPurchaseHistory({ retentionDays: 10, rows: [row,{ ...row, id: older.id }] }, "rubber")).toBe(false);
});
test("history validates product, scope, outcomes and unique request identities", () => {
  const valid = { rows: [row], retentionDays: 10 };
  expect(isPurchaseHistory(valid, "rubber", id, id)).toBe(true);
  for (const bad of [{ ...valid, retentionDays: 0 }, { ...valid, rows: [row,row] }, { ...valid, rows: [{ ...row, operation: "update" }] },
    { ...valid, rows: [{ ...row, decidedAt: "invalid" }] }, { ...valid, rows: [{ ...row, productType: "cassava" }] }]) {
    expect(isPurchaseHistory(bad, "rubber")).toBe(false);
  }
});
for (const state of ["anonymous", "rpc-throw", "rpc-error", "wrong-product", "valid", "invalid-filter", "past-cursor", "bad-amount"]) test(`history route ${state}`, async () => {
  let calls = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/history/route")>("src/app/api/lanflow/rubber-bills/history/route.ts", {
    "@/lib/server/auth": { requireRubberApprover: async () => state === "anonymous" ? { ok: false, response: Response.json({}, { status: 401 }) } : {
      ok: true, supabase: { rpc: async () => {
        calls++; if (state === "rpc-throw") throw Error("private diagnostic");
        return { data: { rows: [{ ...row, productType: state === "wrong-product" ? "cassava" : "rubber",
          snapshot: state === "bad-amount" ? { ...row.snapshot, netTotal: "3300" } : row.snapshot }], retentionDays: 10 }, error: state === "rpc-error" ? { code: "42501" } : null };
      } },
    } },
  });
  const query = state === "invalid-filter" ? "?beforeId=bad" : state === "past-cursor" ? `?before=2026-12-24T00:00:00Z&beforeId=${id}` : "";
  const response = await route.GET(new NextRequest(`https://test.local/api/lanflow/rubber-bills/history${query}`));
  expect(response.status).toBe(({ anonymous: 401, "rpc-throw": 503, "rpc-error": 403, "wrong-product": 503, valid: 200, "invalid-filter": 400, "past-cursor": 503, "bad-amount": 503 } as Record<string, number>)[state]);
  expect(JSON.stringify(await response.json())).not.toContain("diagnostic");
  if (state === "anonymous" || state === "invalid-filter") expect(calls).toBe(0);
});
