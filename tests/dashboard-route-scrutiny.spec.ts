import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import type { ReactElement, ReactNode } from "react";
import { loadSourceModule } from "./helpers/load-source-module";
import { dashboardSummaryFixture } from "./helpers/dashboard-summary";

const id = "71730000-0000-4000-8000-000000000001";
const other = "71730000-0000-4000-8000-000000000002";
const settings = { intervalMinutes: 10, updatedAt: "2026-12-17T13:00:00Z", updatedByName: null };
const snapshot = { status: "dirty", sourceVersion: 1, snapshotVersion: 0,
  summary: null, calculatedAt: null, manualRequestedAt: null, lastError: null };
const thresholds = { locationId: id, purchaseAverageMin: null, netCashMin: 30000,
  stockItems: [], updatedAt: null, updatedByName: null };
const locations = [{ id, name: "A" }, { id: other, name: "B" }];
const completeSaveReceipt = { settings, thresholds, locations, snapshot };
const input = { locationId: id, intervalMinutes: 10, purchaseAverageMin: null,
  netCashMin: 30000, stockItems: [] };

function fixture(options: { throws?: boolean; authThrows?: boolean; denied?: boolean; data?: unknown; saveData?: unknown; error?: object } = {}) {
  const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
  const rpc = async (name: string, args?: Record<string, unknown>) => {
    calls.push({ name, args });
    if (options.throws) throw new Error("private transport diagnostic");
    if (options.error) return { data: null, error: options.error };
    const data = name === "save_dashboard_manager_config_with_snapshot" && Object.hasOwn(options, "saveData") ? options.saveData
      : Object.hasOwn(options, "data") ? options.data
      : name === "get_dashboard_refresh_settings" ? settings
        : name === "save_dashboard_refresh_interval" ? { ...settings, intervalMinutes: args?.p_interval_minutes }
        : name === "get_dashboard_alert_thresholds" ? { ...thresholds, locationId: args?.p_location_id }
          : name === "save_dashboard_manager_config_with_snapshot" ? completeSaveReceipt : snapshot;
    return { data, error: null };
  };
  const query = { select() { return query; }, eq() { return query; },
    order: async () => ({ data: locations, error: null }) };
  const auth = async () => {
    if (options.authThrows) throw new Error("private auth diagnostic");
    if (options.denied) return { ok: false, response: Response.json({ error: "denied" }, { status: 403 }) };
    return { ok: true, auth: { locationIds: [id] }, supabase: {
      rpc, from: () => query, functions: { invoke: async () => {
        if (options.throws) throw new Error("private transport diagnostic");
        return { data: Object.hasOwn(options, "data") ? options.data : { ...snapshot, status: "queued", requestedVersion: 1 }, error: options.error ?? null };
      } },
    } };
  };
  const dependencies = { "@/lib/server/auth": {
    requireAuth: auth, requireSystemManager: auth, requireRoleOrSystemManager: auth, hasSystemManagerAccess: () => true,
  } };
  const config = loadSourceModule<typeof import("../src/app/api/lanflow/dashboard/config/route")>(
    "src/app/api/lanflow/dashboard/config/route.ts", dependencies, { console: { error() {} } });
  const interval = loadSourceModule<typeof import("../src/app/api/lanflow/dashboard/config/interval/route")>(
    "src/app/api/lanflow/dashboard/config/interval/route.ts", dependencies);
  const refresh = loadSourceModule<typeof import("../src/app/api/lanflow/dashboard/refresh/route")>(
    "src/app/api/lanflow/dashboard/refresh/route.ts", dependencies, { console: { error() {} } });
  const branches = loadSourceModule<typeof import("../src/app/api/lanflow/dashboard/branch-summaries/route")>(
    "src/app/api/lanflow/dashboard/branch-summaries/route.ts", dependencies, { console: { error() {} } });
  const snapshots = loadSourceModule<typeof import("../src/app/api/lanflow/dashboard/snapshot/route")>(
    "src/app/api/lanflow/dashboard/snapshot/route.ts", dependencies, { console: { error() {} } });
  return { config, interval, refresh, branches, snapshots, calls };
}
const request = (method = "GET", body: unknown = input, query = `?locationId=${id}`) =>
  new NextRequest(`http://localhost/api/lanflow/dashboard/config${query}`, {
    method, ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });

