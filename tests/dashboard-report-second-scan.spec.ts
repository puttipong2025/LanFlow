import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { isoTimestampMicros } from "../src/lib/validation/primitives";
import { reportCreateErrorResponse, reportErrorResponse } from "../src/lib/server/report-response";
import { CASH_COUNT_OVERDUE_CODE, CASH_COUNT_OVERDUE_MESSAGE } from "../src/lib/cash-count-lock";

const owner = "ac000000-0000-4000-8000-000000000001";
const boundaryId = "ac000000-0000-4000-8000-000000000050";

function reportsRoute(view: "current" | "deletions") {
  let queries = 0;
  const rows = [
    { id: "ac000000-0000-4000-8000-000000000049", at: "2026-12-03T12:00:00.123400+00:00" },
    { id: "ac000000-0000-4000-8000-000000000048", at: "2026-12-03T12:00:00.122999+00:00" },
  ].map(row => ({ ...row, created_at: row.at, deleted_at: row.at, location_id: owner, report_items: [{ count: 0 }] }));
  const module = loadSourceModule<typeof import("../src/app/api/lanflow/reports/route")>("src/app/api/lanflow/reports/route.ts", {
    "@/lib/server/auth": { hasSystemManagerAccess: () => true, requireAuth: async () => ({ ok: true,
      auth: { sub: owner, role: "super_admin", locationIds: [owner] }, supabase: { from: () => {
        queries++;
        let filter = "";
        const query = { select: () => query, eq: () => query, order: () => query, limit: () => query,
          or: (value: string) => { filter = value; return query; },
          maybeSingle: async () => ({ data: { id: boundaryId }, error: null }),
          then: (resolve: (result: unknown) => unknown) => {
            const match = /(?:created_at|deleted_at)\.lt\.([^,]+)/.exec(filter);
            const data = !match ? rows : rows.filter(row => isoTimestampMicros(row.at) < isoTimestampMicros(match[1]));
            return Promise.resolve(resolve({ data, error: null }));
          },
        }; return query;
      } },
    }) },
  });
  return { queries: () => queries, get: (at?: string) => {
    const params = new URLSearchParams({ locationId: owner, view });
    if (at) params.set("cursor", Buffer.from(JSON.stringify({ version: 1, ownerUserId: owner, locationId: owner, view, at, id: boundaryId })).toString("base64url"));
    return module.GET(new NextRequest(`http://localhost/reports?${params}`));
  } };
}

test("the first report page marks its first row as latest without a second database query", async () => {
  const route = reportsRoute("current");
  const response = await route.get();
  expect(response.status).toBe(200);
  expect((await response.json()).reports.map((row: { isLatestActive: boolean }) => row.isLatestActive)).toEqual([true, false]);
  expect(route.queries()).toBe(1);
});

for (const view of ["current", "deletions"] as const) {
  test(`${view} report pages preserve rows separated by PostgreSQL microseconds`, async () => {
    const route = reportsRoute(view), response = await route.get("2026-12-03T12:00:00.123456+00:00");
    expect(response.status).toBe(200);
    const data = await response.json();
    expect((view === "current" ? data.reports : data.deletions).map((row: { id: string }) => row.id))
      .toEqual(["ac000000-0000-4000-8000-000000000049", "ac000000-0000-4000-8000-000000000048"]);
  });
  test(`${view} still accepts existing millisecond cursors`, async () => {
    const response = await reportsRoute(view).get("2026-12-03T12:00:00.123Z");
    const data = await response.json();
    expect((view === "current" ? data.reports : data.deletions).map((row: { id: string }) => row.id))
      .toEqual(["ac000000-0000-4000-8000-000000000048"]);
  });
  for (const at of ["2026-02-30T12:00:00Z", "December 3, 2026"]) test(`${view} rejects non-ISO or impossible cursor time ${at} before database access`, async () => {
    const route = reportsRoute(view);
    expect((await route.get(at)).status).toBe(400);
    expect(route.queries()).toBe(0);
  });
}

test("create-report errors preserve the overdue cash-count lock signal", async () => {
  const control = reportErrorResponse(CASH_COUNT_OVERDUE_CODE);
  expect(await control.json()).toMatchObject({ errorCode: CASH_COUNT_OVERDUE_CODE });
  const response = reportCreateErrorResponse(CASH_COUNT_OVERDUE_CODE);
  expect(response.status).toBe(409);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.json()).toMatchObject({ errorCode: CASH_COUNT_OVERDUE_CODE, error: CASH_COUNT_OVERDUE_MESSAGE });
});

test("ordinary report creation errors keep their original business status", async () => {
  const response = reportCreateErrorResponse("ไม่มีรายการที่พร้อมออกรายงาน");
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "ไม่มีรายการที่พร้อมออกรายงาน" });
});
