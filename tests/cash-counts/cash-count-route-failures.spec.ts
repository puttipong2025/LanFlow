import { expect, test } from "@playwright/test";
import { NextRequest, NextResponse } from "next/server";
import { loadSourceModule } from "../helpers/load-source-module";
import { CashCountInputError, cashCountErrorResponse, cashCountUnavailableResponse } from "../../src/lib/server/cash-count-response";

const id = "cc310000-0000-4000-8000-000000000001";
const counts = { "1000": 0, "500": 0, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0, "2": 0, "1": 0 };

test("a successful session read stays available when optional cleanup cannot be scheduled", async () => {
  const data = { session: { id } };
  for (const unregistered of [false, true]) {
    const route = loadSourceModule<typeof import("../../src/app/api/lanflow/cash-counts/session/route")>(
      "src/app/api/lanflow/cash-counts/session/route.ts", {
        "next/server": { NextResponse, after: () => {
          if (unregistered) throw new Error("after(): waitUntil is not available");
        } },
        "@/lib/server/auth": { requireAuth: async () => ({
          ok: true, auth: { sub: id }, supabase: { rpc: async () => ({ data, error: null }) },
        }) },
        "@/lib/server/cash-count-evidence-cleanup": {},
      },
    );
    const response = await route.GET(new NextRequest(`http://localhost/cash-counts/session?locationId=${id}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(data);
  }
});

for (const operation of ["unlock", "submit", "cancel"] as const) {
  for (const mode of ["normal", "after-unavailable", "rpc-failure"] as const) {
    test(`${operation} preserves the committed result when background registration is ${mode}`, async () => {
      let writes = 0, scheduled = 0;
      const data = operation === "unlock" ? { serverNow: "2026-12-18T00:00:00Z", states: [] } : { id };
      const auth = async () => ({ ok: true, auth: { sub: id, locationIds: [id] }, supabase: {
        rpc: async () => {
          if (mode === "rpc-failure") return { data: null, error: { code: "XX000", message: "private write failure" } };
          writes++;
          return { data, error: null };
        },
      } });
      const file = operation === "unlock" ? "src/app/api/lanflow/cash-counts/lock/route.ts"
        : operation === "submit" ? "src/app/api/lanflow/cash-counts/route.ts" : "src/app/api/lanflow/cash-counts/session/route.ts";
      const route = loadSourceModule<Record<string, (request: Request) => Promise<Response>>>(file, {
        "next/server": { NextResponse, NextRequest, after: () => {
          if (mode === "after-unavailable") throw new Error("after(): waitUntil is not available");
          scheduled++;
        } },
        "@/lib/server/auth": { requireAuth: auth, requireSystemManager: auth },
        "@/lib/server/submit-cash-count": {},
        "@/lib/server/cash-count-evidence-cleanup": {},
        "@/lib/server/rubber-queue-immediate": { drainRubberQueueAfterUnlock: async () => {} },
      });
      const response = await route[operation === "cancel" ? "DELETE" : "POST"](new Request("http://localhost", {
        method: operation === "cancel" ? "DELETE" : "POST",
        body: JSON.stringify(operation === "unlock" ? { locationId: id } : { sessionId: id, actualCounts: counts }),
        headers: { "Content-Type": "application/json" },
      }));
      expect(writes).toBe(mode === "rpc-failure" ? 0 : 1);
      expect(response.status).toBe(mode === "rpc-failure" ? 503 : operation === "submit" ? 201 : 200);
      if (mode !== "rpc-failure") expect(await response.json()).toEqual(data);
      expect(scheduled).toBe(mode === "normal" ? 1 : 0);
    });
  }
}

const brokenAuth = async () => ({ ok: true, auth: { sub: id }, supabase: {
  rpc: async () => { throw new Error("private database connection diagnostic"); },
} });
test("multipart submit does not expose unexpected upload diagnostics", async () => {
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "@/lib/server/auth": { requireAuth: brokenAuth },
    "@/lib/server/submit-cash-count": { prepareCashCountSubmission: async () => { throw new Error("private Drive credential diagnostic"); } },
    "@/lib/server/cash-count-evidence-cleanup": {},
  });
  const response = await route.POST(new Request("http://localhost", { method: "POST", body: new FormData() }));
  expect(response.status).toBe(503);
  expect(JSON.stringify(await response.json())).not.toContain("private Drive");
});
test("submit preserves safe multipart validation and rejects malformed JSON", async () => {
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "@/lib/server/auth": { requireAuth: brokenAuth },
    "@/lib/server/cash-count-response": { CashCountInputError, cashCountErrorResponse, cashCountUnavailableResponse },
    "@/lib/server/submit-cash-count": { prepareCashCountSubmission: async () => { throw new CashCountInputError("รูปไม่ตรงกับผล OCR กรุณาถ่ายใหม่"); } },
    "@/lib/server/cash-count-evidence-cleanup": {},
  });
  const multipart = await route.POST(new Request("http://localhost", { method: "POST", body: new FormData() }));
  expect(multipart.status).toBe(400);
  expect((await multipart.json()).error).toContain("รูปไม่ตรง");
  const json = await route.POST(new Request("http://localhost", { method: "POST", body: "{", headers: { "Content-Type": "application/json" } }));
  expect(json.status).toBe(400);
  expect((await json.json()).error).toBe("ข้อมูลตรวจนับไม่ถูกต้อง");
});
test("OCR hides unexpected diagnostics and handles auth transport failures", async () => {
  for (const authFails of [false, true]) {
    const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/ocr/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => {
        if (authFails) throw new Error("private auth diagnostic");
        return { ok: true, auth: { sub: id } };
      } },
      "@/lib/server/supabase-admin": {},
      "@/lib/server/cash-count-bank-ocr": {},
    });
    const request = new Request("http://localhost", { method: "POST" });
    request.formData = async () => { throw new Error("private parser diagnostic"); };
    const response = await route.POST(request);
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.stringify(await response.json())).not.toContain("private");
  }
});
test("OCR preserves safe validation feedback and role denial", async () => {
  for (const denied of [false, true]) {
    const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/ocr/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => denied
        ? { ok: false, response: NextResponse.json({ error: "denied" }, { status: 403 }) }
        : { ok: true, auth: { sub: id } } },
      "@/lib/server/supabase-admin": {}, "@/lib/server/cash-count-bank-ocr": {},
    });
    const response = await route.POST(new Request("http://localhost", { method: "POST", body: new FormData() }));
    expect(response.status).toBe(denied ? 403 : 422);
    if (!denied) {
      expect((await response.json()).error).toBe("ช่องบัญชีไม่ถูกต้อง");
      expect(response.headers.get("Cache-Control")).toContain("no-store");
    }
  }
});

function ocrRouteForSession(session: unknown, sessionError: unknown, locationIds = [id]) {
  let reads = 0;
  const query = {
    select() { return query; }, eq() { return query; }, limit() { return query; },
    single: async () => ({ data: session, error: sessionError }),
    maybeSingle: async () => ({ data: session, error: sessionError }),
  };
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/ocr/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id, role: "admin", locationIds } }) },
    "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({ from: () => query }) },
    "@/lib/server/cash-count-bank-ocr": { bankImage: async () => { reads++; return { buffer: Buffer.from("image"), type: {}, hash: "hash" }; } },
  });
  const form = new FormData(); form.set("sessionId", id); form.set("slotId", id);
  return { invoke: () => route.POST(new Request("http://localhost", { method: "POST", body: form })), reads: () => reads };
}

test("OCR database outage is retriable and is not reported as an expired session", async () => {
  const route = ocrRouteForSession(null, { code: "57014", message: "private database timeout diagnostic" });
  const response = await route.invoke();
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(JSON.stringify(await response.json())).not.toMatch(/private|หมดเวลา/);
  expect(route.reads()).toBe(0);
});

test("OCR does not process an owned session after the user loses branch access", async () => {
  const route = ocrRouteForSession({ id, location_id: id, status: "active", expires_at: "2099-01-01T00:00:00Z", amount: "123.00" }, null, []);
  const response = await route.invoke();
  expect(response.status).toBe(403);
  expect(route.reads()).toBe(0);
});

test("OCR control cases preserve a valid owner and genuinely missing or expired rounds", async () => {
  const active = { id, location_id: id, status: "active", expires_at: "2099-01-01T00:00:00Z", amount: "123.00" };
  expect((await ocrRouteForSession(active, null).invoke()).status).toBe(200);
  for (const session of [null, { ...active, status: "cancelled" }, { ...active, expires_at: "2000-01-01T00:00:00Z" }]) {
    expect((await ocrRouteForSession(session, null).invoke()).status).toBe(422);
  }
});

for (const method of ["GET", "POST", "DELETE"] as const) {
  test(`session ${method} hides resolved database diagnostics and preserves business errors`, async () => {
    for (const code of ["XX000", "P0001"]) {
      const route = loadSourceModule<Record<string, (request: NextRequest) => Promise<Response>>>("src/app/api/lanflow/cash-counts/session/route.ts", {
        "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id }, supabase: {
          rpc: async () => ({ data: null, error: { code, message: code === "P0001" ? "ไม่มีสิทธิ์นับเงิน" : "private database catalog diagnostic" } }),
        } }) }, "@/lib/server/cash-count-evidence-cleanup": {},
      });
      const response = await route[method](new NextRequest(`http://localhost?locationId=${id}`, { method,
        ...(method === "GET" ? {} : { body: JSON.stringify({ locationId: id, sessionId: id }), headers: { "Content-Type": "application/json" } }),
      }));
      expect(response.status).toBe(code === "P0001" ? 403 : 503);
      expect(JSON.stringify(await response.json())).not.toContain("private database");
    }
  });
}

