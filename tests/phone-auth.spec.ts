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
