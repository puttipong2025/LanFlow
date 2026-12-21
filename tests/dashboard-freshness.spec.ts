import { expect, test } from "@playwright/test";
import { QueryClient, QueryObserver, type QueryObserverOptions } from "@tanstack/react-query";
import { ApiResponseError, assertApiResponse } from "@/lib/auth-fetch";
import { loadSourceModule } from "./helpers/load-source-module";
import { dashboardStatusLabel, dashboardPollInterval } from "@/lib/dashboard-freshness";
import type { DashboardBranchSummary, DashboardSnapshot, DashboardSummary } from "@/types/dashboard";

const now = Date.parse("2026-09-12T03:00:00Z");
const metrics = { billCount: 0, netWeight: 0, averagePrice: null, rubberValue: 0, deductionTotal: 0, unpricedBillCount: 0, pendingApprovalCount: 0 };
const currentSummary: DashboardSummary = {
  purchaseToday: { ...metrics, paidTotal: 0 },
  rubberRemaining: { ...metrics, branchReceipts: {
    crossBranch: { billCount: 0, netWeight: 0, rubberValue: 0 },
    sameBranch: { billCount: 0, netWeight: 0, rubberValue: 0 },
  } },
  purchase7Days: { paidTotal: 0, dailyAverage: 0, netWeight: 0, averageCostPerKg: null },
  cashToday: { income: 0, expense: 0, net: 0 }, netCashFlow: 0,
  operatingExpenseAccumulated: 0, payablePurchaseAccumulated: 0, operatingBurdenPercent: null,
  rubberInventoryWeight: 0, waterLoss7Days: { exportCount: 0, weight: 0, percent: null },
  stock: { inStockCount: 0, outOfStockCount: 0, items: [] },
};
const snapshot = (overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot => ({
  status: "dirty", sourceVersion: 2, snapshotVersion: 1,
  summary: null, calculatedAt: null, manualRequestedAt: null, lastError: null,
  isOverdue: false, nextCheckAt: new Date(now + 60_000).toISOString(),
  ...overrides,
});

test("uses product labels and gives overdue disclosure priority", () => {
  expect(["dirty", "queued", "running", "failed", "ready"].map((status) =>
    dashboardStatusLabel(status as DashboardSnapshot["status"], false),
  )).toEqual(["ข้อมูลรออัปเดต", "อยู่ในคิวคำนวณ", "กำลังคำนวณ", "อัปเดตไม่สำเร็จ", null]);
  expect(dashboardStatusLabel("failed", true)).toBe("อัปเดตล่าช้า");
  expect(dashboardStatusLabel("ready", true)).toBeNull();
});

test("failed snapshots, even without a summary, wake at next retry instead of stopping or storming", () => {
  expect(dashboardPollInterval(snapshot({ status: "failed" }), null, now)).toBe(60_000);
  expect(dashboardPollInterval(snapshot({ status: "failed", nextCheckAt: new Date(now - 1).toISOString() }), null, now)).toBe(5_000);
});

test("a failed snapshot from an older version does not delay a new manual request", () => {
  const failed = snapshot({ status: "failed", sourceVersion: 2 });
  expect(dashboardPollInterval(failed, 3, now)).toBe(1_000);
  expect(dashboardPollInterval(failed, 2, now)).toBe(60_000);
});

for (const status of [401, 403, 503]) test(`cached manual refresh after HTTP ${status} respects retry and polling limits`, async () => {
  let calls = 0;
  const hook = loadSourceModule<{
    useDashboardSnapshot: (location: string, online: boolean, version: number) => QueryObserverOptions<DashboardSnapshot>;
  }>("src/hooks/useDashboardOverview.ts", {
    "@tanstack/react-query": { useQuery: (options: unknown) => options },
    "@/lib/auth-fetch": { ApiResponseError, assertApiResponse, authFetch: async () => {
      calls++;
      return Response.json({ error: "unavailable" }, { status });
    } },
  });
  const options = hook.useDashboardSnapshot("branch", true, 2);
  const client = new QueryClient();
  client.setQueryData(options.queryKey, snapshot({ status: "queued", summary: currentSummary }));
  const observer = new QueryObserver(client, { ...options, retryDelay: 0 });
  try {
    const query = observer.getCurrentQuery();
    const interval = options.refetchInterval;
    if (typeof interval !== "function") throw new Error("missing polling policy");
    expect(interval(query)).toBe(1000);
    const result = await observer.refetch();
    expect(result.error).toBeInstanceOf(ApiResponseError);
    expect.soft(calls).toBe(status === 503 ? 2 : 1);
    if (status === 503) expect(interval(query)).toBeGreaterThanOrEqual(5000);
    else expect(interval(query)).toBe(false);
  } finally {
    observer.destroy();
    client.clear();
  }
});

for (const denial of [401, 403]) test(`an outage after HTTP ${denial} never restores revoked branch balances`, async () => {
  const data = [{ locationId: "a", summary: { netCashFlow: 12500 } }];
  let status = 200;
  const hook = loadSourceModule<{
    useDashboardBranchSummaries: (owner: string, online: boolean) => QueryObserverOptions<DashboardBranchSummary[]>;
  }>("src/hooks/useDashboardOverview.ts", {
    "@tanstack/react-query": { useQuery: (options: unknown) => options },
    "@/lib/auth-fetch": { ApiResponseError, assertApiResponse, authFetch: async () =>
      Response.json(status === 200 ? data : { error: "failed" }, { status }) },
  });
  const client = new QueryClient();
  const options = hook.useDashboardBranchSummaries("owner", true);
  const observer = new QueryObserver(client, { ...options, retryDelay: 0 });
  try {
    expect((await observer.refetch()).data).toEqual(data);
    status = 503;
    expect((await observer.refetch()).data).toEqual(data);
    status = denial;
    const denied = await observer.refetch();
    expect(denied.isError).toBe(true);
    expect(denied.data).toEqual([]);
    status = 503;
    expect((await observer.refetch()).data).toEqual([]);
    status = 200;
    expect((await observer.refetch()).data).toEqual(data);
  } finally {
    observer.destroy();
    client.clear();
  }
});

test("pending manual and queued work remain fast while dirty work follows the server deadline", () => {
  expect(dashboardPollInterval(snapshot(), 2, now)).toBe(1_000);
  expect(dashboardPollInterval(snapshot({ status: "queued" }), null, now)).toBe(5_000);
  expect(dashboardPollInterval(snapshot({ status: "dirty" }), null, now)).toBe(5_000);
  expect(dashboardPollInterval(snapshot({ summary: currentSummary }), null, now)).toBe(60_000);
  expect(dashboardPollInterval(snapshot({ summary: currentSummary, nextCheckAt: new Date(now - 1).toISOString() }), null, now)).toBe(5_000);
  // A ready result can become stale after another client writes or Bangkok rolls over.
  const ready = snapshot({ summary: currentSummary, status: "ready", snapshotVersion: 2, nextCheckAt: null });
  expect(dashboardPollInterval(ready, null, now)).toBe(60_000);
  expect(dashboardPollInterval(snapshot({ status: "failed", nextCheckAt: undefined }), null, now)).toBe(30_000);
  expect(dashboardPollInterval(undefined, null, now)).toBe(false);
});

test("a first-read outage keeps a recovery interval without polling after access or input errors", async () => {
  let code = 503;
  const hook = loadSourceModule<{
    useDashboardSnapshot: (location: string, online: boolean) => QueryObserverOptions<DashboardSnapshot>;
  }>("src/hooks/useDashboardOverview.ts", {
    "@tanstack/react-query": { useQuery: (options: unknown) => options },
    "@/lib/auth-fetch": { ApiResponseError, assertApiResponse, authFetch: async () =>
      code === 200 ? Response.json(snapshot({ status: "ready", summary: currentSummary, snapshotVersion: 2 }))
        : Response.json({ error: "test" }, { status: code }) },
  });
  const options = hook.useDashboardSnapshot("branch", true);
  const client = new QueryClient();
  const observer = new QueryObserver(client, { ...options, retryDelay: 0 });
  try {
    const interval = options.refetchInterval;
    if (typeof interval !== "function") throw new Error("missing polling policy");
    const query = observer.getCurrentQuery();
    expect(interval(query)).toBe(false);
    for (const status of [503, 401, 403, 400, 200]) {
      code = status;
      await observer.refetch();
      expect.soft(interval(query), String(status)).toBe(status === 503 ? 30_000 : status === 200 ? 60_000 : false);
    }
  } finally {
    observer.destroy();
    client.clear();
  }
});
