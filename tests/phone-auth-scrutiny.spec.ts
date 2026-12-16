import { expect, test } from "@playwright/test";
import { getPhoneCountry } from "../src/lib/phone";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "a1380000-0000-4000-8000-000000000001";

test("a local Thai profile is not silently reinterpreted as a Lao phone when editing", () => {
  expect(getPhoneCountry("0302123456")).toBe("TH");
  expect(getPhoneCountry("+856302123456")).toBe("LA");
});

for (const [stage, error, status] of [
  ["prepare", { code: "PGRST002", message: "Could not query the database for the schema cache. Retrying." }, 503],
  ["prepare", { code: "P0001", message: "FORBIDDEN" }, 403],
  ["prepare", { code: "P0001", message: "INVALID_PHONE" }, 409],
  ["update", { status: 503, name: "AuthApiError", message: "Service unavailable" }, 503],
  ["update", { status: 422, code: "phone_exists", message: "Phone exists" }, 409],
] as const) {
  test(`phone change ${stage} error ${error.message} returns ${status}`, async () => {
    let updates = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/phone/route")>("src/app/api/lanflow/admin/users/[id]/phone/route.ts", {
      "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: "other-actor" } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({
        rpc: async () => ({ error: stage === "prepare" ? error : null }),
        auth: { admin: {
          getUserById: async () => ({ data: { user: { id, phone: "66819991381" } }, error: null }),
          updateUserById: async () => { updates++; return { error: stage === "update" ? error : null }; },
        } },
      }) },
    });
    const response = await route.PATCH(new Request("http://localhost", { method: "PATCH", headers: { Origin: "http://localhost" }, body: JSON.stringify({ phone: "+8562023123456" }) }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(status);
    if (status === 503) expect(response.headers.get("Retry-After")).toBe("3");
    expect(updates).toBe(stage === "prepare" ? 0 : 1);
  });
}

for (const verifiedId of [id, "a1380000-0000-4000-8000-000000000002", null]) {
  test(`self password verification must match the acting Auth user (${verifiedId ?? "no user"})`, async () => {
    let writes = 0;
    const module = loadSourceModule<typeof import("../src/app/api/auth/password/route")>("src/app/api/auth/password/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id, phone: "+8562023123456" } }) },
      "@/lib/supabase/config": { getSupabaseUrl: () => "http://localhost", getSupabasePublishableKey: () => "test-key" },
      "@supabase/supabase-js": { createClient: () => ({ auth: {
        signInWithPassword: async () => ({ error: null, data: { user: verifiedId ? { id: verifiedId, user_metadata: {} } : null } }),
        signOut: async () => ({ error: null }),
      } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => {
        writes++;
        const query = { update: () => query, eq: () => query, select: () => query, maybeSingle: async () => ({ error: null, data: { id } }) };
        return { from: () => query, auth: { admin: { updateUserById: async () => ({ error: null }) } } };
      } },
    });
    const response = await module.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ currentPassword: "old-password", newPassword: "new-password", confirmPassword: "new-password" }) }) as never);
    expect(response.status).toBe(verifiedId === id ? 200 : 400);
    expect(writes).toBe(verifiedId === id ? 1 : 0);
  });
}

test("self password change contains admin-client construction failures in its JSON response", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/auth/password/route")>("src/app/api/auth/password/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id, phone: "+8562023123456" } }) },
    "@/lib/supabase/config": { getSupabaseUrl: () => "http://localhost", getSupabasePublishableKey: () => "test-key" },
    "@supabase/supabase-js": { createClient: () => ({ auth: {
      signInWithPassword: async () => ({ error: null, data: { user: { id } } }), signOut: async () => ({ error: null }),
    } }) },
    "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => { throw new Error("test configuration unavailable"); } },
  });
  const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ currentPassword: "old-password", newPassword: "new-password", confirmPassword: "new-password" }) }) as never);
  expect(response.status).toBe(500);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.json()).toEqual({ errorMessage: "เตรียมเปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่" });
});
