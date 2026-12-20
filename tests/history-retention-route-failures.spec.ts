import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { GROUP_LABELS } from "../src/lib/history-retention-groups";

// Match the thenable Supabase builder for read and write tests. The cancellation test uses the real SDK.
function mockRpc<Args extends unknown[]>(execute: (...args: Args) => Promise<unknown>) {
  return (...args: Args) => {
    const result = execute(...args);
    return Object.assign(result, { abortSignal: () => result });
  };
}

for (const action of ["get", "status", "preview", "save", "cleanup"]) {
  test(`retention ${action} bounds thrown transport errors`, async () => {
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
          supabase: { rpc: mockRpc(async () => { throw new Error("private transport failure"); }) } }) },
      });
    const body = { action, retentionDays: 15, expectedUpdatedAt: "2026-10-29T01:00:00Z",
      requestId: "62000000-0000-4000-8000-000000000001", cutoffDate: "2026-10-15" };
    const request = new NextRequest(`http://localhost/api/lanflow/admin/history-retention${action === "status" ? "?counts=nullable&view=status" : "?counts=nullable"}`,
      action === "get" || action === "status" ? undefined : { method: "POST", body: JSON.stringify(body) });
    const response = await (action === "get" || action === "status" ? route.GET(request) : route.POST(request));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
    expect(await response.text()).not.toContain("private transport failure");
  });
}

test("cancelling read-only retention requests aborts the Supabase fetch", async () => {
  for (const action of ["get", "status", "preview"]) {
    const controller = new AbortController();
    let cancelled = false;
    const supabase = createClient("https://retention.invalid", "test-only", {
      accessToken: async () => "test-only",
      global: { fetch: async (_url, init) => {
        controller.abort();
        cancelled = init?.signal?.aborted === true;
        throw new DOMException("cancelled", "AbortError");
      } },
    });
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase }) },
      });
    const request = new NextRequest(`http://localhost/api/lanflow/admin/history-retention?counts=nullable${action === "status" ? "&view=status" : ""}`, {
      signal: controller.signal,
      ...(action === "preview" ? { method: "POST", body: JSON.stringify({ action, retentionDays: 15 }) } : {}),
    });
    const response = await (action === "preview" ? route.POST(request) : route.GET(request));
    expect([response.status, cancelled], action).toEqual([503, true]);
  }
});

test("retention preserves access failures and handles Supabase transport results across all actions", async () => {
  let upstream = 0;
  const logs: unknown[] = [];
  const supabase = createClient("https://retention.invalid", "test-only", {
    accessToken: async () => "test-only",
    global: { fetch: async () => {
      if (!upstream) throw new TypeError("private connection failure");
      if (upstream >= 500) return new Response("<html>private gateway response</html>", { status: upstream });
      return Response.json({ message: "private access error" }, { status: upstream });
    } },
  });
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase }) },
    }, { console: { error: (...args: unknown[]) => logs.push(args) } });
  for (upstream of [0, 502, 503, 504, 401, 403]) {
    for (const action of ["get", "status", "preview", "save", "cleanup"]) {
      const read = action === "get" || action === "status";
      const response = await (read ? route.GET : route.POST)(new NextRequest(
        `http://localhost/api/lanflow/admin/history-retention?counts=nullable${action === "status" ? "&view=status" : ""}`,
        read ? undefined : { method: "POST", body: JSON.stringify({ action, retentionDays: 15,
          expectedUpdatedAt: overview.updatedAt, cutoffDate: overview.cutoffDate, requestId: overview.lastCleanup.id }) }));
      expect(response.status, `${action} upstream ${upstream}`).toBe([401, 403].includes(upstream) ? upstream : 503);
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(await response.text()).not.toContain("private");
    }
  }
  expect(JSON.stringify(logs)).not.toContain("private");
});

test("returned DB errors and denied access already have bounded responses", async () => {
  for (const denied of [true, false]) {
    let calls = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => denied
          ? { ok: false, response: new Response(null, { status: 403 }) }
          : { ok: true, supabase: { rpc: mockRpc(async () => {
            calls++;
            return { data: null, error: { message: "HISTORY_RETENTION_CONFLICT" } };
          }) } } },
      });
    expect((await route.GET(new NextRequest("http://localhost/api/lanflow/admin/history-retention"))).status).toBe(denied ? 403 : 409);
    expect(calls).toBe(denied ? 0 : 1);
  }
});

