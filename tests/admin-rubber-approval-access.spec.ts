import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { deriveEffectiveCapabilities, profileRoleLabel } from "../src/lib/permissions";
import type { Profile } from "../src/types";
import { loadSourceModule } from "./helpers/load-source-module";
import { DEFAULT_RUBBER_WEIGHT_ALERT_CONFIG } from "../src/lib/lanflow/rubber-weight-alert";

const id = "7d000000-0000-4000-8000-000000000001";
const branch = "7d000000-0000-4000-8000-000000000011";
const profile: Profile = { id, name: "Admin", phone: "0897000031", role: "admin", isActive: true, locationIds: [branch], canApproveRubberBills: true };

test("standalone rubber approval does not confer unrelated capabilities", () => {
  expect(deriveEffectiveCapabilities(profile)).toEqual({ canManageSystem: false, canUseMoneyTransfer: false, canManageTimePayroll: false, canManageRubberExports: false, canManageMasterData: false, canApproveRubberBills: true });
  expect(deriveEffectiveCapabilities({ ...profile, role: "user" }).canApproveRubberBills).toBe(false);
  expect(deriveEffectiveCapabilities({ ...profile, canApproveRubberBills: false }).canApproveRubberBills).toBe(false);
  expect(deriveEffectiveCapabilities({ ...profile, canAccessSystemManager: true, canApproveRubberBills: false }).canApproveRubberBills).toBe(true);
  expect(profileRoleLabel(profile)).toBe("Admin");
  expect(profileRoleLabel({ ...profile, canAccessSystemManager: true })).toBe("System Manager");
  expect(profileRoleLabel({ ...profile, role: "super_admin" })).toBe("Super Admin");
});

function actualAuth(overrides: Partial<Profile> = {}) {
  const p = { ...profile, ...overrides };
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { id, name: p.name, role: p.role, is_active: p.isActive,
      can_access_super_admin_features: p.canAccessSystemManager, can_approve_rubber_bills: p.canApproveRubberBills }, error: null }),
  };
  return loadSourceModule<typeof import("../src/lib/server/auth")>("src/lib/server/auth.ts", {
    "@/lib/supabase/server": {
      parseBearerToken: () => "test-token",
      createSupabaseRequestClient: async () => ({
        auth: { getClaims: async () => ({ data: { claims: { sub: id } }, error: null }) },
        from: () => query,
        rpc: async (name: string) => ({ data: name === "sms_login_status" ? { status: "READY" } : [{ location_id: branch, is_primary: true }], error: null }),
      }),
    },
  });
}

for (const [name, changes, allowed] of [
  ["granted Admin", {}, true], ["ordinary Admin", { canApproveRubberBills: false }, false],
  ["User with stale flag", { role: "user" }, false], ["suspended Admin", { isActive: false }, false],
  ["System Manager", { canAccessSystemManager: true, canApproveRubberBills: false }, true],
  ["Super Admin", { role: "super_admin", canApproveRubberBills: false }, true],
] as const) test(`approval API guard: ${name}`, async () => {
  const auth = actualAuth(changes);
  const request = new Request("http://local/api/lanflow/rubber-bills/approval-requests/test/approve");
  const result = await auth.requireRubberApprover(request);
  expect(result.ok).toBe(allowed);
  if (result.ok) expect(result.auth.canApproveRubberBills).toBe(true);
  else expect(result.response.status).toBe(403);
});

test("standalone approval API guard keeps assigned scope", async () => {
  const result = await actualAuth().requireRubberApprover(new Request("http://local/api/lanflow/rubber-bills/approval-requests/test/approve"));
  expect(result.ok && result.auth.locationIds).toEqual([branch]);
  expect(result.ok && result.auth.canAccessSystemManager).toBe(false);
});

type RpcCall = { name: string; params: unknown };
function routeAuth(data: unknown, role: Profile["role"] = "super_admin") {
  const calls: RpcCall[] = [];
  const authorized = async () => ({ ok: true, auth: { sub: id, role }, supabase: {
    rpc: async (name: string, params: unknown) => { calls.push({ name, params }); return { data, error: null }; },
  } });
  return { calls, deps: { "@/lib/server/auth": { requireRole: authorized, requireSystemManager: authorized } } };
}

