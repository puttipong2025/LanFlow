import { expect, test } from "@playwright/test";
import { formatProfilePhone, getPhoneCountry, isSupportedMobilePhone, normalizePhoneToE164 } from "../src/lib/phone";
import { loadSourceModule } from "./helpers/load-source-module";

for (const [input, country, expected] of [
  ["0812345678", "TH", "+66812345678"],
  ["+66 81-234-5678", "LA", "+66812345678"],
  ["66812345678", "TH", "+66812345678"],
  ["02023123456", "LA", "+8562023123456"],
  ["20 2312 3456", "LA", "+8562023123456"],
  ["+856 20 2312 3456", "TH", "+8562023123456"],
  ["8562023123456", "TH", "+8562023123456"],
  ["0302123456", "LA", "+856302123456"],
  ["+13334445555", "TH", "+13334445555"],
] as const) {
  test(`phone identity ${input}/${country} resolves to ${expected}`, () => {
    expect(normalizePhoneToE164(input, country)).toBe(expected);
    expect(normalizePhoneToE164(formatProfilePhone(expected))).toBe(expected);
  });
}

for (const input of ["02023123456", "+85602023123456", "+660812345678", "081abc2345678", "++8562023123456", "+1234567890123456", "", "0812345678 ext 9"]) {
  test(`invalid or ambiguous phone ${JSON.stringify(input)} is rejected without silently changing identity`, () => {
    expect(() => normalizePhoneToE164(input)).toThrow();
  });
}

test("profile formatting preserves Thai identifiers and the Lao country code", () => {
  expect(formatProfilePhone("+66812345678")).toBe("0812345678");
  expect(formatProfilePhone("+8562023123456")).toBe("+8562023123456");
  expect(getPhoneCountry("+8562023123456")).toBe("LA");
  expect(getPhoneCountry("0812345678")).toBe("TH");
  expect(isSupportedMobilePhone("+8562023123456")).toBe(true);
  expect(isSupportedMobilePhone("+856302123456")).toBe(true);
  expect(isSupportedMobilePhone("+85621212862")).toBe(false);
  expect(isSupportedMobilePhone("+13334445555")).toBe(false);
});

test("login uses the selected country before password authentication and rejects invalid local phones before sending", async () => {
  const sent: unknown[] = [];
  const module = loadSourceModule<typeof import("../src/hooks/use-auth")>("src/hooks/use-auth.ts", {
    react: { useCallback: (fn: unknown) => fn, useEffect: () => {}, useRef: (current: unknown) => ({ current }), useState: (value: unknown) => [value, () => {}] },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
    "@/lib/supabase/client": { createSupabaseBrowserClient: () => ({ auth: { signInWithPassword: async (body: unknown) => { sent.push(body); return { error: { message: "Invalid login" } }; } } }) },
  });
  const auth = module.useAuth();
  await auth.login("02023123456", "secret", "LA");
  expect(sent).toEqual([{ phone: "+8562023123456", password: "secret" }]);
  const result = await auth.login("02023123456", "secret", "TH");
  expect(result.success).toBe(false);
  expect(sent).toHaveLength(1);
});

for (const upstream of ["pending", "html"] as const) test(`interactive login reports a retryable error when profile verification returns ${upstream}`, async () => {
  const { useAuth } = loadSourceModule<typeof import("../src/hooks/use-auth")>("src/hooks/use-auth.ts", {
    react: { useCallback: (fn: unknown) => fn, useEffect: () => {}, useRef: (current: unknown) => ({ current }), useState: (value: unknown) => [value, () => {}] },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
    "@/lib/browser-bootstrap": { bootstrapBrowserApproval: async () => {} },
    "@/lib/auth-fetch": {
      authFetch: (_url: string, init: RequestInit) => upstream === "html"
        ? Promise.resolve(new Response("<html>Temporary failure</html>", { status: 503 }))
        : new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })),
    },
    "@/lib/supabase/client": { createSupabaseBrowserClient: () => ({ auth: { signInWithPassword: async () => ({ error: null }) } }) },
  }, { AbortSignal: { any: AbortSignal.any.bind(AbortSignal), timeout: () => AbortSignal.timeout(30) } });
  const result = await Promise.race([
    useAuth().login("0812345678", "password123"),
    new Promise(resolve => setTimeout(() => resolve("still waiting"), 400)),
  ]);
  expect(result).toEqual({ success: false, error: "ระบบยืนยันสิทธิ์ชั่วคราวไม่พร้อมใช้งาน กรุณาลองใหม่" });
});

