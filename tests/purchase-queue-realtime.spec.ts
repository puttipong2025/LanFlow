import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

test("API failures retain public route messages and their HTTP status", async () => {
  const auth = loadSourceModule<typeof import("../src/lib/auth-fetch")>("src/lib/auth-fetch.ts", {});
  for (const [payload, expected] of [
    [{ error: "กรุณานับเงินก่อนดำเนินการ" }, "กรุณานับเงินก่อนดำเนินการ"],
    [{ errorMessage: "ราคาเกินเพดานอนุมัติ" }, "ราคาเกินเพดานอนุมัติ"],
    [{ error: {}, errorMessage: "ไม่มีสิทธิ์ตรวจราคา" }, "ไม่มีสิทธิ์ตรวจราคา"],
    [{ error: "", errorMessage: "เชื่อมต่อใหม่อีกครั้ง" }, "เชื่อมต่อใหม่อีกครั้ง"],
    [null, "Service Unavailable"],
    [{ error: { unexpected: true } }, "Service Unavailable"],
  ] as const) {
    const response = Response.json(payload, { status: 503, statusText: "Service Unavailable" });
    const error = await auth.assertApiResponse(response).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(auth.ApiResponseError);
    expect(error).toMatchObject({ status: 503, message: expected });
  }
  await auth.assertApiResponse(Response.json(null));
  const plain = new Response("ระบบกำลังปรับปรุง", { status: 503 });
  await expect(Promise.resolve(auth.assertApiResponse(plain))).rejects.toMatchObject({ status: 503, message: "ระบบกำลังปรับปรุง" });
});

test("reconnect sends central work without invoking empty or duplicate legacy uploaders", async () => {
  let central = 0, legacy = 0, income = 0;
  const hook = loadSourceModule<typeof import("../src/hooks/useLanFlowOfflineSyncCoordinator")>(
    "src/hooks/useLanFlowOfflineSyncCoordinator.ts", {
      react: { useEffect: (fn: () => void) => fn() }, sonner: { toast: {} },
      "@tanstack/react-query": { useQueryClient: () => ({}) },
      "@/hooks/useBusinessCacheStatus": { useBusinessCacheStatus: () => {} },
      "@/lib/connectivity": { isDeviceOnline: () => true, subscribeConnectivity: () => () => {} },
      "@/lib/rubber-bills/background-notifications": { registerRubberBackgroundNotifications: () => () => {} },
      "@/hooks/useRubberBills": { syncPendingRubberBills: async () => { legacy++; } },
      "@/hooks/useIncomeExpense": { syncPendingIncomeExpense: async () => { income++; } },
      "@/lib/income-expense/background-sync": { runIncomeExpenseBackground: async () => {} },
      "@/lib/income-expense/background-command": { isIncomeExpenseBackgroundCommand: () => false },
      "@/lib/idb-queue": { getPendingEvents: async ({ entity }: { entity: string }) =>
        entity === "rubber_bills" ? [{ entity, status: "pending", payload: { centralQueue: true } }] : [] },
      "@/lib/rubber-bills/central-sync": {
        runRubberCentralQueue: async () => { central++; },
        isCentralRubberEvent: (event: { payload: { centralQueue?: boolean } }) => event.payload.centralQueue === true,
        subscribeRubberQueueActivity: () => () => {},
      },
    }, { window: new EventTarget(), document: new EventTarget(), setTimeout: () => 1, clearTimeout: () => {},
      setInterval: () => 1, clearInterval: () => {} });
  hook.useLanFlowOfflineSyncCoordinator({ ownerUserId: "owner", locationId: "branch" });
  await new Promise(resolve => setImmediate(resolve));
  expect(central).toBe(1); expect(legacy).toBe(0); expect(income).toBe(0);
});

test("concurrent queue session checks share a request and later checks observe account changes", async () => {
  let calls = 0;
  let finish!: (response: Response) => void;
  const auth = loadSourceModule<typeof import("../src/lib/auth-fetch")>("src/lib/auth-fetch.ts", {
    "@/lib/network-abort": { abortableFetch: () => { calls++; return new Promise<Response>(resolve => { finish = resolve; }); } },
  });
  const first = auth.canSyncCurrentSession("owner", "branch-a", { background: true });
  const second = auth.canSyncCurrentSession("owner", "branch-b", { background: true });
  expect(calls).toBe(1);
  finish(Response.json({ profile: { id: "owner", role: "admin", locationIds: ["branch-a", "branch-b"] } }));
  expect(await Promise.all([first, second])).toEqual([true, true]);
  const next = auth.canSyncCurrentSession("owner", "branch-a", { background: true });
  expect(calls).toBe(2);
  finish(Response.json({ profile: { id: "new-owner", role: "admin", locationIds: ["branch-a"] } }));
  expect(await next).toBe(false);
});

test("auth recovery pauses a concurrent queue check and a purchase write until manually cleared", async () => {
  const urls: string[] = [];
  let finish!: (response: Response) => void;
  const auth = loadSourceModule<typeof import("../src/lib/auth-fetch")>("src/lib/auth-fetch.ts", {
    "@/lib/network-abort": {
      abortableFetch: (url: string) => {
        urls.push(url);
        return url === "/api/auth/me" ? new Promise<Response>((resolve) => { finish = resolve; }) : Promise.resolve(Response.json({}));
      },
    },
  });
  const running = auth.canSyncCurrentSession("owner", "branch");
  auth.setAuthRecoveryPending(true);
  finish(Response.json({ profile: { id: "owner", role: "admin", locationIds: ["branch"] } }));
  expect(await running).toBe(false);
  expect(await auth.canSyncCurrentSession("owner", "branch")).toBe(false);
  const request = { method: "POST" };
  expect((await auth.authFetch("/api/lanflow/rubber-bills/queue", request)).status).toBe(503);
  expect(urls).toEqual(["/api/auth/me"]);
  auth.setAuthRecoveryPending(false);
  expect((await auth.authFetch("/api/lanflow/rubber-bills/queue", request)).status).toBe(200);
});

