import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "a1380000-0000-4000-8000-000000000001";
const endpoint = "src/app/api/lanflow/admin/users/[id]/phone/route.ts";
const request = (body: string) => new Request("http://localhost", { method: "PATCH", headers: { Origin: "http://localhost" }, body });
const context = { params: Promise.resolve({ id }) };

test("malformed phone-change inputs are rejected before constructing the admin client", async () => {
  let clients = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>(endpoint, {
    "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: "other" } }) },
    "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => { clients++; throw new Error("must not construct"); } },
  });
  for (const body of ["{", "null", "[]", '{"phone":12}', '{"phone":"+85602023123456"}', '{"phone":"+8562023123456x"}']) {
    expect((await route.PATCH(request(body), context)).status, body).toBe(400);
  }
  expect(clients).toBe(0);
});

for (const [input, stored] of [["0819991381", "66819991381"], ["+856 20 2312 3456", "8562023123456"]]) {
  test(`repeating the same phone ${input} does not prepare or update Auth`, async () => {
    let writes = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>(endpoint, {
      "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: "other" } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({
        rpc: async () => { writes++; return { error: null }; },
        auth: { admin: { getUserById: async () => ({ data: { user: { id, phone: stored } }, error: null }), updateUserById: async () => { writes++; return { error: null }; } } },
      }) },
    });
    const response = await route.PATCH(request(JSON.stringify({ phone: input })), context);
    expect(response.status).toBe(409);
    expect((await response.json()).errorCode).toBe("UNCHANGED");
    expect(writes).toBe(0);
  });
}

for (const status of [401, 403, 404, 503]) {
  test(`privileged user lookup ${status} only reports a missing target for actual 404`, async () => {
    let writes = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>(endpoint, {
      "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: "other" } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({
        rpc: async () => { writes++; return { error: null }; },
        auth: { admin: { getUserById: async () => ({ data: { user: null }, error: { status, code: status === 403 ? "not_admin" : "lookup_failed", message: "Synthetic privileged lookup failure" } }), updateUserById: async () => { writes++; return { error: null }; } } },
      }) },
    });
    const response = await route.PATCH(request(JSON.stringify({ phone: "+8562023123456" })), context);
    expect(response.status).toBe(status === 404 ? 404 : 503);
    if (status !== 404) expect(response.headers.get("Retry-After")).toBe("3");
    expect(writes).toBe(0);
  });
}

for (const verifiedId of [id, "a1380000-0000-4000-8000-000000000002", null]) {
  test(`phone self-verification cleans up the temporary successful session for ${verifiedId ?? "bad credentials"}`, async () => {
    let signedOut = 0, clients = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>(endpoint, {
      "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: id, phone: "0819991381" } }) },
      "@/lib/supabase/config": { getSupabaseUrl: () => "http://localhost", getSupabasePublishableKey: () => "test-key" },
      "@supabase/supabase-js": { createClient: () => ({ auth: {
        signInWithPassword: async () => ({ data: { user: verifiedId ? { id: verifiedId } : null }, error: verifiedId ? null : { status: 401 } }),
        signOut: async (options: unknown) => { signedOut++; expect(options).toEqual({ scope: "local" }); return { error: null }; },
      } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => {
        clients++; return { rpc: async () => ({ error: null }), auth: { admin: {
          getUserById: async () => ({ data: { user: { id, phone: "66819991381" } }, error: null }), updateUserById: async () => ({ error: null }),
        } } };
      } },
    });
    const response = await route.PATCH(request(JSON.stringify({ phone: "+8562023123456", currentPassword: "password123" })), context);
    expect(response.status).toBe(verifiedId === id ? 200 : 400);
    expect(signedOut).toBe(verifiedId ? 1 : 0);
    expect(clients).toBe(verifiedId === id ? 1 : 0);
  });
}