for (const action of ["get", "status", "preview", "save", "cleanup"]) {
  test(`retention ${action} handles permission denial after the initial manager check`, async () => {
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
          supabase: { rpc: mockRpc(async () => ({ data: null, error: { code: "42501", message: "permission denied for private_retention_function" } })) } }) },
      });
    const read = action === "get" || action === "status";
    const response = await (read ? route.GET : route.POST)(new NextRequest(
      `http://localhost/api/lanflow/admin/history-retention?counts=nullable${action === "status" ? "&view=status" : ""}`,
      read ? undefined : { method: "POST", body: JSON.stringify({ action, retentionDays: 15,
        expectedUpdatedAt: "2026-10-29T01:00:00Z", cutoffDate: "2026-10-15",
        requestId: "64000000-0000-4000-8000-000000000001" }) }));
    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
    expect(await response.text()).not.toContain("private_retention_function");
  });
}

test("authentication transport exceptions stay private for both methods", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => { throw new Error("auth secret"); } },
    });
  for (const method of [route.GET, route.POST]) {
    const response = await method(new NextRequest("http://localhost/api/lanflow/admin/history-retention"));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("auth secret");
  }
});

for (const failure of ["timeout", "lock timeout", "empty payload", "array payload"]) {
  test(`retention ${failure} returns a retryable response instead of success or internal error`, async () => {
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
          supabase: { rpc: mockRpc(async () => failure === "timeout" || failure === "lock timeout"
            ? { data: null, error: { code: failure === "timeout" ? "57014" : "55P03", message: "private query text" } }
            : { data: failure === "array payload" ? [] : null, error: null }) } }) },
      });
    for (const action of ["get", "status", "preview", "save", "cleanup"]) {
      const read = action === "get" || action === "status";
      const request = new NextRequest(`http://localhost/api/lanflow/admin/history-retention${action === "status" ? "?counts=nullable&view=status" : "?counts=nullable"}`,
        read ? undefined : { method: "POST", body: JSON.stringify({ action, retentionDays: 15,
          expectedUpdatedAt: "2026-10-29T01:00:00Z", cutoffDate: "2026-10-15",
          requestId: "64000000-0000-4000-8000-000000000001" }) });
      const response = await (read ? route.GET(request) : route.POST(request));
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(await response.text()).not.toContain("private query text");
    }
  });
}

test("incomplete successful RPC objects cannot reach the UI or acknowledge a cleanup", async () => {
  for (const action of ["get", "status", "preview", "save", "cleanup"]) {
    for (const data of [{}, { groups: null }, { status: "running", runId: null }]) {
      const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
        "src/app/api/lanflow/admin/history-retention/route.ts", {
          "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
            supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
        });
      const read = action === "get" || action === "status";
      const request = new NextRequest(`http://localhost/api/lanflow/admin/history-retention${action === "status" ? "?counts=nullable&view=status" : "?counts=nullable"}`,
        read ? undefined : { method: "POST", body: JSON.stringify({ action, retentionDays: 15,
          expectedUpdatedAt: "2026-10-29T01:00:00Z", cutoffDate: "2026-10-15",
          requestId: "64000000-0000-4000-8000-000000000001" }) });
      const response = await (read ? route.GET(request) : route.POST(request));
      expect(response.status, `${action}: ${JSON.stringify(data)}`).toBe(503);
    }
  }
});

function previewGroups(eligibleCount: number | null, oldestDate: string | null, otherCount = 0) {
  return Object.keys(GROUP_LABELS).map(key => {
    if (key === "scheduler_run_history") return { key, eligibleCount, oldestDate };
    if (key === "rubber_export_payment_cancel_requests" && otherCount) {
      return { key, eligibleCount: otherCount, oldestDate: "2026-09-29" };
    }
    return { key, eligibleCount: 0, oldestDate: null };
  });
}

const overview = {
  currentDays: 15, requestedDays: 15, cutoffDate: "2026-10-15", updatedAt: "2026-10-29T01:00:00Z",
  updatedByName: null, totalEligible: 5,
  groups: previewGroups(3, "2026-09-29", 2),
  lastCleanup: {
    id: "64000000-0000-4000-8000-000000000002", source: "automatic", status: "running",
    retentionDays: 15, cutoffDate: "2026-10-15", deletedCounts: {}, remainingCounts: {},
    countsAsOf: null, batches: 0, hasMore: true, errorMessage: null,
    startedAt: "2026-10-29T01:00:00.123456+00:00", completedAt: null,
  },
};

