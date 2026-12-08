import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import type { Profile } from "../src/types";
import { canManageMasterRow, masterResult, sortMasterRows } from "../src/lib/master-data";

const id = "8d080000-0000-4000-8000-000000000001";
const location = "8d080000-0000-4000-8000-000000000011";
const admin: Profile = { id, name: "Test", phone: "0898800001", role: "admin", isActive: true, locationIds: [location] };

test("delegation grants both modules inside the assigned branch and excludes global names", () => {
  expect(canManageMasterRow(admin, location)).toBe(false);
  const delegated = { ...admin, canManageMasterData: true };
  expect(canManageMasterRow(delegated, location)).toBe(true);
  expect(canManageMasterRow(delegated, null)).toBe(false);
  expect(canManageMasterRow(delegated, "another-branch")).toBe(false);
  expect(canManageMasterRow({ ...delegated, isActive: false }, location)).toBe(false);
});

test("Super Admin and System Manager manage global rows; User cannot inherit delegation", () => {
  expect(canManageMasterRow({ ...admin, role: "super_admin" }, null)).toBe(true);
  expect(canManageMasterRow({ ...admin, canAccessSystemManager: true }, null)).toBe(true);
  expect(canManageMasterRow({ ...admin, role: "user", canManageMasterData: true }, location)).toBe(false);
});

test("sorting uses created date, deterministic ties, and does not mutate the source", () => {
  const rows = [{ id: "b", createdAt: "2026-12-08" }, { id: "a", createdAt: "2026-12-08" }, { id: "c", createdAt: "2020-01-01" }];
  expect(sortMasterRows(rows, true).map(r => r.id)).toEqual(["c", "a", "b"]);
  expect(sortMasterRows(rows, false).map(r => r.id)).toEqual(["b", "a", "c"]);
  expect(rows.map(r => r.id)).toEqual(["b", "a", "c"]);
});

test("sorting retains PostgreSQL microseconds for records created within the same millisecond", () => {
  const rows = [{ id: "a", createdAt: "2026-12-08T00:00:00.000002Z" }, { id: "z", createdAt: "2026-12-08T00:00:00.000001Z" }];
  expect(sortMasterRows(rows, true).map(r => r.id)).toEqual(["z", "a"]);
});

test("write acknowledgement must contain a matching real record ID", () => {
  for (const value of [null, {}, { id: "temporary" }, { id: location }]) expect(() => masterResult(value, id)).toThrow();
  expect(masterResult({ id }, id)).toEqual({ id });
});

function submissionHarness(save: (payload: { name: string }) => Promise<unknown>) {
  const states: unknown[] = [], refs: { current: unknown }[] = [];
  let si = 0, ri = 0;
  const { useMasterSubmission } = loadSourceModule<typeof import("../src/hooks/useMasterSubmission")>("src/hooks/useMasterSubmission.ts", {
    react: {
      useEffect: () => {},
      useRef: (value: unknown) => refs[ri++] ?? (refs[ri - 1] = { current: value }),
      useState: (value: unknown) => { const i = si++; if (!(i in states)) states[i] = value;
        return [states[i], (next: unknown) => { states[i] = next; }]; },
    },
  });
  return () => { si = 0; ri = 0; return useMasterSubmission(save); };
}

test("same-tick submissions produce one write and remain busy until acknowledgement", async () => {
  let finish!: () => void; const calls: unknown[] = [];
  const render = submissionHarness(async payload => { calls.push(payload); await new Promise<void>(resolve => { finish = resolve; }); });
  const form = render();
  const first = form.submit({ name: "First" });
  await form.submit({ name: "Duplicate" });
  expect(calls).toEqual([{ name: "First" }]);
  expect(render().busy).toBe(true);
  finish(); await first;
  expect(render().locked).toBe(false);
});

test("ambiguous failure retries the original payload while a definitive rejection unlocks editing", async () => {
  const calls: { name: string }[] = [];
  let code = "";
  const render = submissionHarness(async payload => { calls.push(payload); throw Object.assign(new Error("Failure"), { code }); });
  await render().submit({ name: "Original" });
  expect(render().uncertain).toBe(true);
  code = "22023";
  await render().submit({ name: "Changed" });
  expect(calls[1]).toEqual({ name: "Original" });
  expect(render().locked).toBe(false);
  await render().submit({ name: "Changed" });
  expect(calls[2]).toEqual({ name: "Changed" });
});

test("permission API verifies actor, input and acknowledgement", async () => {
  let result: unknown = true; const calls: unknown[] = [];
  const { PATCH } = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/master-data-access/route")>("src/app/api/lanflow/admin/users/[id]/master-data-access/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: {
      rpc: async (name: string, args: unknown) => { calls.push([name, args]); return { data: result, error: null }; },
    } }) },
  });
  const send = (body: unknown) => PATCH(new Request("http://local", { method: "PATCH", body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) });
  expect((await send({ canManageMasterData: "true" })).status).toBe(400);
  expect(calls).toEqual([]);
  expect((await send({ canManageMasterData: true })).status).toBe(200);
  expect(calls[0]).toEqual(["set_master_data_access", { p_user: id, p_enabled: true }]);
  result = false;
  expect((await send({ canManageMasterData: true })).status).toBe(503);
});
