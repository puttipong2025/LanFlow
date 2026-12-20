import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { ApiResponseError, assertApiResponse } from "../src/lib/auth-fetch";
import { parseBranchThresholdCheck } from "../src/lib/lanflow/branch-threshold-alert";

const payload = { config: { thresholdKg: 10000, intervalMinutes: 60 }, configuredCount: 1, checkedCount: 1, unavailable: [],
  candidates: [{ kind: "weight", locationId: "a", locationName: "A", groupId: "g", groupOrder: 1, value: 11000, threshold: 10000, calculatedAt: "2026-12-03T00:00:00Z" }] };

function alertHarness() {
  const states: unknown[] = [], refs: { current: unknown }[] = [], effects: (() => void | (() => void))[] = [];
  const listeners = new Map<string, () => void>();
  let stateIndex = 0, refIndex = 0, requests = 0;
  let status = 200;
  const module = loadSourceModule<typeof import("../src/hooks/useRubberWeightAlert")>("src/hooks/useRubberWeightAlert.ts", {
    react: {
      useState: (initial: unknown) => { const i = stateIndex++; if (!(i in states)) states[i] = initial; return [states[i], (value: unknown) => { states[i] = value; }]; },
      useRef: (initial: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current: initial }),
      useEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
      useCallback: (callback: unknown) => callback,
    },
    sonner: { toast: { error: () => {} } },
    "@/lib/auth-fetch": { ApiResponseError, assertApiResponse, authFetch: async () => { requests++; return Response.json(status === 200 ? payload : { error: "denied" }, { status }); } },
    "@/lib/lanflow/branch-threshold-alert": { parseBranchThresholdCheck },
    "@/lib/lanflow/rubber-weight-alert": { readRubberWeightAlertLastCheckedAt: () => null, rubberWeightAlertDelayMs: () => 1000, writeRubberWeightAlertLastCheckedAt: () => {} },
  }, {
    setTimeout: () => 1, clearTimeout: () => {},
    window: { addEventListener: (name: string, callback: () => void) => listeners.set(name, callback), removeEventListener: (name: string) => listeners.delete(name) },
  });
  const render = () => {
    stateIndex = 0; refIndex = 0; effects.length = 0;
    return module.useRubberWeightAlert({ userId: "owner", scopeKey: "scope", enabled: true, config: payload.config, onConfigChange: () => {} });
  };
  const first = render(), cleanups = effects.map(effect => effect());
  return { render, first, status: (next: number) => { status = next; }, requests: () => requests,
    refresh: () => listeners.get("lanflow:cash-count-lock-changed")?.(),
    close: () => cleanups.forEach(cleanup => cleanup?.()) };
}

for (const status of [401, 403]) test(`an open alert is cleared when a refresh denies access with ${status}`, async () => {
  const harness = alertHarness();
  try {
    await harness.first.checkNow(); expect(harness.render().alert?.candidates).toHaveLength(1);
    harness.status(status); harness.refresh();
    await expect.poll(() => harness.requests()).toBe(2);
    await expect.poll(() => harness.render().error).not.toBeNull();
    expect(harness.render().alert).toBeNull();
    expect(harness.render().manual).toBe(false);
  } finally { harness.close(); }
});

test("a transient alert refresh error can retain the visible result", async () => {
  const harness = alertHarness();
  try {
    await harness.first.checkNow(); harness.status(500); harness.refresh();
    await expect.poll(() => harness.requests()).toBe(3);
    await expect.poll(() => harness.render().error).not.toBeNull();
    expect(harness.render().alert?.candidates).toHaveLength(1);
  } finally { harness.close(); }
});

for (const throws of [true, false]) test(`report header ${throws ? "transport throw" : "returned error"} returns redacted JSON without caching`, async () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => {
    if (throws) throw new Error("private-transport-detail");
    return { data: null, error: { message: "private-database-detail" } };
  } };
  const module = loadSourceModule<typeof import("../src/app/api/lanflow/reports/[reportId]/route")>("src/app/api/lanflow/reports/[reportId]/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { from: () => query } }) },
  });
  const response = await module.GET(new NextRequest("http://localhost/api/report"), { params: Promise.resolve({ reportId: "ad000000-0000-4000-8000-000000000001" }) });
  expect(response.status).toBe(500);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.json()).toEqual({ error: "ระบบรายงานขัดข้อง กรุณาลองใหม่" });
});