test("an invalid or repeated view cannot trigger a full retention count", async () => {
  const calls: string[] = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async (name: string) => {
          calls.push(name);
          return { data: overview, error: null };
        }) } }) },
    });
  const get = (query: string) => route.GET(new NextRequest(
    `http://localhost/api/lanflow/admin/history-retention?counts=nullable&${query}`));
  for (const query of ["view=&view=status", "view=status&view=overview", "view=status&view=status", "view=", "view=statu"]) {
    const response = await get(query);
    expect(response.status, query).toBe(400);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
  }
  expect(calls).toEqual([]);
  expect((await get("view=overview")).status).toBe(200);
  expect(calls).toEqual(["get_history_retention_overview"]);
});

test("complete RPC contracts preserve successful reads, saves and accepted jobs", async () => {
  const calls: string[] = [];
  const receipt = { status: "running", runId: overview.lastCleanup.id };
  const status = { currentDays: overview.currentDays, cutoffDate: overview.cutoffDate,
    updatedAt: overview.updatedAt, lastCleanup: overview.lastCleanup };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async (name: string) => {
          calls.push(name);
          return { data: name === "get_history_cleanup_status" ? status
            : name === "request_history_retention_cleanup" ? receipt : overview, error: null };
        }) } }) },
    });
  for (const action of ["get", "status", "preview", "save", "cleanup"]) {
    const read = action === "get" || action === "status";
    const response = await (read ? route.GET : route.POST)(new NextRequest(
      `http://localhost/api/lanflow/admin/history-retention${action === "status" ? "?counts=nullable&view=status" : "?counts=nullable"}`,
      read ? undefined : { method: "POST", body: JSON.stringify({ action, retentionDays: 15,
        expectedUpdatedAt: overview.updatedAt, cutoffDate: overview.cutoffDate, requestId: overview.lastCleanup.id }) }));
    expect(response.status).toBe(action === "cleanup" ? 202 : 200);
    expect(await response.json()).toEqual(action === "cleanup" ? receipt : action === "status" ? status : overview);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
  }
  expect(calls).toEqual(["get_history_retention_overview", "get_history_cleanup_status",
    "get_history_retention_overview", "save_history_retention_settings", "request_history_retention_cleanup"]);
});

test("preview may differ from the saved window without changing it", async () => {
  const data = { ...overview, requestedDays: 30, cutoffDate: "2026-09-30" };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
    });
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
    method: "POST", body: JSON.stringify({ action: "preview", retentionDays: 30 }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(data);
});

for (const action of ["preview", "save"]) {
  test(`retention ${action} rejects a successful RPC response for a different window`, async () => {
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
          supabase: { rpc: mockRpc(async () => ({ data: { ...overview, requestedDays: action === "save" ? 30 : 15 }, error: null })) } }) },
      });
    const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
      method: "POST", body: JSON.stringify({ action, retentionDays: 30, expectedUpdatedAt: overview.updatedAt, cutoffDate: "2026-09-30" }),
    }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
  });
}

test("a save cannot confirm a different cutoff for the same number of days", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async () => ({ data: overview, error: null })) } }) },
    });
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
    method: "POST", body: JSON.stringify({ action: "save", retentionDays: 15,
      expectedUpdatedAt: overview.updatedAt, cutoffDate: "2026-10-14" }),
  }));
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toContain("private, no-store");
});

test("a preview only reports oldest dates for eligible rows before the Bangkok cutoff", async () => {
  let data: unknown;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
    });
  for (const [eligibleCount, oldestDate, expected] of [
    [1, "2026-10-14", 200], [0, null, 200], [null, null, 200],
    [1, overview.cutoffDate, 503], [1, "2026-10-16", 503], [1, null, 503],
    [0, "2026-10-14", 503], [null, "2026-10-14", 503],
  ] as const) {
    data = { ...overview, totalEligible: eligibleCount, groups: previewGroups(eligibleCount, oldestDate) };
    const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
      method: "POST", body: JSON.stringify({ action: "preview", retentionDays: 15 }),
    }));
    expect(response.status, JSON.stringify({ eligibleCount, oldestDate })).toBe(expected);
  }
});

