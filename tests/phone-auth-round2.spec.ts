import { expect, test } from "@playwright/test";
import { classifyAuthClaimsFailure } from "../src/lib/server/auth-access-failure";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "a1380000-0000-4000-8000-000000000001";
const limited = { status: 429, name: "AuthApiError", code: "over_request_rate_limit", message: "Request rate limit reached" };

for (const status of [401, 422, 429, 503]) {
  test(`Auth failure classifier distinguishes upstream status ${status}`, () => {
    expect(classifyAuthClaimsFailure({ claimsError: { ...limited, status }, hasUserId: false })?.status).toBe(status === 429 || status >= 500 ? 503 : 401);
  });
}

for (const stage of ["verify", "lookup", "update"] as const) {
  test(`phone change reports throttling at ${stage} as retryable without later writes`, async () => {
    let writes = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>("src/app/api/lanflow/admin/users/[id]/phone/route.ts", {
      "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: stage === "verify" ? id : "other", phone: "+8562023123456" } }) },
      "@/lib/supabase/config": { getSupabaseUrl: () => "http://localhost", getSupabasePublishableKey: () => "test-key" },
      "@supabase/supabase-js": { createClient: () => ({ auth: { signInWithPassword: async () => ({ error: limited, data: { user: null } }) } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({
        rpc: async () => { writes++; return { error: null }; },
        auth: { admin: {
          getUserById: async () => stage === "lookup" ? { error: limited, data: { user: null } } : { error: null, data: { user: { id, phone: "66819991381" } } },
          updateUserById: async () => { writes++; return { error: limited }; },
        } },
      }) },
    });
    const response = await route.PATCH(new Request("http://localhost", { method: "PATCH", headers: { Origin: "http://localhost" }, body: JSON.stringify({ phone: "+8562023123457", currentPassword: "password123" }) }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("3");
    expect(writes).toBe(stage === "update" ? 2 : 0);
  });
}

test("self password verification does not report upstream throttling as a wrong password", async () => {
  let writes = 0;
  const route = loadSourceModule<typeof import("../src/app/api/auth/password/route")>("src/app/api/auth/password/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id, phone: "+8562023123456" } }) },
    "@/lib/supabase/config": { getSupabaseUrl: () => "http://localhost", getSupabasePublishableKey: () => "test-key" },
    "@supabase/supabase-js": { createClient: () => ({ auth: { signInWithPassword: async () => ({ error: limited, data: { user: null } }) } }) },
    "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => { writes++; throw new Error("must not write"); } },
  });
  const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ currentPassword: "password123", newPassword: "password456", confirmPassword: "password456" }) }) as never);
  expect(response.status).toBe(503);
  expect(response.headers.get("Retry-After")).toBe("3");
  expect(writes).toBe(0);
});