function authCheckHarness({ failCacheWrites = false } = {}) {
  const states: unknown[] = [];
  const effects: Array<() => unknown> = [];
  const requests: Array<(response: Response) => void> = [];
  const requestSignals: Array<AbortSignal | null | undefined> = [];
  let signOutCalls = 0;
  let sessionEvent!: (event: string, session: { user: { id: string } }) => void;
  const cache = new Map<string, string>();
  const localStorage = {
    get length() { return cache.size; },
    key: (index: number) => [...cache.keys()][index] ?? null,
    getItem: (key: string) => cache.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failCacheWrites) throw new Error("Quota exceeded");
      cache.set(key, value);
    },
    removeItem: (key: string) => cache.delete(key),
  };
  const { useAuth: invokeAuthHook } = loadSourceModule<typeof import("../src/hooks/use-auth")>("src/hooks/use-auth.ts", {
    react: {
      useCallback: (callback: unknown) => callback,
      useEffect: (callback: () => unknown) => effects.push(callback),
      useRef: (current: unknown) => ({ current }),
      useState: (initial: unknown) => {
        const index = states.push(initial) - 1;
        return [initial, (value: unknown) => { states[index] = value; }];
      },
    },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
    "@/lib/connectivity": { isDeviceOnline: () => true },
    "@/lib/browser-bootstrap": { bootstrapBrowserApproval: async () => {} },
    "@/lib/auth-fetch": {
      authFetch: (_path: string, init?: RequestInit) => {
        requestSignals.push(init?.signal);
        return new Promise<Response>((resolve) => requests.push(resolve));
      },
      setAuthRecoveryPending: () => {},
    },
    "@/lib/supabase/client": { createSupabaseBrowserClient: () => ({ auth: {
      signInWithPassword: async () => ({ error: null }),
      signOut: async () => { signOutCalls += 1; return { error: null }; },
      onAuthStateChange: (callback: typeof sessionEvent) => {
        sessionEvent = callback;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    } }) },
  }, { window: { localStorage }, localStorage });
  const profile = (id: string) => Response.json({ profile: { id } });
  const auth = invokeAuthHook();
  const bootstrap = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-cache")>(
    "src/lib/lanflow/bootstrap-cache.ts", {}, { localStorage }
  );
  return {
    auth, states, requests, requestSignals, profile, cache, bootstrap,
    signOutCalls: () => signOutCalls,
    start: () => effects[1](),
    event: (event: string, id: string) => sessionEvent(event, { user: { id } }),
  };
}

test("profile verification from an interactive login cannot restore a signed-out session", async () => {
  const { auth, states, requests, requestSignals, profile, event, start, cache } = authCheckHarness();
  start();
  await expect.poll(() => requests.length).toBe(1);
  requests[0](Response.json({}, { status: 401 }));
  await expect.poll(() => states[1]).toBe(false);

  const login = auth.login("0812345678", "password123");
  await expect.poll(() => requests.length).toBe(2);
  event("SIGNED_OUT", "first");
  const retry = auth.login("0812345678", "password123");
  await expect.poll(() => requests.length).toBe(3);
  requests[1](profile("first"));

  expect((await login).success).toBe(false);
  expect(requestSignals[1]?.aborted).toBe(true);
  expect(states[0]).toBeNull();
  expect(cache.has("lanflow:auth-profile:first")).toBe(false);

  requests[2](profile("second"));
  expect((await retry).success).toBe(true);
  expect(states[0]).toEqual({ id: "second" });
});

test("a late denial from an interactive login cannot sign out the newly switched account", async () => {
  const { auth, states, requests, profile, event, start, signOutCalls } = authCheckHarness();
  start();
  event("INITIAL_SESSION", "first");
  await expect.poll(() => requests.length).toBe(1);
  requests[0](Response.json({}, { status: 401 }));
  await expect.poll(() => states[1]).toBe(false);

  const login = auth.login("0812345678", "password123");
  await expect.poll(() => requests.length).toBe(2);
  event("SIGNED_IN", "second");
  await expect.poll(() => requests.length).toBe(3);
  requests[2](profile("second"));
  await expect.poll(() => states[0]).toEqual({ id: "second" });
  requests[1](Response.json({}, { status: 403 }));
  expect((await login).success).toBe(false);
  expect(signOutCalls()).toBe(0);
});