test("a preview cannot omit a required group even when its total still adds up", async () => {
  const groups = overview.groups.filter(group => group.key !== "branch_transfer_delete_requests");
  const extra = { key: "future_history", eligibleCount: 0, oldestDate: null };
  let data: unknown;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
    });
  for (const [rows, expected] of [[groups, 503], [[...groups, extra], 503], [[...overview.groups, extra], 200]] as const) {
    data = { ...overview, groups: rows };
    const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
      method: "POST", body: JSON.stringify({ action: "preview", retentionDays: 15 }),
    }));
    expect(response.status).toBe(expected);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
  }
});

test("malformed nested RPC fields and inconsistent totals fail closed", async () => {
  for (const data of [
    { ...overview, groups: [{ ...overview.groups[0], eligibleCount: "0" }, ...overview.groups.slice(1)] },
    { ...overview, groups: [...overview.groups, overview.groups[0]] },
    { ...overview, totalEligible: 4 },
    { ...overview, cutoffDate: "2026-02-30" },
    { ...overview, lastCleanup: { ...overview.lastCleanup, deletedCounts: null } },
    { ...overview, lastCleanup: { ...overview.lastCleanup, startedAt: "invalid" } },
  ]) {
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
      "src/app/api/lanflow/admin/history-retention/route.ts", {
        "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
          supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
      });
    const response = await route.GET(new NextRequest("http://localhost/api/lanflow/admin/history-retention"));
    expect(response.status).toBe(503);
  }
});

test("a bounded preview preserves unknown counts without inventing a zero total", async () => {
  const data = { ...overview, totalEligible: null,
    groups: previewGroups(null, null) };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
    });
  const response = await route.GET(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(data);
});

test("older open tabs receive a reload message instead of incompatible nullable counts", async () => {
  const data = { ...overview, totalEligible: null,
    groups: previewGroups(null, null) };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: mockRpc(async () => ({ data, error: null })) } }) },
    });
  const response = await route.GET(new NextRequest("http://localhost/api/lanflow/admin/history-retention"));
  expect(response.status).toBe(503);
  expect((await response.json()).error).toContain("โหลดหน้าเว็บใหม่");
});

test("save forwards the preview cutoff and surfaces a Bangkok day change as a conflict", async () => {
  const calls: unknown[] = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: async (name: string, args: unknown) => {
          calls.push([name, args]);
          return { data: null, error: { message: "HISTORY_RETENTION_CONFLICT" } };
        } } }) },
    });
  for (const [cutoffDate, expected] of [[undefined, 503], ["2026-02-30", 400], ["2026-09-30", 409]] as const) {
    const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
      method: "POST", body: JSON.stringify({ action: "save", retentionDays: 30, expectedUpdatedAt: overview.updatedAt, cutoffDate }),
    }));
    expect(response.status).toBe(expected);
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
  }
  expect(calls).toEqual([["save_history_retention_settings", {
    p_retention_days: 30, p_expected_updated_at: overview.updatedAt, p_expected_cutoff_date: "2026-09-30",
  }]]);
});

test("an older open save dialog cannot mutate policy before reloading the new client", async () => {
  let calls = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: async () => { calls++; return { data: overview, error: null }; } } }) },
    });
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/admin/history-retention", {
    method: "POST", body: JSON.stringify({ action: "save", retentionDays: 30, expectedUpdatedAt: overview.updatedAt }),
  }));
  expect(response.status).toBe(503);
  expect(calls).toBe(0);
});

test("an oversized streamed retention request cannot reach the RPC", async () => {
  let calls = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: async () => { calls++; return { data: overview, error: null }; } } }) },
    });
  const body = new ReadableStream({ start(controller) {
    controller.enqueue(Buffer.from(JSON.stringify({ action: "preview", retentionDays: 30, padding: "ก".repeat(2048) })));
    controller.close();
  } });
  const request = new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
    method: "POST", body, duplex: "half",
  });
  const response = await route.POST(request);
  expect([response.status, calls]).toEqual([413, 0]);
});

test("retention rejects noncanonical policy version timestamps before RPC", async () => {
  let calls = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: async () => { calls++; return { data: overview, error: null }; } } }) },
    });
  const request = new NextRequest("http://localhost/api/lanflow/admin/history-retention?counts=nullable", {
    method: "POST", body: JSON.stringify({ action: "save", retentionDays: 30, expectedUpdatedAt: "2026-10-29T24:00:00Z" }),
  });
  expect((await route.POST(request)).status).toBe(400);
  expect(calls).toBe(0);
});
