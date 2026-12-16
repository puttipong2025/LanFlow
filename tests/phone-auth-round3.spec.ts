import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

for (const [error, expected] of [
  [{ code: "phone_exists", status: 422, message: "Phone already registered" }, 409],
  [{ code: "user_already_exists", status: 422, message: "User already registered" }, 409],
  [{ code: "over_request_rate_limit", status: 429, message: "Request rate limit reached" }, 503],
  [{ code: "unexpected_failure", status: 503, message: "Auth unavailable" }, 503],
  [{ message: "private diagnostic should not reach client" }, 500],
] as const) {
  test(`account provisioning classifies ${error.message} as ${expected} without profile writes`, async () => {
    let profiles = 0, deleted = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/route")>("src/app/api/lanflow/admin/users/route.ts", {
      "@/lib/server/auth": { requireRoleOrSystemManager: async () => ({ ok: true, auth: { role: "super_admin" }, supabase: { rpc: async () => { profiles++; return { error: null }; } } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({ auth: { admin: {
        createUser: async () => ({ error, data: { user: null } }), deleteUser: async () => { deleted++; return { error: null }; },
      } } }) },
    }, { console: { error: () => {} } });
    const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ name: "Lao account fixture", phone: "+8562023123456", password: "password123", role: "user", locationIds: [] }) }) as never);
    expect(response.status).toBe(expected);
    if (expected === 503) expect(response.headers.get("Retry-After")).toBe("3");
    const body = await response.json();
    expect(body.errorMessage).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain(error.message);
    expect(profiles).toBe(0);
    expect(deleted).toBe(0);
  });
}

for (const [profileError, throws, expected] of [
  [{ code: "P0001", message: "FORBIDDEN: ไม่มีสิทธิ์สร้างบัญชีพนักงาน" }, false, 403],
  [{ code: "XX000", message: "private database diagnostic" }, false, 500],
  [new Error("connection lost during profile request"), true, 500],
] as const) {
  test(`profile provisioning failure ${throws ? "thrown" : profileError.message} rolls back only the newly created UUID`, async () => {
    let createdId = "", profileId = "";
    const deleted: string[] = [], profileCleanup: string[] = [];
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/route")>("src/app/api/lanflow/admin/users/route.ts", {
      "@/lib/server/auth": { requireRoleOrSystemManager: async () => ({ ok: true, auth: { role: "super_admin" }, supabase: { rpc: async (_name: string, args: { p_user_id: string }) => {
        profileId = args.p_user_id; if (throws) throw profileError; return { error: profileError };
      } } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => ({
        from: () => ({ delete: () => ({ eq: async (_column: string, value: string) => { profileCleanup.push(value); return { error: null }; } }) }),
        auth: { admin: {
          createUser: async (args: { id: string }) => { createdId = args.id; return { error: null, data: { user: { id: args.id } } }; },
          deleteUser: async (id: string) => { deleted.push(id); return { error: null }; },
        } },
      }) },
    }, { console: { error: () => {} } });
    const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ name: "Lao account fixture", phone: "+8562023123456", password: "password123", role: "user", locationIds: [] }) }) as never);
    expect(response.status).toBe(expected);
    expect(createdId).toBeTruthy(); expect(profileId).toBe(createdId);
    expect(deleted).toEqual([createdId]);
    expect(profileCleanup).toEqual(throws ? [createdId] : []);
  });
}
