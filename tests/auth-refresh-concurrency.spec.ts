import { expect, test } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const userId = "10000000-0000-4000-8000-000000000001";
const user = { id: userId, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
function token(expiresAt: number) {
  return [ { alg: "HS256", typ: "JWT" }, { sub: userId, exp: expiresAt, iat: expiresAt - 3600, aud: "authenticated", role: "authenticated" } ]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".c2lnbmF0dXJl";
}
function request(refreshToken = "fixture-refresh", path = "/api/auth/me") {
  const session = { access_token: token(1), refresh_token: refreshToken, expires_at: 1, expires_in: 3600, token_type: "bearer", user };
  return new NextRequest(`https://app.test${path}`, {
    headers: { cookie: `sb-project-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}` },
  });
}
function fixture(mode?: "initial-conflict" | "invalid-token" | "legacy-conflict" | "persistent-conflict" | "user-unavailable") {
  let calls = 0;
  let cookieWrites = 0;
  const active = new Set<string>();
  const fakeFetch: typeof fetch = async (input, init) => {
    if (typeof input !== "string") throw new TypeError("Vercel Edge requires a URL string for this fetch");
    const req = new Request(input, init);
    if (new URL(req.url).pathname === "/auth/v1/user") return mode === "user-unavailable"
      ? Response.json({ message: "Auth is temporarily unavailable" }, { status: 503 })
      : Response.json(user);
    if (new URL(req.url).pathname !== "/auth/v1/token") throw new Error("Unexpected network request");
    calls++;
    const { refresh_token: refreshToken } = await req.json();
    if (mode === "invalid-token") return Response.json({ error_code: "refresh_token_not_found", message: "Invalid Refresh Token: Refresh Token Not Found" }, { status: 400 });
    if (mode === "legacy-conflict") return Response.json({ error_code: "conflict", msg: "Conflict" }, { status: 409 });
    if (mode === "persistent-conflict" || (mode === "initial-conflict" && calls === 1)) return Response.json({ error_code: "conflict", message: "Too many concurrent token refresh requests on the same session or refresh token" }, { status: 409 });
    if (active.has(refreshToken)) return Response.json({ code: "conflict", error_code: "conflict", message: "Too many concurrent token refresh requests on the same session or refresh token" }, { status: 409 });
    active.add(refreshToken);
    await new Promise((resolve) => setTimeout(resolve, 40));
    active.delete(refreshToken);
    return Response.json({ access_token: token(Math.floor(Date.now() / 1000) + 3600), refresh_token: `rotated-${refreshToken}`, expires_in: 3600, token_type: "bearer", user });
  };
  const dependencies = {
    "@supabase/ssr": { createServerClient: (url: string, key: string, options: Parameters<typeof createServerClient>[2]) =>
      createServerClient(url, key, { ...options, global: { ...options?.global, fetch: options?.global?.fetch ?? fakeFetch } }) },
    "@/lib/supabase/config": { getSupabaseUrl: () => "https://project.supabase.co", getSupabasePublishableKey: () => "fixture-publishable" },
    "next/headers": { cookies: async () => ({ getAll: () => request().cookies.getAll(), set: () => { cookieWrites++; } }) },
  };
  const globals = { fetch: fakeFetch, setTimeout, clearTimeout, TextEncoder };
  const module = loadSourceModule<typeof import("../src/lib/supabase/middleware")>("src/lib/supabase/middleware.ts", dependencies, globals);
  const server = loadSourceModule<typeof import("../src/lib/supabase/server")>("src/lib/supabase/server.ts", dependencies, globals);
  return { module, server, calls: () => calls, cookieWrites: () => cookieWrites };
}

test("refresh sends the Vercel Edge fetch bridge a URL string and intact request options", async () => {
  const url = "https://project.supabase.co/auth/v1/token?grant_type=refresh_token";
  const body = JSON.stringify({ refresh_token: "edge-fixture" });
  const bridgeFetch: typeof fetch = async (input, options) => {
    if (typeof input !== "string") throw new TypeError("Invalid URL: [object Request]");
    expect(input).toBe(url);
    expect(options?.method).toBe("POST");
    expect(new Headers(options?.headers).get("apikey")).toBe("fixture-key");
    expect(options?.body).toBe(body);
    expect(options?.signal).toBeDefined();
    return Response.json({ accepted: true });
  };
  const { createSupabaseServerTransport } = loadSourceModule<typeof import("../src/lib/supabase/server-fetch")>(
    "src/lib/supabase/server-fetch.ts", {}, { fetch: bridgeFetch, TextEncoder },
  );
  const response = await createSupabaseServerTransport().fetch(url, {
    method: "POST", headers: { apikey: "fixture-key", "Content-Type": "application/json" }, body,
  });
  expect(await response.json()).toEqual({ accepted: true });
});

test("eight concurrent requests share one refresh and all keep their session cookies", async () => {
  const f = fixture();
  const responses = await Promise.all(Array.from({ length: 8 }, () => f.module.refreshSupabaseSession(request())));
  expect(f.calls()).toBe(1);
  for (const result of responses) {
    expect(result.claims?.sub).toBe(userId);
    expect(result.response.cookies.getAll().some((cookie) => cookie.name === "sb-project-auth-token" && cookie.value !== "")).toBe(true);
    expect(result.response.cookies.getAll().some((cookie) => cookie.maxAge === 0)).toBe(false);
  }
});

test("ordinary POST Request bodies reach fetch without being consumed by refresh detection", async () => {
  const original = new Request("https://project.supabase.co/rest/v1/items", {
    method: "POST", body: JSON.stringify({ name: "fixture" }),
  });
  const { createSupabaseServerTransport } = loadSourceModule<typeof import("../src/lib/supabase/server-fetch")>(
    "src/lib/supabase/server-fetch.ts", {}, { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const forwarded = new Request(input, init);
      return Response.json(await forwarded.json());
    }, TextEncoder },
  );
  const response = await createSupabaseServerTransport().fetch(original);
  expect(await response.json()).toEqual({ name: "fixture" });
});

