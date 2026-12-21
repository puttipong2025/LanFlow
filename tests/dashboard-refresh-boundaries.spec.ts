import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const locationId = "717a0000-0000-4000-8000-000000000001";
const queued = { status: "queued", sourceVersion: 2, snapshotVersion: 1, requestedVersion: 2 };
const base = "http://local-supabase.test";

function harness(results: {
  auth?: () => Response;
  queue?: () => Response;
  edge?: () => Response;
  expire?: "route" | "auth" | "queue";
} = {}) {
  const calls: string[] = [];
  const background: Promise<unknown>[] = [];
  const edgeDeadline = new AbortController();
  const upstreamSignals: Array<AbortSignal | null | undefined> = [];
  const caller = new AbortController();
  const signals = {
    any: AbortSignal.any.bind(AbortSignal),
    timeout: () => edgeDeadline.signal,
  };
  let handler: (request: Request) => Promise<Response>;
  loadSourceModule("supabase/functions/dashboard-refresh/index.ts", {}, {
    Deno: {
      env: { get: (name: string) => name === "SUPABASE_URL" ? base : "test-anon-key" },
      serve: (fn: typeof handler) => { handler = fn; },
    },
    EdgeRuntime: { waitUntil: (promise: Promise<unknown>) => background.push(promise) },
    AbortSignal: signals,
    fetch: async (url: string, init?: RequestInit) => {
      const operation = url.slice(url.lastIndexOf("/") + 1);
      calls.push(operation);
      upstreamSignals.push(init?.signal);
      if ((results.expire === "auth" && operation === "user")
        || (results.expire === "queue" && operation === "queue_dashboard_refresh")) {
        edgeDeadline.abort(new Error("private upstream deadline"));
      }
      init?.signal?.throwIfAborted();
      switch (operation) {
        case "user": return results.auth?.() ?? Response.json({ id: "user-test" });
        case "queue_dashboard_refresh": return results.queue?.() ?? Response.json(queued);
        case "claim_dashboard_refresh_now": return Response.json({ ...queued, claimedVersion: 2 });
        case "rebuild_dashboard_refresh_now": return Response.json({ ...queued, status: "ready", snapshotVersion: 2 });
        default: throw new Error("Unexpected RPC");
      }
    },
    console: { error() {} },
  });
  let edgeStatus: number | null = null;
  const client = createClient(base, "test-anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      init?.signal?.throwIfAborted();
      const response = results.edge?.() ?? await handler(new Request(input, init));
      edgeStatus = response.status;
      return response;
    } },
  });
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/dashboard/refresh/route")>(
    "src/app/api/lanflow/dashboard/refresh/route.ts", {
      "@/lib/server/auth": {
        requireRoleOrSystemManager: async () => ({ ok: true, auth: { locationIds: [locationId] }, supabase: client }),
        hasSystemManagerAccess: () => false,
      },
    }, { AbortSignal: {
      any: signals.any,
      timeout: () => results.expire === "route" ? AbortSignal.abort(new Error("private invocation deadline")) : new AbortController().signal,
    } },
  );
  const post = (requestedLocationId = locationId) => route.POST(new NextRequest("http://localhost/api/lanflow/dashboard/refresh", {
    method: "POST", body: JSON.stringify({ locationId: requestedLocationId }), signal: caller.signal,
  }));
  return { post, calls, background, caller, upstreamSignals, edgeStatus: () => edgeStatus };
}

test("a valid queue receipt passes through Next and starts one background rebuild", async () => {
  const h = harness();
  const response = await h.post();
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual(queued);
  expect(h.background).toHaveLength(1);
  h.caller.abort();
  await Promise.all(h.background);
  expect(h.calls).toEqual(["user", "queue_dashboard_refresh", "claim_dashboard_refresh_now", "rebuild_dashboard_refresh_now"]);
  expect(h.upstreamSignals[0]).toBeInstanceOf(AbortSignal);
  expect(h.upstreamSignals[1]).toBe(h.upstreamSignals[0]);
  expect(h.upstreamSignals.slice(2)).toEqual([undefined, undefined]);
});