test("history, submit and detail routes do not expose resolved database errors", async () => {
  const error = { code: "XX000", message: "private database relation diagnostic" };
  const query = {
    select() { return query; }, eq() { return query; }, order() { return query; }, limit() { return query; },
    maybeSingle: async () => ({ data: null, error }),
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: null, error }).then(resolve); },
  };
  const auth = async () => ({ ok: true, auth: { sub: id }, supabase: { from: () => query, rpc: async () => ({ data: null, error }) } });
  const dependencies = {
    "@/lib/server/auth": { requireAuth: auth, requireSystemManager: auth },
    "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": {},
    "@/lib/server/supabase-admin": {},
  };
  const main = loadSourceModule<{ GET: (request: NextRequest) => Promise<Response>; POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", dependencies);
  const detail = loadSourceModule<Record<string, (request: Request, context: { params: Promise<{ countId: string }> }) => Promise<Response>>>("src/app/api/lanflow/cash-counts/[countId]/route.ts", dependencies);
  const responses = [
    await main.GET(new NextRequest(`http://localhost?locationId=${id}`)),
    await main.GET(new NextRequest(`http://localhost?locationId=${id}&view=deletions`)),
    await main.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ sessionId: id, actualCounts: counts }), headers: { "Content-Type": "application/json" } })),
  ];
  for (const method of ["GET", "PATCH", "DELETE"]) {
    responses.push(await detail[method](new Request(`http://localhost?locationId=${id}`, { method }), { params: Promise.resolve({ countId: id }) }));
  }
  for (const response of responses) {
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.stringify(await response.json())).not.toContain("private database");
  }
});
for (const method of ["GET", "POST", "DELETE"] as const) {
  test(`count group ${method} returns private JSON when transport throws`, async () => {
    const route = loadSourceModule<Record<string, (request: Request) => Promise<Response>>>("src/app/api/lanflow/cash-count-alert/groups/route.ts", {
      "@/lib/server/auth": { requireSystemManager: brokenAuth },
    });
    const response = await route[method](new Request(`http://localhost/?id=${id}`, { method,
      ...(method === "POST" ? { body: JSON.stringify({ dueDays: 2, locationIds: [id] }), headers: { "Content-Type": "application/json" } } : {}),
    }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.stringify(await response.json())).not.toContain("private database");
  });
}
test("count submit returns JSON rather than rejecting when RPC transport throws", async () => {
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "@/lib/server/auth": { requireAuth: brokenAuth },
    "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": {},
  });
  const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ sessionId: id, actualCounts: counts }), headers: { "Content-Type": "application/json" } }));
  expect(response.status).toBe(503); expect((await response.json()).error).toBeTruthy();
});
test("session read returns JSON when transport throws", async () => {
  const route = loadSourceModule<{ GET: (request: NextRequest) => Promise<Response> }>("src/app/api/lanflow/cash-counts/session/route.ts", {
    "@/lib/server/auth": { requireAuth: brokenAuth }, "@/lib/server/cash-count-evidence-cleanup": {},
  });
  const response = await route.GET(new NextRequest(`http://localhost?locationId=${id}`));
  expect(response.status).toBe(503);
});
test("image route distinguishes a database outage from a missing count", async () => {
  const query = { select() { return query; }, eq() { return query; }, maybeSingle: async () => ({ data: null, error: { message: "connection lost" } }) };
  const route = loadSourceModule<{ GET: (request: Request, context: { params: Promise<{ countId: string }> }) => Promise<Response> }>("src/app/api/lanflow/cash-counts/[countId]/image/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { from: () => query } }) },
    "@/lib/server/supabase-admin": {}, "@/lib/server/google-drive": {},
  });
  const response = await route.GET(new Request("http://localhost"), { params: Promise.resolve({ countId: id }) });
  expect(response.status).toBe(503);
});