for (const hadSnapshot of [false, true]) test(`sign-out blocks a late bootstrap write ${hadSnapshot ? "after removing a saved snapshot" : "before the first snapshot was saved"}`, async () => {
  const { states, requests, profile, event, start, cache, bootstrap } = authCheckHarness();
  const snapshot = {
    locations: [{ id: "branch-a", code: "A", name: "A", active: true }],
    profile: { id: "first", name: "A", phone: "", role: "admin" as const, isActive: true, locationIds: ["branch-a"] },
    selectedLocationId: "branch-a",
    confirmationMinutes: 15,
    rubberWeightAlertConfig: { thresholdKg: 10_000, intervalMinutes: 60 },
  };
  start();
  await expect.poll(() => requests.length).toBe(1);
  requests[0](profile("first"));
  await expect.poll(() => states[2]).toBe("online");
  const generation = bootstrap.readBootstrapCacheGeneration("first");
  if (hadSnapshot) bootstrap.writeBootstrapCache("first", snapshot, generation);

  event("SIGNED_OUT", "first");
  expect(cache.has("lanflow:auth-profile:first")).toBe(false);
  expect(bootstrap.readBootstrapCache("first")).toBeNull();
  bootstrap.writeBootstrapCache("first", snapshot, generation);
  expect(bootstrap.readBootstrapCache("first")).toBeNull();
});

test("late manual Auth recovery cannot restore a previous account", async () => {
  const { auth, states, requests, profile, event, start } = authCheckHarness();
  start();
  await expect.poll(() => requests.length).toBe(1);
  requests[0](profile("first"));
  await expect.poll(() => states[2]).toBe("online");

  event("TOKEN_REFRESHED", "first");
  await expect.poll(() => requests.length).toBe(2);
  requests[1](Response.json({}, { status: 503 }));
  await expect.poll(() => states[2]).toBe("reconnecting");
  expect(states[0]).toEqual({ id: "first" });
  const stale = auth.refreshProfile();
  expect(auth.refreshProfile()).toBe(stale);
  await expect.poll(() => requests.length).toBe(3);
  event("SIGNED_IN", "second");
  expect(states[0]).toBeNull();
  await expect.poll(() => requests.length).toBe(4);
  requests[3](profile("second"));
  await expect.poll(() => states[0]).toEqual({ id: "second" });
  requests[2](profile("first"));
  expect(await stale).toBe(false);
  expect(states[0]).toEqual({ id: "second" });
  event("TOKEN_REFRESHED", "second");
  await expect.poll(() => requests.length).toBe(5);
  requests[4](Response.json({}, { status: 401 }));
  await expect.poll(() => states[2]).toBe("signed_out");
  expect(states[0]).toBeNull();
});

test("an account switch before the first profile response ignores the old account", async () => {
  const { states, requests, profile, event, start, cache } = authCheckHarness();
  start();
  event("INITIAL_SESSION", "first");
  await expect.poll(() => requests.length).toBe(1);
  event("SIGNED_IN", "second");
  requests[0](profile("first"));
  await expect.poll(() => requests.length).toBe(2);
  expect(states[0]).toBeNull();
  expect(states[1]).toBe(true);
  expect(cache.has("lanflow:auth-profile:first")).toBe(false);
  requests[1](profile("second"));
  await expect.poll(() => states[0]).toEqual({ id: "second" });
  await expect.poll(() => states[1]).toBe(false);
});

test("Auth outage at startup cannot load another account's offline cache", async () => {
  const { states, requests, event, start, cache } = authCheckHarness();
  cache.set("lanflow:last-auth-user", "first");
  cache.set("lanflow:auth-profile:first", JSON.stringify({ profile: { id: "first" }, validatedAt: new Date().toISOString() }));
  start();
  event("INITIAL_SESSION", "second");
  await expect.poll(() => requests.length).toBe(1);
  requests[0](Response.json({}, { status: 503 }));
  await expect.poll(() => states[1]).toBe(false);
  expect(states[0]).toBeNull();
});

