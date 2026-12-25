import { test, expect } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import type { BranchSettingsState } from "../src/lib/lanflow/branch-settings-groups";
const owner = "fe120000-0000-4000-8000-000000000002", branch = "fe120000-0000-4000-8000-000000000001";
const group = "fe120000-0000-4000-8000-000000000003";
const settings = { purchaseUi: { rubber: true, cassava: false, dried_cassava: false, revision: 0 }, kipSettings: { visible: false, rate: 0, revision: 0 }, fscSettings: { enabled: false, mode: "legacy" as const, rate: 1.5, revision: 0 } };
const state: BranchSettingsState = { groups: [], ungrouped: { settings, revision: 1 }, locations: [{ id: branch, name: "Branch", code: "B", active: true, groupId: null, ...settings }] };
function fixture(responses: Array<Response | Error | ((requestId: string) => Response)>, failStore = false) {
  let cursor = 0, reads = 0;
  const slots: unknown[] = [], entries = new Map<string, string>(), calls: Array<{ method: string; url: string; body?: string }> = [];
  const storage = { get length() { return entries.size; }, key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null, removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => { if (failStore) throw Error("Storage blocked"); entries.set(key, value); } };
  const domain = loadSourceModule<typeof import("../src/lib/lanflow/branch-settings-groups")>("src/lib/lanflow/branch-settings-groups.ts", {});
  const command = domain.buildGroupCommand(state, group, [branch], settings);
  const source = loadSourceModule<typeof import("../src/hooks/useBranchSettingsGroups")>("src/hooks/useBranchSettingsGroups.ts", {
    react: { useCallback: (fn: unknown) => fn,
      useRef: (initial: unknown) => { const index = cursor++; return slots[index] ?? (slots[index] = { current: initial }); },
      useState: (initial: unknown) => { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; } },
    "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async () => {} }),
      useQuery: () => ({ data: state, refetch: async () => { reads++; return { data: state }; } }) },
    "@/lib/auth-fetch": { authFetch: async (url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? "GET", url, body: init?.body as string });
      const response = responses.shift(); if (!response) throw Error("Missing test response"); if (response instanceof Error) throw response; return typeof response === "function" ? response(command.requestId) : response;
    } },
  }, { localStorage: storage });
  const render = () => { cursor = 0; return source.useBranchSettingsGroups(owner); };
  const cache = loadSourceModule<typeof import("../src/lib/currency/settings-cache")>("src/lib/currency/settings-cache.ts", {}, { localStorage: storage });
  return { render, command, calls, storage, cache, reads: () => reads };
}
test("blocked durable storage never sends a write", async () => {
  const h = fixture([], true);
  expect(await h.render().run(h.command)).toBe(false);
  expect(h.calls).toHaveLength(0); expect(h.render().pending).toBeNull();
});
test("matching receipt updates scoped settings caches and clears pending state", async () => {
  const kipSettings = { visible: true, rate: 635, revision: 1 };
  const policy = { ...settings, kipSettings: { ...kipSettings, revision: 0 } };
  const saved: BranchSettingsState = { ...state, groups: [{ id: group, number: 1, revision: 1, locationIds: [branch], settings: policy }],
    locations: [{ ...state.locations[0], groupId: group, kipSettings }] };
  const h = fixture([requestId => Response.json({ requestId, state: saved })]);
  const bootstrap = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-cache")>("src/lib/lanflow/bootstrap-cache.ts", {}, { localStorage: h.storage });
  bootstrap.writeBootstrapCache(owner, { locations: state.locations, profile: { id: owner, name: "Manager", phone: "0899999999", role: "admin", isActive: true, locationIds: [branch] },
    selectedLocationId: branch, confirmationMinutes: 5, rubberWeightAlertConfig: { thresholdKg: 10000, intervalMinutes: 60 } });
  h.command.settings = policy;
  expect(await h.render().run(h.command)).toBe(true);
  expect(h.render().pending).toBeNull(); expect(h.render().saved).toBe(true);
  expect(h.cache.latestKipSettings(owner, branch)).toEqual(kipSettings);
  expect(bootstrap.readBootstrapCache(owner)?.locations[0].kipSettings).toEqual(kipSettings);
  expect(h.cache.latestKipSettings("other-owner", branch)).toBeUndefined();
  expect(h.reads()).toBe(1);
});
for (const status of [400,403,409]) test(`known ${status} rejection does not reconcile or replay a command`, async () => {
  const h = fixture([Response.json({ error: "Rejected" }, { status })]);
  expect(await h.render().run(h.command)).toBe(false);
  expect(h.calls.map(c => c.method)).toEqual(["POST"]);
  expect(h.render().pending).toBeNull(); expect(h.render().error).toBe("Rejected");
});
test("unknown outcome retains the exact durable command without automatic POST replay", async () => {
  const h = fixture([new Error("Lost response"), Response.json({ receipt: null })]);
  expect(await h.render().run(h.command)).toBe(false);
  expect(h.render().pending).toEqual(h.command);
  expect(h.calls.map(c => c.method)).toEqual(["POST","GET"]);
  expect(await h.render().run({ ...h.command, requestId: crypto.randomUUID() })).toBe(false);
  expect(h.calls).toHaveLength(2);
  expect(JSON.parse(h.storage.getItem(`lanflow:branch-settings-command:${owner}`)!)).toEqual(h.command);
});
test("lost acknowledgement accepts only a matching receipt without another write", async () => {
  const h = fixture([new Error("Lost response"), requestId => Response.json({ receipt: { requestId, state } })]);
  expect(await h.render().run(h.command)).toBe(true);
  expect(h.calls.map(c => c.method)).toEqual(["POST","GET"]);
  expect(h.render().pending).toBeNull();
});
test("explicit retry uses the original serialized command", async () => {
  const h = fixture([new Error("Lost response"), Response.json({ receipt: null }), requestId => Response.json({ requestId, state })]);
  expect(await h.render().run(h.command)).toBe(false);
  expect(await h.render().recover(true)).toBe(true);
  expect(h.calls.filter(c => c.method === "POST").map(c => c.body)).toEqual([JSON.stringify(h.command),JSON.stringify(h.command)]);
});