test("control: nullable thresholds are valid reads and refresh accepts a version receipt", async () => {
  const f = fixture();
  expect((await f.config.GET(request())).status).toBe(200);
  expect((await f.refresh.POST(request("POST", { locationId: id }))).status).toBe(202);
});

test("saving only an interval preserves a disabled purchase threshold", async () => {
  const f = fixture();
  expect((await f.config.PUT(request("PUT"))).status).toBe(200);
  expect(f.calls.find(c => c.name === "save_dashboard_manager_config_with_snapshot")?.args?.p_purchase_average_min).toBeNull();
});

test("a save reads the body branch even without a query or with another query branch", async () => {
  for (const query of ["", `?locationId=${other}`]) {
    const f = fixture();
    const response = await f.config.PUT(request("PUT", input, query));
    expect(response.status).toBe(200);
    expect((await response.json()).thresholds.locationId).toBe(id);
  }
});

test("invalid numeric JSON types cannot silently become zero thresholds", async () => {
  for (const bad of [false, "", [], {}, "30000"]) {
    const f = fixture();
    expect((await f.config.PUT(request("PUT", { ...input, netCashMin: bad }))).status).toBe(400);
    expect(f.calls).toHaveLength(0);
  }
});

test("duplicate stock thresholds are rejected before any write", async () => {
  const f = fixture();
  const productId = "717a0000-0000-4000-8000-000000000001";
  expect((await f.config.PUT(request("PUT", { ...input, stockItems: [
    { productId, minimumBalance: 1 }, { productId: productId.toUpperCase(), minimumBalance: 2 },
  ] }))).status).toBe(400);
  expect(f.calls).toHaveLength(0);
});