test("Auth outage at startup keeps a valid offline cache for the current account", async () => {
  const { states, requests, event, start, cache } = authCheckHarness();
  cache.set("lanflow:last-auth-user", "first");
  cache.set("lanflow:auth-profile:first", JSON.stringify({ profile: { id: "first" }, validatedAt: new Date().toISOString() }));
  start();
  event("INITIAL_SESSION", "first");
  await expect.poll(() => requests.length).toBe(1);
  requests[0](Response.json({}, { status: 503 }));
  await expect.poll(() => states[1]).toBe(false);
  expect(states[0]).toEqual({ id: "first" });
  expect(states[2]).toBe("offline");
});

test("Auth remains available when an optional cache write fails", async () => {
  const { states, requests, profile, start } = authCheckHarness({ failCacheWrites: true });
  start();
  await expect.poll(() => requests.length).toBe(1);
  requests[0](profile("first"));
  await expect.poll(() => states[1]).toBe(false);
  expect(states[0]).toEqual({ id: "first" });
  expect(states[2]).toBe("online");
});

test("an unauthorized response with a null body still ends the session", async () => {
  const { auth, states, requests, profile, start } = authCheckHarness();
  start();
  await expect.poll(() => requests.length).toBe(1);
  requests[0](profile("first"));
  await expect.poll(() => states[2]).toBe("online");
  const refresh = auth.refreshProfile();
  await expect.poll(() => requests.length).toBe(2);
  requests[1](Response.json(null, { status: 401 }));
  expect(await refresh).toBe(false);
  expect(states[2]).toBe("signed_out");
  expect(states[0]).toBeNull();
});

const id = "a1380000-0000-4000-8000-000000000001";
for (const [phone, expected] of [["+8562023123456", "+8562023123456"], ["+66812345678", "0812345678"]]) {
  test(`account creation stores an unambiguous profile phone for ${phone}`, async () => {
    let authPhone: unknown, profilePhone: unknown;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/route")>("src/app/api/lanflow/admin/users/route.ts", {
      "@/lib/server/auth": { requireRoleOrSystemManager: async () => ({ ok: true, auth: { role: "super_admin" }, supabase: { rpc: async (_name: string, args: { p_phone: string }) => { profilePhone = args.p_phone; return { error: null }; } } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({ auth: { admin: { createUser: async (args: { phone: string }) => { authPhone = args.phone; return { data: { user: { id, created_at: "2026-12-16" } }, error: null }; } } } }) },
    });
    const result = await route.POST(new Request("http://localhost/api/lanflow/admin/users", { method: "POST", body: JSON.stringify({ phone, name: "Phone fixture", password: "password123", role: "user", locationIds: [] }) }) as never);
    expect(result.status).toBe(201);
    expect(authPhone).toBe(phone);
    expect(profilePhone).toBe(expected);
    expect((await result.json()).user.phone).toBe(expected);
  });
}

for (const [phone, expected] of [["+8562023123456", "+8562023123456"], ["+66812345678", "0812345678"]]) {
  test(`phone-change API preserves country, identity and the existing guarded update for ${phone}`, async () => {
    const writes: unknown[] = [];
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>("src/app/api/lanflow/admin/users/[id]/phone/route.ts", {
      "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: "other-actor" } }) },
      "@/lib/server/sms-otp": { SMS_HEADERS: {}, isSmsMutationAllowed: () => true, smsError: (errorCode: string, status = 400) => Response.json({ errorCode }, { status }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({
        rpc: async (name: string, args: unknown) => { writes.push({ name, args }); return { error: null }; },
        auth: { admin: { getUserById: async () => ({ data: { user: { id, phone: "66899999999" } }, error: null }), updateUserById: async (target: string, args: unknown) => { writes.push({ target, args }); return { error: null }; } } },
      }) },
    });
    const result = await route.PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify({ phone }) }), { params: Promise.resolve({ id }) });
    expect(result.status).toBe(200);
    expect((await result.json()).phone).toBe(expected);
    expect(writes).toEqual([
      { name: "prepare_sms_phone_change", args: { p_actor: "other-actor", p_target: id, p_phone: phone.slice(1) } },
      { target: id, args: { phone, phone_confirm: true } },
    ]);
  });
}