test("successful submission does not wait for remote unused-file cleanup", async () => {
  const tasks: Array<() => Promise<void>> = [];
  let cleanupStarted = false;
  const cleanup = () => { cleanupStarted = true; return new Promise<void>(() => undefined); };
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "next/server": { NextResponse, after: (task: () => Promise<void>) => tasks.push(task) },
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id }, supabase: { rpc: async () => ({ data: { id: "saved" }, error: null }) } }) },
    "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": { cleanupUnusedCashCountEvidence: cleanup },
  });
  const request = new Request("http://localhost", { method: "POST", body: JSON.stringify({ sessionId: id, actualCounts: counts }), headers: { "Content-Type": "application/json" } });
  const response = route.POST(request);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(cleanupStarted).toBe(false);
  expect((await response).status).toBe(201);
  expect(tasks).toHaveLength(1);
});

test("image 404 still means a genuinely missing count", async () => {
  const query = { select() { return query; }, eq() { return query; }, maybeSingle: async () => ({ data: null, error: null }) };
  const route = loadSourceModule<{ GET: (request: Request, context: { params: Promise<{ countId: string }> }) => Promise<Response> }>("src/app/api/lanflow/cash-counts/[countId]/image/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { from: () => query } }) },
    "@/lib/server/supabase-admin": {}, "@/lib/server/google-drive": {},
  });
  expect((await route.GET(new Request("http://localhost"), { params: Promise.resolve({ countId: id }) })).status).toBe(404);
});
test("error protection preserves role denial and valid input errors", async () => {
  const denied = loadSourceModule<{ GET: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-count-alert/groups/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: false, response: NextResponse.json({ error: "denied" }, { status: 403 }) }) },
  });
  expect((await denied.GET(new Request("http://localhost"))).status).toBe(403);
  const invalid = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-count-alert/groups/route.ts", {
    "@/lib/server/auth": { requireSystemManager: brokenAuth },
  });
  expect((await invalid.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ dueDays: 6, locationIds: [id] }) }))).status).toBe(400);
});