for (const operation of ["list", "deletions", "delete", "wake", "create"] as const) test(`report ${operation} transport failure stays within its JSON contract`, async () => {
  const locationId = "ad000000-0000-4000-8000-000000000001";
  const calls: string[] = [];
  const query = { select: () => query, eq: () => query, order: () => query, limit: () => query,
    maybeSingle: async () => { throw new Error("private-transport-detail"); },
    then: (_resolve: unknown, reject: (error: Error) => void) => reject(new Error("private-transport-detail")),
  };
  const auth = async () => ({ ok: true, auth: { sub: locationId, role: "super_admin", locationIds: [locationId] }, supabase: {
    from: () => query,
    rpc: async (name: string) => { calls.push(name); if (operation === "create" && name === "wake_rubber_queue") return { data: null, error: null }; throw new Error("private-transport-detail"); },
  } });
  const detail = operation === "delete";
  const module = loadSourceModule<{ GET: (r: NextRequest) => Promise<Response>; POST: (r: Request) => Promise<Response>; DELETE: (r: Request, c: { params: Promise<{ reportId: string }> }) => Promise<Response> }>(
    detail ? "src/app/api/lanflow/reports/[reportId]/route.ts" : "src/app/api/lanflow/reports/route.ts", {
      "@/lib/server/auth": { requireAuth: auth, requireSystemManager: auth, hasSystemManagerAccess: () => true },
    });
  const response = detail ? await module.DELETE(new Request("http://localhost/reports"), { params: Promise.resolve({ reportId: locationId }) })
    : operation === "list" || operation === "deletions" ? await module.GET(new NextRequest(`http://localhost/reports?locationId=${locationId}&view=${operation === "list" ? "current" : "deletions"}`))
    : await module.POST(new Request("http://localhost/reports", { method: "POST", body: JSON.stringify({ locationId }) }));
  expect(response.status).toBe(500);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  const body = await response.json(); expect(body.error).toBeTruthy(); expect(JSON.stringify(body)).not.toContain("private-transport-detail");
  if (operation === "wake") expect(calls).toEqual(["wake_rubber_queue"]);
  if (operation === "create") expect(calls).toEqual(["wake_rubber_queue", "create_report_batch"]);
  if (operation === "delete") expect(calls).toEqual(["delete_report_batch"]);
});

test("report entry points contain an authentication outage", async () => {
  const auth = async () => { throw new Error("private authentication diagnostic"); };
  const deps = { "@/lib/server/auth": { requireAuth: auth, requireSystemManager: auth } };
  const list = loadSourceModule<typeof import("../src/app/api/lanflow/reports/route")>("src/app/api/lanflow/reports/route.ts", deps);
  const detail = loadSourceModule<typeof import("../src/app/api/lanflow/reports/[reportId]/route")>("src/app/api/lanflow/reports/[reportId]/route.ts", deps);
  const request = new NextRequest("http://localhost/reports");
  const params = { params: Promise.resolve({ reportId: "ad000000-0000-4000-8000-000000000001" }) };
  for (const operation of [() => list.GET(request), () => list.POST(request), () => detail.GET(request, params), () => detail.DELETE(request, params)]) {
    const response = await operation().catch(() => null);
    expect.soft(response?.status).toBe(500);
    if (response) {
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(JSON.stringify(await response.json())).not.toContain("private authentication diagnostic");
    }
  }
});

test("report mutations only acknowledge valid committed results", async () => {
  const reportId = "ad000000-0000-4000-8000-000000000001";
  const created = { id: reportId, reportNo: "RPT-20261203-001", cutoffAt: "2026-12-03T01:00:00Z", itemCount: 1 };
  const deleted = { id: reportId, reportNo: created.reportNo, status: "deleted" };
  let data: unknown;
  const auth = async () => ({
    ok: true, auth: { sub: reportId, role: "super_admin", locationIds: [reportId] }, supabase: {
      rpc: async (name: string) => ({ data: name === "wake_rubber_queue" ? null : data, error: null }),
    },
  });
  const deps = { "@/lib/server/auth": { requireAuth: auth, requireSystemManager: auth, hasSystemManagerAccess: () => true } };
  const list = loadSourceModule<typeof import("../src/app/api/lanflow/reports/route")>("src/app/api/lanflow/reports/route.ts", deps);
  const detail = loadSourceModule<typeof import("../src/app/api/lanflow/reports/[reportId]/route")>("src/app/api/lanflow/reports/[reportId]/route.ts", deps);
  for (const [operation, receipt, invalid, status] of [
    [() => list.POST(new Request("http://localhost/reports", { method: "POST", body: JSON.stringify({ locationId: reportId }) })),
      created, [null, { ...created, reportNo: " " }, { ...created, itemCount: 0 }], 201],
    [() => detail.DELETE(new Request("http://localhost/reports", { method: "DELETE" }), { params: Promise.resolve({ reportId }) }),
      deleted, [null, { ...deleted, status: "active" }, { ...deleted, id: "ad000000-0000-4000-8000-000000000002" }], 200],
  ] as const) {
    for (data of invalid) {
      const response = await operation();
      expect.soft(response.status).toBe(503);
      expect.soft(await response.json()).toHaveProperty("error");
    }
    data = receipt;
    const response = await operation();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(receipt);
  }
});
