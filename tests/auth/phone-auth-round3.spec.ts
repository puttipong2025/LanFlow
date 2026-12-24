import { expect, test } from "@playwright/test";
import { loadSourceModule } from "../helpers/load-source-module";

const id = "a1380000-0000-4000-8000-000000000001";
for (const status of [200, 422, 429, 503]) {
  test(`self password Auth update status ${status} preserves the response and readable-copy contract`, async () => {
    let profileWrites = 0, authWrites = 0;
    const route = loadSourceModule<typeof import("../../src/app/api/auth/password/route")>("src/app/api/auth/password/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id, phone: "+8562023123456" } }) },
      "@/lib/supabase/config": { getSupabaseUrl: () => "http://localhost", getSupabasePublishableKey: () => "test-key" },
      "@supabase/supabase-js": { createClient: () => ({ auth: {
        signInWithPassword: async () => ({ error: null, data: { user: { id } } }), signOut: async () => ({ error: null }),
      } }) },
      "@/lib/server/supabase-admin": { createSupabaseAdminClient: () => {
        const query = { update: () => { profileWrites++; return query; }, eq: () => query, select: () => query, maybeSingle: async () => ({ error: null, data: { id } }) };
        return { from: () => query, auth: { admin: { updateUserById: async () => {
          authWrites++; return { error: status === 200 ? null : { status, code: status === 422 ? "weak_password" : "unavailable", message: status === 422 ? "New password rejected" : "Request unavailable" } };
        } } } };
      } },
    });
    const response = await route.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ currentPassword: "password123", newPassword: "password456", confirmPassword: "password456" }) }) as never);
    expect(response.status).toBe(status === 200 ? 200 : status === 422 ? 400 : 503);
    if (status === 429 || status === 503) {
      expect(response.headers.get("Retry-After")).toBe("3");
      expect((await response.json()).errorMessage).toContain("ลองเข้าสู่ระบบด้วยรหัสใหม่ก่อน");
    }
    if (status === 422) expect((await response.json()).errorMessage).toContain("รหัสผ่านอื่น");
    expect(authWrites).toBe(1);
    expect(profileWrites).toBe(status === 200 ? 2 : 1);
  });
}