test("name API sends only name to self-scoped RPC and validates acknowledgement", async () => {
  const f = routeAuth({ id, name: "New name", auditId: branch });
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/self-name/route")>("src/app/api/lanflow/admin/self-name/route.ts", f.deps);
  const response = await route.PATCH(new Request("http://local", { method: "PATCH", body: JSON.stringify({ name: "New name" }) }) as never);
  expect(response.status).toBe(200);
  expect(f.calls).toEqual([{ name: "update_super_admin_self_name", params: { p_name: "New name" } }]);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

for (const extra of [{ id: branch }, { role: "admin" }, { locationIds: [branch] }]) test(`name API rejects extra target or privilege data ${JSON.stringify(extra)}`, async () => {
  const f = routeAuth({ id, name: "New", auditId: branch });
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/self-name/route")>("src/app/api/lanflow/admin/self-name/route.ts", f.deps);
  const response = await route.PATCH(new Request("http://local", { method: "PATCH", body: JSON.stringify({ name: "New", ...extra }) }) as never);
  expect(response.status).toBe(400);
  expect(f.calls).toEqual([]);
});

test("name API rejects another account's acknowledgement", async () => {
  const f = routeAuth({ id: branch, name: "Other", auditId: branch });
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/self-name/route")>("src/app/api/lanflow/admin/self-name/route.ts", f.deps);
  expect((await route.PATCH(new Request("http://local", { method: "PATCH", body: JSON.stringify({ name: "New" }) }) as never)).status).toBe(503);
});

test("grant API uses guarded RPC and requires matching boolean acknowledgement", async () => {
  for (const ack of [true, false, null]) {
    const f = routeAuth(ack);
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/rubber-approval-access/route")>("src/app/api/lanflow/admin/users/[id]/rubber-approval-access/route.ts", f.deps);
    const response = await route.PATCH(new Request("http://local", { method: "PATCH", body: JSON.stringify({ canApproveRubberBills: true }) }) as never, { params: Promise.resolve({ id }) });
    expect(response.status).toBe(ack === true ? 200 : 503);
    expect(f.calls).toEqual([{ name: "set_rubber_approval_access", params: { p_user_id: id, p_enabled: true } }]);
  }
});

test("permission controls expose the standalone toggle and explain its scope", () => {
  const controls = loadSourceModule<typeof import("../src/components/admin/PermissionStateControls")>("src/components/admin/PermissionStateControls.tsx", {});
  const noop = () => undefined;
  const actions = { onToggleMasterData: () => undefined, onToggleRole: noop, onToggleStatus: noop, onToggleSystemManager: noop, onToggleMoneyTransfer: noop, onToggleTimePayroll: noop, onToggleRubberExports: noop, onToggleRubberApprovals: noop };
  const render = (p: Profile) => renderToStaticMarkup(createElement(controls.PermissionStateControls, { user: p, updating: false, canManageSystem: true, canManagePermissions: true, ...actions }));
  expect(render(profile)).toContain("สิทธิ์อนุมัติบิลยาง");
  expect(render(profile)).toContain("เฉพาะสาขาที่ได้รับมอบหมาย");
  expect(render({ ...profile, canAccessSystemManager: true })).toContain("ปิด System Manager");
  expect(render({ ...profile, canAccessSystemManager: true })).not.toContain("ปิดสิทธิ์อนุมัติบิลยาง");
  expect(render({ ...profile, isActive: false })).not.toContain("สิทธิ์อนุมัติบิลยาง");
});

test("renaming refreshes the cached account name while preserving branch and settings state", () => {
  const values = new Map<string, string>();
  const cache = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-cache")>("src/lib/lanflow/bootstrap-cache.ts", {}, {
    localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
  });
  const original = { profile, locations: [{ id: branch, name: "Branch", code: "B1", active: true }], selectedLocationId: branch, confirmationMinutes: 15, rubberWeightAlertConfig: DEFAULT_RUBBER_WEIGHT_ALERT_CONFIG };
  cache.writeBootstrapCache(id, original);
  cache.updateBootstrapProfileName(id, "Renamed");
  expect(cache.readBootstrapCache(id)).toEqual({ ...original, profile: { ...profile, name: "Renamed" } });
  cache.updateBootstrapProfileName(branch, "Other");
  expect(values.size).toBe(1);
});
