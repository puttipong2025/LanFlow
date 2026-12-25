import { test, expect } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import type { BranchSettingsState } from "../src/lib/lanflow/branch-settings-groups";

const domain = loadSourceModule<typeof import("../src/lib/lanflow/branch-settings-groups")>("src/lib/lanflow/branch-settings-groups.ts", {});
const id = "a0000000-0000-4000-8000-000000000001", group = "b0000000-0000-4000-8000-000000000001";
const settings = { purchaseUi: { rubber: true, cassava: false, dried_cassava: false, revision: 20 }, kipSettings: { visible: false, rate: 0, revision: 30 }, fscSettings: { enabled: false, mode: "legacy" as const, rate: 1.5, revision: 40 } };
const state: BranchSettingsState = { groups: [], ungrouped: { revision: 1, settings }, locations: [{ id, name: "สาขา", code: "A", active: true, groupId: null, ...settings }] };

test("group drafts copy settings values but retain expected branch revisions", () => {
  const command = domain.buildGroupCommand(state, group, [id], settings);
  expect(command.settings?.kipSettings).toEqual({ visible: false, rate: 0, revision: 0 });
  expect(command.expectedLocations).toEqual([{ id, groupId: null, purchase: 20, kip: 30, fsc: 40 }]);
  expect(domain.parseGroupCommand(command)).toEqual(command);
  expect(settings.kipSettings.revision).toBe(30);
});
test("malformed, duplicate or incomplete commands cannot reach a writer", () => {
  const command = domain.buildGroupCommand(state, group, [id], settings);
  for (const patch of [{ locationIds: [] }, { locationIds: [id,id] }, { expectedLocations: [{ id }] }, { expectedGroups: { wrong: 1 } },
    { settings: { ...settings, kipSettings: { visible: true, rate: 0, revision: 0 } } }, { action: "delete" }, { extra: true }]) {
    expect(domain.parseGroupCommand({ ...command, ...patch })).toBeNull();
  }
});
test("action arrays are invalid commands and are rejected before RPC", async () => {
  const api = route();
  for (const action of [["save"], ["delete"], { toString: "save" }, true, null, 0]) {
    const malformed = { ...api.command, action };
    expect(domain.parseGroupCommand(malformed)).toBeNull();
    expect((await api.POST(new Request("http://localhost/", { method: "POST", body: JSON.stringify(malformed) }))).status).toBe(400);
  }
  expect(api.calls()).toBe(0);
});
test("state validation rejects conflicting memberships and invalid revision receipts", () => {
  expect(domain.parseBranchSettingsState(state)).toEqual(state);
  expect(domain.parseBranchSettingsState({ ...state, locations: [...state.locations, ...state.locations] })).toBeNull();
  expect(domain.parseBranchSettingsState({ ...state, groups: [{ id: group, number: 1, revision: 1, settings, locationIds: [id] }] })).toBeNull();
});
test("ungrouped policy remains editable without members and cannot be deleted", () => {
  const empty = { ...state, locations: [] }, command = domain.buildGroupCommand(empty, domain.UNGROUPED_SETTINGS_ID, [], settings);
  expect(command.revision).toBe(1);
  expect(command.expectedGroups[domain.UNGROUPED_SETTINGS_ID]).toBe(1);
  expect(domain.parseGroupCommand(command)).toEqual(command);
  expect(domain.parseGroupCommand({ ...command, action: "delete", settings: null })).toBeNull();
  expect(domain.parseBranchSettingsState({ ...state, ungrouped: null })).toBeNull();
});
function route(options: { denied?: boolean; code?: string; badReceipt?: boolean; missingReceipt?: boolean; requestId?: string } = {}) {
  let calls = 0;
  const command = domain.buildGroupCommand(state, group, [id], settings);
  if (options.requestId) command.requestId = options.requestId;
  const rpc = (name: string) => ({ abortSignal: async () => {
    calls++;
    return { data: options.badReceipt ? {} : name === "get_branch_settings_groups" ? state : name === "get_branch_settings_group_command"
      ? options.missingReceipt ? null : { requestId: command.requestId, state } : { requestId: command.requestId, state }, error: options.code ? { code: options.code } : null };
  } });
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/branch-settings-groups/route")>("src/app/api/lanflow/admin/branch-settings-groups/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => options.denied ? { ok: false, response: Response.json({}, { status: 403 }) } : { ok: true, supabase: { rpc } } },
  });
  return { ...api, command, calls: () => calls };
}
test("group read and write preserve a no-store boundary and validate receipts", async () => {
  const api = route();
  const read = await api.GET(new Request("http://localhost/api/"));
  expect(read.status).toBe(200); expect(read.headers.get("cache-control")).toContain("no-store");
  expect((await api.POST(new Request("http://localhost/api/", { method: "POST", body: JSON.stringify(api.command) }))).status).toBe(200);
  expect((await route({ badReceipt: true }).GET(new Request("http://localhost/"))).status).toBe(503);
});
test("uppercase request UUIDs resolve the same canonical command receipt", async () => {
  const requestId = "abcdef00-0000-4000-8000-000000000001", api = route({ requestId });
  const command = { ...api.command, requestId: requestId.toUpperCase() };
  expect.soft((await api.POST(new Request("http://localhost/api/", { method: "POST", body: JSON.stringify(command) }))).status).toBe(200);
  expect.soft((await api.GET(new Request(`http://localhost/api/?requestId=${command.requestId}`))).status).toBe(200);
  expect(domain.parseGroupCommand(command)?.requestId).toBe(requestId);
});
test("a different UUID still cannot acknowledge a command", async () => {
  const api = route({ requestId: "abcdef00-0000-4000-8000-000000000001" });
  const command = { ...api.command, requestId: "abcdef00-0000-4000-8000-000000000002" };
  expect((await api.POST(new Request("http://localhost/api/", { method: "POST", body: JSON.stringify(command) }))).status).toBe(503);
  expect((await api.GET(new Request(`http://localhost/api/?requestId=${command.requestId}`))).status).toBe(503);
});
test("invalid, oversized and invalid UTF-8 writes never call the RPC", async () => {
  const api = route();
  for (const [body, status] of [["{}",400], [" ".repeat(256 * 1024 + 1),413], [Buffer.from([0xff]),400]] as const) {
    expect((await api.POST(new Request("http://localhost/", { method: "POST", body }))).status).toBe(status);
  }
  expect(api.calls()).toBe(0);
});
for (const [code,status] of [["40001",409],["42501",403],["P0002",404],["22023",400],["XX000",503]] as const) {
  test(`database ${code} has safe group status ${status}`, async () => {
    const api = route({ code });
    const response = await api.POST(new Request("http://localhost/", { method: "POST", body: JSON.stringify(api.command) }));
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain("XX000");
  });
}
test("permission denial prevents RPC and pending-command reads validate identity", async () => {
  const denied = route({ denied: true });
  expect((await denied.GET(new Request("http://localhost/"))).status).toBe(403); expect(denied.calls()).toBe(0);
  const api = route({ missingReceipt: true });
  expect((await api.GET(new Request("http://localhost/?requestId=bad"))).status).toBe(400); expect(api.calls()).toBe(0);
  const response = await api.GET(new Request(`http://localhost/?requestId=${api.command.requestId}`));
  expect(await response.json()).toEqual({ receipt: null });
});