test("config save does not expose raw database failures as client validation", async () => {
  const f = fixture({ error: { code: "XX000", message: "private relation and SQL diagnostic" } });
  const response = await f.config.PUT(request("PUT"));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private relation");
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("missing config data is unavailable rather than a successful partial object", async () => {
  for (const data of [null, {}, []]) expect((await fixture({ data }).config.GET(request())).status).toBe(503);
});

test("malformed refresh receipts cannot acknowledge accepted work", async () => {
  for (const data of [null, {}, { requestedVersion: 0 }, { requestedVersion: "1" }]) {
    expect((await fixture({ data }).refresh.POST(request("POST", { locationId: id }))).status).toBe(503);
  }
});

for (const authThrows of [true, false]) test(`transport rejects remain opaque (auth=${authThrows})`, async () => {
  const f = fixture({ authThrows, throws: !authThrows });
  for (const invoke of [() => f.config.GET(request()), () => f.config.PUT(request("PUT")),
    () => f.refresh.POST(request("POST", { locationId: id }))]) {
    const response = await invoke();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
  }
  if (authThrows) {
    const response = await f.branches.GET(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private");
  }
});

test("snapshot controls preserve initial loading and complete successful calculations", async () => {
  for (const data of [snapshot, { ...snapshot, status: "ready", snapshotVersion: 1,
    calculatedAt: settings.updatedAt, summary: dashboardSummaryFixture(123) }]) {
    const response = await fixture({ data }).snapshots.GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(data);
  }
});

test("snapshot validates paired kip totals and ready versions while accepting legacy data", async () => {
  const summary = dashboardSummaryFixture(123);
  const ready = { ...snapshot, status: "ready", snapshotVersion: 1, calculatedAt: settings.updatedAt, summary };
  const cashTodayKip = { income: 0, expense: 500, net: -500 };
  const current = { ...summary, netCashFlowKip: -500, cashTodayKip };
  for (const data of [ready, { ...ready, summary: current }, { ...ready, status: "dirty", sourceVersion: 2 }]) {
    expect((await fixture({ data }).snapshots.GET(request())).status).toBe(200);
  }
  for (const patch of [{ sourceVersion: 2 }, { calculatedAt: null }, { isOverdue: true },
    { summary: { ...summary, cashTodayKip } }, { summary: { ...summary, netCashFlowKip: 0 } },
    { summary: { ...current, netCashFlowKip: "500" } }, { summary: { ...current, cashTodayKip: { net: 0 } } }]) {
    expect.soft((await fixture({ data: { ...ready, ...patch } }).snapshots.GET(request())).status, JSON.stringify(patch)).toBe(503);
  }
});

test("incomplete snapshots fail closed rather than stop client polling with success", async () => {
  for (const data of [null, {}, [], { ...snapshot, status: ["dirty"] },
    { ...snapshot, sourceVersion: "1" }, { ...snapshot, snapshotVersion: 2 },
    { ...snapshot, summary: {} }, { ...snapshot, status: "ready" },
    { ...snapshot, calculatedAt: "not-a-date" },
    { ...snapshot, summary: { ...dashboardSummaryFixture(0), stock: { items: null } } }]) {
    const response = await fixture({ data }).snapshots.GET(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store");
  }
});

test("snapshot rejects partial branch receipt metrics and keeps legacy snapshots that omit them", async () => {
  const summary = dashboardSummaryFixture(123);
  const ready = { ...snapshot, status: "ready", snapshotVersion: 1, calculatedAt: settings.updatedAt };
  const legacy = { ...summary, rubberRemaining: { ...summary.rubberRemaining, branchReceipts: undefined } };
  expect((await fixture({ data: { ...ready, summary: legacy } }).snapshots.GET(request())).status).toBe(200);
  const broken = { ...summary, rubberRemaining: { ...summary.rubberRemaining, branchReceipts: { crossBranch: {} } } };
  const response = await fixture({ data: { ...ready, summary: broken } }).snapshots.GET(request());
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("large dashboard requests stop before upstream mutation", async () => {
  const f = fixture();
  expect((await f.config.PUT(request("PUT", { ...input, unused: "x".repeat(128 * 1024) }))).status).toBe(413);
  expect((await f.refresh.POST(request("POST", { locationId: id, unused: "x".repeat(4 * 1024) }))).status).toBe(413);
  expect(f.calls).toHaveLength(0);
});

test("permission revocation during a save remains forbidden and opaque", async () => {
  for (const error of [{ code: "42501", message: "private policy diagnostic" },
    { code: "P0001", message: "FORBIDDEN: private function diagnostic" }]) {
    const response = await fixture({ error }).config.PUT(request("PUT"));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("private");
  }
});

test("a missing save receipt cannot be hidden by a later successful read", async () => {
  for (const saveData of [null, {}, { settings, thresholds: null }]) {
    const f = fixture({ saveData });
    expect((await f.config.PUT(request("PUT"))).status).toBe(503);
    expect(f.calls.map(c => c.name)).toEqual(["save_dashboard_manager_config_with_snapshot"]);
  }
});

test("config returns the committed interval and thresholds even if a second manager has since edited them", async () => {
  const saved = { ...completeSaveReceipt, settings: { ...settings, intervalMinutes: 20 }, thresholds: { ...thresholds, netCashMin: 12000 } };
  const f = fixture({ saveData: saved });
  const response = await f.config.PUT(request("PUT", { ...input, intervalMinutes: 20, netCashMin: 12000 }));
  expect(response.status).toBe(200);
  expect.soft(await response.json()).toMatchObject({ ...saved.settings, thresholds: saved.thresholds, snapshot });
  expect(f.calls.map(c => c.name)).toEqual(["save_dashboard_manager_config_with_snapshot"]);
});

test("config acknowledges a complete committed receipt without a second read", async () => {
  const committed = { settings, thresholds, snapshot, locations: [{ id, name: "A" }] };
  const f = fixture({ saveData: committed, data: null });
  const response = await f.config.PUT(request("PUT"));
  expect.soft(response.status).toBe(200);
  expect.soft(await response.json()).toEqual({ ...settings, thresholds, snapshot, locations: committed.locations });
  expect(f.calls.map(c => c.name)).toHaveLength(1);
});

test("a valid-looking receipt for other values cannot acknowledge an interval or threshold save", async () => {
  const changed = { ...settings, intervalMinutes: 30 };
  expect.soft((await fixture({ data: changed }).interval.PUT(request("PUT"))).status).toBe(503);
  for (const saveData of [
    { ...completeSaveReceipt, settings: changed },
    { ...completeSaveReceipt, thresholds: { ...thresholds, netCashMin: 40000 } },
    { ...completeSaveReceipt, thresholds: { ...thresholds, purchaseAverageMin: 0 } },
  ]) {
    const f = fixture({ saveData });
    expect.soft((await f.config.PUT(request("PUT"))).status).toBe(503);
  }
  const productId = "717a0000-0000-4000-8000-000000000001";
  const item = { productId, name: "A", unit: "kg", minimumBalance: null };
  const body = { ...input, stockItems: [{ productId: productId.toUpperCase(), minimumBalance: null }] };
  for (const [stockItems, status] of [[[item], 200], [[], 503], [[{ ...item, minimumBalance: 0 }], 503]] as const) {
    const f = fixture({ saveData: { ...completeSaveReceipt, thresholds: { ...thresholds, stockItems } } });
    expect.soft((await f.config.PUT(request("PUT", body))).status).toBe(status);
  }
});

test("config distinguishes changed access and inactive records from a database outage", async () => {
  for (const [message, status] of [
    ["ไม่มีสิทธิ์จัดการ Dashboard", 403], ["ไม่พบสาขาที่เปิดใช้งาน", 400], ["private diagnostic", 503],
  ] as const) {
    const f = fixture({ error: { code: "P0001", message } });
    const response = await f.config.GET(request());
    expect.soft(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("private");
  }
  const f = fixture({ error: { code: "P0001", message: "ไม่พบสินค้าที่เปิดใช้งาน" } });
  expect((await f.config.PUT(request("PUT", { ...input, stockItems: [{ productId: other, minimumBalance: 10 }] }))).status).toBe(400);
});

function findElement(node: ReactNode, type: string, label?: string): ReactElement<{
  children?: ReactNode;
  disabled?: boolean;
  value?: number;
  onClick: () => Promise<void>;
  onChange: (event: { target: { value: string } }) => void;
}> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const result = findElement(child, type, label);
      if (result) return result;
    }
  }
  if (node && typeof node === "object" && "type" in node && "props" in node) {
    const element = node as NonNullable<ReturnType<typeof findElement>>;
    const children = element.props.children;
    if (element.type === type && (!label || children === label || (Array.isArray(children) && children.includes(label)))) return element;
    return findElement(children, type, label);
  }
}

function dashboardHarness(options: {
  fetch: (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) => Promise<Response>;
  configure?: boolean;
}) {
  const state: unknown[] = [], refs: Array<{ current: unknown }> = [];
  const effects: Array<{ deps: unknown[]; cleanup?: void | (() => void) }> = [];
  const commits: Array<() => void> = [];
  const toasts: string[] = [], refreshed: string[] = [];
  let cursor = 0, effectIndex = 0, refIndex = 0;
  let locationId = id;
  let snapshotData: { status: string; sourceVersion: number; snapshotVersion: number; summary: null;
    calculatedAt: string | null; manualRequestedAt: string | null; lastError: string | null } = snapshot;
  let target: number | null = null;
  const effect = (run: () => void | (() => void), deps: unknown[]) => {
    const i = effectIndex++;
    const previous = effects[i];
    if (previous && deps.length === previous.deps.length && deps.every((dep, j) => Object.is(dep, previous.deps[j]))) return;
    commits.push(() => { previous?.cleanup?.(); effects[i] = { deps, cleanup: run() }; });
  };
  const { Dashboard } = loadSourceModule<typeof import("../src/components/dashboard/Dashboard")>(
    "src/components/dashboard/Dashboard.tsx", {
      react: {
        useEffect: effect,
        useLayoutEffect: effect,
        useRef: (initial: unknown) => {
          const i = refIndex++;
          return refs[i] ?? (refs[i] = { current: initial });
        },
        useState: (initial: unknown) => {
          const i = cursor++;
          if (!(i in state)) state[i] = initial;
          return [state[i], (next: unknown) => { state[i] = typeof next === "function" ? next(state[i]) : next; }];
        },
      },
      sonner: { toast: {
        success: (message: string) => toasts.push(message),
        error: (message: string) => toasts.push(message),
      } },
      "@/lib/auth-fetch": {
        assertApiResponse: async (response: Response) => { if (!response.ok) throw new Error(String(response.status)); },
        authFetch: options.fetch,
      },
      "@/hooks/useDashboardOverview": {
        useDashboardSnapshot: (location: string, _online: boolean, version: number | null) => {
          target = version;
          return { data: snapshotData, refetch: async () => { refreshed.push(location); } };
        },
        useDashboardMoneyHistory: () => ({}),
      },
      "./HistoryPagination": {},
      "./CassavaDashboardSummary": {},
      "@/components/income-expense/ApprovalOperationBadge": {},
    }, { window: { setTimeout: () => 1, clearTimeout() {} } },
  );
  const render = (nextLocation = locationId) => {
    locationId = nextLocation;
    cursor = 0; effectIndex = 0; refIndex = 0;
    const view = Dashboard({
      selectedLocation: { id: locationId, name: locationId } as Parameters<typeof Dashboard>[0]["selectedLocation"],
      online: true, canConfigureDashboard: options.configure ?? false, canRequestDashboardRefresh: true,
    });
    commits.splice(0).forEach(commit => commit());
    return view;
  };
  return { render, refreshed, toasts, target: () => target,
    setSnapshot: (data: typeof snapshotData) => { snapshotData = data; } };
}

test("the interval control never submits branch thresholds loaded before another edit", async () => {
  const { config, interval, calls } = fixture();
  const { render } = dashboardHarness({ configure: true, fetch: async (path, init) => {
    const req = new NextRequest(`http://localhost${path}`, init);
    const route = req.nextUrl.pathname.endsWith("/interval") ? interval : config;
    return req.method === "PUT" ? route.PUT(req) : route.GET(req);
  } });
  render();
  await expect.poll(() => findElement(render(), "input")?.props.value).toBe(10);
  findElement(render(), "input")?.props.onChange({ target: { value: "20" } });
  const save = findElement(render(), "button", "บันทึกรอบ");
  expect(save).toBeDefined();
  await save!.props.onClick();
  expect(calls).toEqual([
    { name: "get_dashboard_refresh_settings", args: undefined },
    { name: "save_dashboard_refresh_interval", args: { p_interval_minutes: 20 } },
  ]);
  expect(findElement(render(), "input")?.props.value).toBe(20);
});

test("an interval save finishing after manager access was lost cannot replace newly loaded settings", async () => {
  let finish!: (response: Response) => void;
  let savedMinutes = 10;
  const options = { configure: true, fetch: async (_path: string, init?: { method?: string }) =>
    init?.method === "PUT" ? new Promise<Response>(resolve => { finish = resolve; }) : Response.json({ intervalMinutes: savedMinutes }) };
  const h = dashboardHarness(options);
  const displayed = () => findElement(h.render(), "input")?.props.value;
  await expect.poll(displayed).toBe(10);
  findElement(h.render(), "input")!.props.onChange({ target: { value: "20" } });
  const saving = findElement(h.render(), "button", "บันทึกรอบ")!.props.onClick();
  options.configure = false;
  h.render();
  savedMinutes = 30;
  options.configure = true;
  await expect.poll(displayed).toBe(30);
  finish(Response.json({ intervalMinutes: 20 }));
  await saving;
  expect.soft(displayed()).toBe(30);
  expect(h.toasts).toEqual([]);
});

for (const oldStatus of [202, 503]) test(`a late refresh response (${oldStatus}) cannot change the next branch's refresh`, async () => {
  const pending: Array<(response: Response) => void> = [];
  const h = dashboardHarness({ fetch: async () => new Promise(resolve => pending.push(resolve)) });
  h.render();
  const refresh = () => findElement(h.render(), "button", "คำนวณสาขานี้ใหม่")!.props.onClick();
  const old = refresh();
  h.render(other);
  const current = refresh();
  pending[1](Response.json({ requestedVersion: 4 }, { status: 202 }));
  await current;
  h.render();
  expect(h.target()).toBe(4);

  pending[0](Response.json({ requestedVersion: 2 }, { status: oldStatus }));
  await old;
  const view = h.render();
  expect(h.target()).toBe(4);
  expect(findElement(view, "button", "กำลังคำนวณ…")?.props.disabled).toBe(true);
  expect(h.refreshed).toEqual([other]);
  expect(h.toasts).toEqual([]);
});

test("a retry ignores the previous version's failure but handles a failure of the requested version", async () => {
  const h = dashboardHarness({ fetch: async () => Response.json({ requestedVersion: 3 }, { status: 202 }) });
  const failed = { ...snapshot, status: "failed", sourceVersion: 2, lastError: "old attempt failed" };
  h.setSnapshot(failed);
  h.render();
  await findElement(h.render(), "button", "คำนวณสาขานี้ใหม่")!.props.onClick();
  h.render();
  h.render();
  expect(h.toasts).toEqual([]);
  expect(h.target()).toBe(3);

  h.setSnapshot({ ...failed, sourceVersion: 3, lastError: "current attempt failed" });
  h.render();
  expect(h.toasts).toEqual(["current attempt failed"]);
  expect(findElement(h.render(), "button", "คำนวณสาขานี้ใหม่")?.props.disabled).toBe(false);
});

test("interval requests enforce manager access and validate the body before saving", async () => {
  const denied = fixture({ denied: true });
  const put = (value: unknown) => request("PUT", value, "");
  expect((await denied.interval.GET(request())).status).toBe(403);
  expect((await denied.interval.PUT(put({ intervalMinutes: 20 }))).status).toBe(403);
  expect(denied.calls).toEqual([]);

  const f = fixture();
  for (const intervalMinutes of ["20", 9, 1441, 10.5, null]) {
    expect((await f.interval.PUT(put({ intervalMinutes }))).status).toBe(400);
  }
  expect((await f.interval.PUT(put({ intervalMinutes: 20, padding: "x".repeat(4096) }))).status).toBe(413);
  expect(f.calls).toEqual([]);
});

test("interval reads and saves reject invalid receipts and hide upstream failures", async () => {
  for (const [options, status] of [
    [{ data: null }, 503],
    [{ authThrows: true }, 503],
    [{ throws: true }, 503],
    [{ error: { code: "XX000", message: "private relation diagnostic" } }, 503],
    [{ error: { code: "P0001", message: "ไม่มีสิทธิ์จัดการ Dashboard" } }, 403],
  ] as const) {
    const { interval } = fixture(options);
    for (const response of [await interval.GET(request()), await interval.PUT(request("PUT"))]) {
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.text()).not.toContain("private");
    }
  }
});