test("temporary user lookup failure keeps cookies from a successful token rotation", async () => {
  const f = fixture("user-unavailable");
  const req = request();
  const previousCookie = req.cookies.get("sb-project-auth-token")?.value;
  const result = await f.module.refreshSupabaseSession(req);
  expect(result.unavailable).toBe(true);
  expect(result.response.status).toBe(503);
  expect(f.calls()).toBe(1);
  expect(req.cookies.get("sb-project-auth-token")?.value).not.toBe(previousCookie);
  const cookie = result.response.cookies.get("sb-project-auth-token");
  expect(cookie?.value).toBeTruthy();
  expect(cookie?.maxAge).not.toBe(0);
  expect(cookie?.value).toBe(req.cookies.get("sb-project-auth-token")?.value);
});

test("refreshes for different sessions are never shared", async () => {
  const f = fixture();
  const results = await Promise.all([f.module.refreshSupabaseSession(request("session-a")), f.module.refreshSupabaseSession(request("session-b"))]);
  expect(f.calls()).toBe(2);
  expect(results[0].response.cookies.get("sb-project-auth-token")?.value).not.toBe(results[1].response.cookies.get("sb-project-auth-token")?.value);
  expect(results.every((result) => result.claims?.sub === userId)).toBe(true);
});

test("a refresh conflict on another instance is retried without deleting the session", async () => {
  const f = fixture("initial-conflict");
  const result = await f.module.refreshSupabaseSession(request());
  expect(f.calls()).toBe(2);
  expect(result.claims?.sub).toBe(userId);
  expect(result.response.cookies.getAll().some((cookie) => cookie.maxAge === 0)).toBe(false);
});

test("an actually invalid refresh token remains an authoritative rejection", async () => {
  const f = fixture("invalid-token");
  const result = await f.module.refreshSupabaseSession(request());
  expect(result.claims).toBeNull();
  expect(result.unavailable).toBe(false);
  expect(result.response.cookies.getAll().some((cookie) => cookie.name === "sb-project-auth-token" && cookie.maxAge === 0)).toBe(true);
});

test("the protected-page redirect forwards the invalid-session cookie deletion", async () => {
  const f = fixture("invalid-token");
  const { middleware } = loadSourceModule<typeof import("../src/middleware")>("src/middleware.ts", {
    "@/lib/supabase/middleware": f.module,
  });
  const response = await middleware(request("fixture-refresh", "/"));
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("https://app.test/login");
  expect(response.cookies.get("sb-project-auth-token")?.maxAge).toBe(0);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("GoTrue legacy conflict codes preserve cookies after refresh contention", async () => {
  const f = fixture("legacy-conflict");
  const result = await f.module.refreshSupabaseSession(request());
  expect(result.unavailable).toBe(true);
  expect(result.response.status).toBe(503);
  expect(result.response.cookies.getAll()).toEqual([]);
  expect(f.calls()).toBe(3);
});

test("persistent cross-instance conflicts return 503 promptly without clearing cookies", async () => {
  const f = fixture("persistent-conflict");
  const started = Date.now();
  const result = await f.module.refreshSupabaseSession(request());
  expect(result.unavailable).toBe(true);
  expect(result.response.status).toBe(503);
  expect(result.response.headers.get("retry-after")).toBe("3");
  expect(result.response.cookies.getAll()).toEqual([]);
  expect(f.calls()).toBeLessThanOrEqual(6);
  expect(Date.now() - started).toBeLessThan(2_000);
});

test("route clients retain the original refresh conflict and never clear browser cookies", async () => {
  const f = fixture("persistent-conflict");
  const client = await f.server.createSupabaseServerClient();
  const result = await client.auth.getClaims();
  expect(result.error).toMatchObject({ status: 409, code: "conflict" });
  expect(f.cookieWrites()).toBe(0);
});

test("a transient middleware auth failure stops API writes and protected-page redirects", async () => {
  const { middleware } = loadSourceModule<typeof import("../src/middleware")>("src/middleware.ts", {
    "@/lib/supabase/middleware": { refreshSupabaseSession: async () => ({
      response: new Response(JSON.stringify({ error: "retry" }), { status: 503, headers: { "Retry-After": "3" } }),
      claims: null, unavailable: true,
    }) },
  });
  for (const path of ["/api/lanflow/cash-branch-transfers", "/income-expense"]) {
    const result = await middleware(new NextRequest(`https://app.test${path}`, { method: path.startsWith("/api/") ? "POST" : "GET" }));
    expect(result.status).toBe(503);
    expect(result.headers.get("location")).toBeNull();
    expect(result.headers.get("x-middleware-next")).toBeNull();
    expect(result.headers.get("retry-after")).toBe("3");
  }
});

test("header-authenticated APIs do not refresh an unrelated cookie session", async () => {
  const { middleware } = loadSourceModule<typeof import("../src/middleware")>("src/middleware.ts", {
    "@/lib/supabase/middleware": { refreshSupabaseSession: async () => { throw new Error("Cookie identity must not be used"); } },
  });
  const result = await middleware(new NextRequest("https://app.test/api/lanflow/cassava-bills", { headers: { authorization: "Bearer fixture-token" } }));
  expect(result.headers.get("x-middleware-rewrite")).toBe("https://app.test/api/lanflow/rubber-bills");
  expect(result.headers.get("x-middleware-request-authorization")).toBe("Bearer fixture-token");
  expect(result.headers.get("x-middleware-request-x-lanflow-product")).toBe("cassava");
});