test("invalid JSON evidence lists are rejected before invoking the submit RPC", async () => {
  let calls = 0;
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id }, supabase: {
      rpc: async () => { calls++; return { data: null, error: { code: "22P02", message: "invalid input syntax for uuid array" } }; },
    } }) },
    "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": {},
  });
  for (const evidenceIds of [null, false, "not-an-array", {}, ["bad-id"], [id, id], [id, id.toUpperCase()], Array.from({ length: 5 }, (_, i) => `cc310000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`)]) {
    const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ sessionId: id, actualCounts: counts, evidenceIds }), headers: { "Content-Type": "application/json" } }));
    expect(response.status).toBe(400);
  }
  expect(calls).toBe(0);
});

test("history cursors reject non-ISO or impossible dates before reaching database filters", async () => {
  let queries = 0;
  const query = {
    select() { return query; }, eq() { return query; }, order() { return query; }, limit() { return query; }, or() { return query; },
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: [], error: null }).then(resolve); },
  };
  const route = loadSourceModule<{ GET: (request: NextRequest) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, auth: { sub: id }, supabase: { from: () => { queries++; return query; } } }) },
    "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": {},
  });
  for (const view of ["current", "deletions"]) {
    for (const at of ["2026-11-30 (ignored,or(filter))", "2026-02-30T00:00:00Z"]) {
      const cursor = Buffer.from(JSON.stringify({ version: 1, ownerUserId: id, locationId: id, id, at })).toString("base64url");
      const response = await route.GET(new NextRequest(`http://localhost?locationId=${id}&view=${view}&cursor=${cursor}`));
      expect(response.status).toBe(400);
    }
  }
  expect(queries).toBe(0);
});