for (const boundary of ["session", "realtime-auth"] as const) {
  for (const outcome of ["obsolete-reject", "obsolete-resolve", "current-reject"] as const)
  test(`${boundary} startup ${outcome} preserves the current subscription state`, async () => {
    let cleanup: (() => void) | undefined;
    let connected = false, sessionCalls = 0, authCalls = 0, subscriptions = 0;
    let rejectOld!: (error: Error) => void;
    const session = { data: { session: { user: { id: "owner" }, access_token: "test" } } };
    let resolveOld!: (value: typeof session) => void;
    const held = new Promise<typeof session>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
    const doc = new EventTarget();
    Object.defineProperty(doc, "hidden", { value: false });
    const win = new EventTarget();
    const channel = {
      on: () => channel,
      subscribe: (callback: (status: string) => void) => { subscriptions++; callback("SUBSCRIBED"); return channel; },
    };
    const client = {
      auth: {
        getSession: async () => { sessionCalls++; return boundary === "session" && sessionCalls === 1 ? held : session; },
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      realtime: { setAuth: async () => { authCalls++; if (boundary === "realtime-auth" && authCalls === 1) await held; } },
      channel: () => channel, removeChannel: async () => {},
    };
    const hook = loadSourceModule<typeof import("../src/hooks/usePurchaseQueueRealtime")>(
      "src/hooks/usePurchaseQueueRealtime.ts", {
        react: { useEffect: (effect: () => () => void) => { cleanup = effect(); },
          useState: () => [false, (value: boolean) => { connected = value; }] },
        "@/lib/supabase-browser": { createSupabaseBrowserClient: () => client },
      }, { document: doc, window: win, setTimeout: () => 1, clearTimeout: () => {} });
    hook.usePurchaseQueueRealtime("owner", "branch", "cassava", true, () => {});
    await new Promise(resolve => setImmediate(resolve));
    if (outcome !== "current-reject") {
      win.dispatchEvent(new Event("online"));
      await new Promise(resolve => setImmediate(resolve));
      expect(subscriptions).toBe(1);
      expect(connected).toBe(true);
    }
    if (outcome === "obsolete-resolve") resolveOld(session);
    else rejectOld(new Error("startup failed"));
    await new Promise(resolve => setImmediate(resolve));
    try {
      expect(connected).toBe(outcome !== "current-reject");
      expect(subscriptions).toBe(outcome === "current-reject" ? 0 : 1);
    }
    finally { cleanup?.(); }
  });
}

test("visible scoped subscription refreshes once per burst and removes listeners when hidden or unmounted", async () => {
  let hidden = false, cleanup: (() => void) | undefined;
  let signal = () => {}, subscribed = (_: string) => {};
  let authChanged = (_event: string, _session: unknown) => {};
  let reads = 0, removed = 0, unsubscribed = 0;
  const topics: string[] = [];
  const timers = new Map<number, () => void>();
  const doc = new EventTarget();
  Object.defineProperty(doc, "hidden", { get: () => hidden });
  const win = new EventTarget();
  const channel = { on: (_: unknown, __: unknown, cb: () => void) => { signal = cb; return channel; },
    subscribe: (cb: (status: string) => void) => { subscribed = cb; return channel; } };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "owner" }, access_token: "test" } } }),
      onAuthStateChange: (callback: typeof authChanged) => {
        authChanged = callback;
        return { data: { subscription: { unsubscribe: () => { unsubscribed++; } } } };
      } },
    realtime: { setAuth: async () => {} },
    channel: (topic: string) => { topics.push(topic); return channel; },
    removeChannel: async () => { removed++; },
  };
  const hook = loadSourceModule<typeof import("../src/hooks/usePurchaseQueueRealtime")>(
    "src/hooks/usePurchaseQueueRealtime.ts", {
      react: { useEffect: (effect: () => () => void) => { cleanup = effect(); }, useState: () => [false, () => {}] },
      "@/lib/supabase-browser": { createSupabaseBrowserClient: () => client },
    }, { document: doc, window: win, setTimeout: (cb: () => void) => { const id = timers.size + 1; timers.set(id, cb); return id; },
      clearTimeout: (id: number) => timers.delete(id) });
  hook.usePurchaseQueueRealtime("owner", "branch", "cassava", true, () => { reads++; });
  await new Promise(resolve => setImmediate(resolve));
  expect(topics).toEqual(["purchase-queue:branch:cassava"]);
  subscribed("SUBSCRIBED"); signal(); signal();
  expect(timers.size).toBe(1);
  [...timers.values()].forEach(cb => cb()); timers.clear();
  expect(reads).toBe(1);
  hidden = true; doc.dispatchEvent(new Event("visibilitychange"));
  expect(removed).toBe(1);
  signal(); expect(timers.size).toBe(0);
  hidden = false; doc.dispatchEvent(new Event("visibilitychange"));
  await new Promise(resolve => setImmediate(resolve));
  expect(topics).toHaveLength(2);
  authChanged("SIGNED_OUT", null);
  signal();
  expect(timers.size).toBe(0);
  cleanup?.();
  expect(removed).toBe(2); expect(unsubscribed).toBe(1);
  subscribed("SUBSCRIBED"); signal();
  expect(timers.size).toBe(0);
});