test("an assigned Admin can refresh with an uppercase UUID while another branch stays forbidden", async () => {
  const h = harness();
  expect((await h.post("717b0000-0000-4000-8000-000000000001")).status).toBe(403);
  expect(h.calls).toEqual([]);
  expect((await h.post(locationId.toUpperCase())).status).toBe(202);
  await Promise.all(h.background);
  expect(h.calls).toContain("queue_dashboard_refresh");
});

test("an Auth outage at the Edge never becomes an invalid session", async () => {
  for (const auth of [
    () => Response.json({ error: "private Auth diagnostic" }, { status: 503 }),
    () => { throw new Error("private network diagnostic"); },
  ]) {
    const h = harness({ auth });
    const response = await h.post();
    expect.soft(h.edgeStatus()).toBe(503);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
    expect(h.calls).toEqual(["user"]);
    expect(h.background).toHaveLength(0);
  }
});

test("queue outages and malformed receipts never become a denial or start background work", async () => {
  for (const queue of [
    () => Response.json({ code: "XX000", message: "private database diagnostic" }, { status: 500 }),
    () => { throw new Error("private network diagnostic"); },
    ...[null, { requestedVersion: true }, { requestedVersion: "2" }].map(data => () => Response.json(data)),
  ]) {
    const h = harness({ queue });
    const response = await h.post();
    expect.soft(h.edgeStatus()).toBe(503);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("private");
    expect(h.background).toHaveLength(0);
  }
});

test("a queue receipt must identify the pending version before starting background work", async () => {
  for (const patch of [{ requestedVersion: 3 }, { requestedVersion: 1 }, { snapshotVersion: 2 },
    { status: "ready" }, { sourceVersion: "2" }, { snapshotVersion: -1 }]) {
    const h = harness({ queue: () => Response.json({ ...queued, ...patch }) });
    const response = await h.post();
    expect.soft(response.status, JSON.stringify(patch)).toBe(503);
    expect.soft(h.background).toHaveLength(0);
    expect.soft(h.calls).toEqual(["user", "queue_dashboard_refresh"]);
    await Promise.all(h.background);
  }
});

test("Next also rejects an inconsistent receipt from a previously deployed Edge", async () => {
  const h = harness({ edge: () => Response.json({ ...queued, requestedVersion: 999 }, { status: 202 }) });
  const response = await h.post();
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("confirmed session and branch denials keep their status through both endpoints", async () => {
  const expired = harness({ auth: () => Response.json({ message: "private session diagnostic" }, { status: 401 }) });
  const forbidden = harness({ queue: () => Response.json({
    code: "P0001", message: "ไม่มีสิทธิ์คำนวณ Dashboard สำหรับสาขานี้",
  }, { status: 400 }) });
  for (const [h, status] of [[expired, 401], [forbidden, 403]] as const) {
    const response = await h.post();
    expect.soft(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("private");
    expect(h.background).toHaveLength(0);
  }
  const legacy = harness({ edge: () => Response.json({ error: "refresh_forbidden" }, { status: 403 }) });
  expect((await legacy.post()).status).toBe(503);
});

test("an expired Edge invocation and a cancelled caller do not start work", async () => {
  const expired = harness({ expire: "route" });
  const cancelled = harness();
  cancelled.caller.abort();
  for (const h of [expired, cancelled]) {
    const response = await h.post();
    expect.soft(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("3");
    expect(await response.text()).not.toContain("private");
    expect(h.calls).toEqual([]);
    expect(h.background).toHaveLength(0);
  }
});

test("the Edge acceptance deadline covers both Auth and the queue call", async () => {
  for (const expire of ["auth", "queue"] as const) {
    const h = harness({ expire });
    const response = await h.post();
    expect.soft(h.edgeStatus()).toBe(503);
    expect.soft(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
    expect(h.calls).toEqual(expire === "auth" ? ["user"] : ["user", "queue_dashboard_refresh"]);
    expect(h.background).toHaveLength(0);
  }
});