test("valid JSON evidence lists and ISO history cursors preserve the existing paths", async () => {
  const submitted: unknown[] = [];
  const filters: string[] = [];
  const query = {
    select() { return query; }, eq() { return query; }, order() { return query; }, limit() { return query; },
    or(value: string) { filters.push(value); return query; },
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: [], error: null }).then(resolve); },
  };
  const route = loadSourceModule<{ GET: (request: NextRequest) => Promise<Response>; POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "next/server": { NextResponse, after: () => undefined },
    "@/lib/server/auth": {
      requireSystemManager: async () => ({ ok: true, auth: { sub: id }, supabase: { from: () => query } }),
      requireAuth: async () => ({ ok: true, auth: { sub: id }, supabase: { rpc: async (_name: string, args: unknown) => { submitted.push(args); return { data: { id }, error: null }; } } }),
    },
    "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": {},
  });
  for (const evidence of [{}, { evidenceId: null }, { evidenceId: id }, { evidenceIds: [] }, { evidenceIds: [id] }]) {
    expect((await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ sessionId: id, actualCounts: counts, ...evidence }), headers: { "Content-Type": "application/json" } }))).status).toBe(201);
  }
  for (const view of ["current", "deletions"]) {
    const cursor = Buffer.from(JSON.stringify({ version: 1, ownerUserId: id, locationId: id, id, at: "2026-11-30T00:00:00.123456+00:00" })).toString("base64url");
    expect((await route.GET(new NextRequest(`http://localhost?locationId=${id}&view=${view}&cursor=${cursor}`))).status).toBe(200);
  }
  expect(submitted).toHaveLength(5); expect(filters).toHaveLength(2);
});

test("unsupported numeric totals are a safe client error while database outages remain retriable", async () => {
  for (const code of ["22003", "XX000"]) {
    const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id }, supabase: {
        rpc: async () => ({ data: null, error: { code, message: "private numeric database diagnostic" } }),
      } }) },
      "@/lib/server/submit-cash-count": {}, "@/lib/server/cash-count-evidence-cleanup": {},
    });
    const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ sessionId: id, actualCounts: counts }), headers: { "Content-Type": "application/json" } }));
    expect(response.status).toBe(code === "22003" ? 400 : 503);
    const body = await response.json();
    expect(body.error).not.toContain("private");
    if (code === "22003") expect(body.error).toContain("ยอดเงินเกินขอบเขต");
  }
});
