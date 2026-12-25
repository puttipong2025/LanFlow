import { expect, test } from "@playwright/test";
import * as React from "react";
import type { Location } from "@/types";
import { loadSourceModule } from "./helpers/load-source-module";

const { BranchSettingButton } = loadSourceModule<typeof import("../src/components/admin/BranchSettingButton")>(
  "src/components/admin/BranchSettingButton.tsx", {},
);
type Element = React.ReactElement<Record<string, unknown>>;
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  if (typeof node.type === "function" && node.type.name === "KipSettingsFields") return nodes((node.type as (props: Record<string, unknown>) => React.ReactNode)(node.props));
  return [node, ...nodes(node.type === BranchSettingButton
    ? BranchSettingButton(node.props as Parameters<typeof BranchSettingButton>[0]) : node.props.children)];
}
function text(node: unknown): string { return Array.isArray(node) ? node.map(text).join("") : React.isValidElement<Record<string, unknown>>(node) ? text(node.props.children) : typeof node === "string" ? node : ""; }
const flush = async () => { await new Promise<void>(resolve => setImmediate(resolve)); };
const initial = { visible: true, rate: 600, revision: 1 };
const saved = { visible: false, rate: 635, revision: 2 };
const branch = "fe120000-0000-4000-8000-000000000001", owner = "fe120000-0000-4000-8000-000000000002";
function fixture(responses: Array<Response | Error>, online = true) {
  const slots: unknown[] = [], initialized = new Set<number>(), entries = new Map<string, string>();
  let cursor = 0, tree: unknown;
  const calls: Array<{ method: string; body?: unknown; signal?: AbortSignal | null }> = [];
  const localStorage = { get length() { return entries.size; }, key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value), removeItem: (key: string) => entries.delete(key) };
  const queryInvalidations: unknown[] = [];
  const source = loadSourceModule<typeof import("../src/components/admin/BranchKipSettings")>("src/components/admin/BranchKipSettings.tsx", {
    "./BranchSettingButton": { BranchSettingButton },
    react: { ...React, useState: (value: unknown) => { const index = cursor++; if (!initialized.has(index)) { initialized.add(index); slots[index] = typeof value === "function" ? value() : value; }
      return [slots[index], (next: unknown) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }]; },
    useRef: (value: unknown) => { const index = cursor++; if (!initialized.has(index)) { initialized.add(index); slots[index] = { current: value }; } return slots[index]; } },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => online },
    "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async (input: unknown) => { queryInvalidations.push(input); } }) },
    "@/lib/auth-fetch": { authFetch: async (_url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, signal: init?.signal });
      const response = responses.shift(); if (!response) throw new Error("No fixture response"); if (response instanceof Error) throw response; return response;
    } },
  }, { localStorage });
  const props = { location: { id: branch, name: "fixture", code: "A", active: true, kipSettings: initial } as Location, owner };
  function render() { cursor = 0; tree = source.BranchKipSettings(props); }
  function find(predicate: (node: Element) => boolean) { const node = nodes(tree).find(predicate); if (!node) throw new Error("Control not found"); return node.props; }
  render();
  const cache = loadSourceModule<typeof import("../src/lib/currency/settings-cache")>("src/lib/currency/settings-cache.ts", {}, { localStorage });
  const bootstrap = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-cache")>("src/lib/lanflow/bootstrap-cache.ts", {}, { localStorage });
  bootstrap.writeBootstrapCache(owner, { locations: [props.location], profile: { id: owner, locationIds: [branch] },
    selectedLocationId: branch, confirmationMinutes: 5 } as Parameters<typeof bootstrap.writeBootstrapCache>[1]);
  return { calls, cache, bootstrap, queryInvalidations, render,
    status: () => text(find(node => node.type === "button" && text(node).includes("จัดการ UI")).children),
    open: async () => { (find(node => node.type === "button" && text(node).includes("จัดการ UI")).onClick as () => void)(); await flush(); render(); },
    submit: async () => { (find(node => node.type === "form").onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} }); await flush(); render(); },
    choose: () => { (find(node => node.type === "input" && node.props.type === "checkbox").onChange as (event: unknown) => void)({ target: { checked: false } }); render();
      (find(node => node.type === "input" && node.props.type === "number").onChange as (event: unknown) => void)({ target: { value: "635" } }); render(); },
    disabled: () => find(node => node.type === "button" && node.props.type === "submit").disabled,
    isOpen: () => nodes(tree).some(node => node.type === "form"),
    alert: () => nodes(tree).filter(node => node.props.role === "alert").map(text).join(" "),
  };
}
const response = (settings = initial) => Response.json({ settings });

test("failed initial settings read cannot submit stale bootstrap values", async () => {
  const h = fixture([Response.json({ error: "unavailable" }, { status: 503 })]);
  await h.open(); expect(h.alert()).toContain("unavailable");
  expect(h.disabled()).toBe(true); await h.submit(); expect(h.calls.map(call => call.method)).toEqual(["GET"]);
});
test("valid current settings keep normal editing and one PATCH", async () => {
  const h = fixture([response(), response(saved)]); expect(h.status()).toContain("เปิดใช้งาน");
  await h.open(); expect(h.disabled()).toBe(false); h.choose(); expect(h.status()).toContain("เปิดใช้งาน"); await h.submit();
  expect(h.status()).toContain("ปิดใช้งาน");
  expect(h.isOpen()).toBe(false); expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH"]);
  expect(h.calls[1].body).toEqual({ ...saved, revision: 1 });
  expect(h.calls.every(call => call.signal instanceof AbortSignal)).toBe(true);
});
test("successful settings receipt survives an offline reload without downgrading other scopes", async () => {
  const h = fixture([response(), response(saved)]); await h.open(); h.choose(); await h.submit();
  expect(h.cache.latestKipSettings(owner, branch, initial)).toEqual(saved);
  expect(h.bootstrap.readBootstrapCache(owner)?.locations[0].kipSettings).toEqual(saved);
  h.cache.rememberKipSettings(owner, branch, initial);
  expect(h.cache.latestKipSettings(owner, branch, initial)).toEqual(saved);
  expect(h.cache.latestKipSettings("other-owner", branch, initial)).toEqual(initial);
  expect(h.cache.latestKipSettings(owner, "other-branch", initial)).toEqual(initial);
});
for (const failure of [new Error("response lost"), new Response("<html>gateway</html>", { status: 200 }), Response.json({}, { status: 503 })]) {
  test(`ambiguous save result reads back committed values without another PATCH (${failure instanceof Error ? "network" : failure.status})`, async () => {
    const h = fixture([response(), failure, response(saved)]); await h.open(); h.choose(); await h.submit();
    expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH", "GET"]);
    expect(h.isOpen()).toBe(false); expect(h.cache.latestKipSettings(owner, branch, initial)).toEqual(saved);
  });
}
test("unavailable recovery invalidates the draft until a new current read", async () => {
  const h = fixture([response(), new Error("response lost"), new Error("read failed")]); await h.open(); h.choose(); await h.submit();
  expect(h.isOpen()).toBe(true); expect(h.disabled()).toBe(true);
  await h.submit(); expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH", "GET"]);
});
test("conflict reads current settings but never treats matching values as this command's success", async () => {
  const h = fixture([response(), Response.json({ error: "changed" }, { status: 409 }), response(saved)]);
  await h.open(); h.choose(); await h.submit();
  expect(h.isOpen()).toBe(true); expect(h.alert()).toContain("เปลี่ยน");
  expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH", "GET"]);
});
test("permission failure clears the writable draft and does not attempt a new read or write", async () => {
  const h = fixture([response(), Response.json({ error: "forbidden" }, { status: 403 })]); await h.open(); h.choose(); await h.submit();
  expect(h.disabled()).toBe(true); expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH"]);
});
for (const current of [initial, { ...saved, rate: 640 }]) test(`unconfirmed recovery revision ${current.revision} leaves review open without replay`, async () => {
  const h = fixture([response(), new Error("response lost"), response(current)]); await h.open(); h.choose(); await h.submit();
  expect(h.isOpen()).toBe(true); expect(h.disabled()).toBe(false); expect(h.alert()).toContain("ยังยืนยัน");
  expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH", "GET"]);
});
test("unchanged values with no revision advance cannot acknowledge a lost write", async () => {
  const h = fixture([response(), new Error("response lost"), response()]); await h.open(); await h.submit();
  expect(h.isOpen()).toBe(true); expect(h.alert()).toContain("ยังยืนยัน");
  expect(h.calls.filter(call => call.method === "PATCH")).toHaveLength(1);
});
test("malformed initial receipt cannot enable the settings form", async () => {
  const h = fixture([Response.json({})]); await h.open(); expect(h.disabled()).toBe(true); await h.submit();
  expect(h.calls.map(call => call.method)).toEqual(["GET"]);
});
test("offline settings never send a PATCH even if the handler is invoked directly", async () => {
  const h = fixture([response()], false); await h.open(); expect(h.disabled()).toBe(true); await h.submit();
  expect(h.calls.map(call => call.method)).toEqual(["GET"]);
});
test("a known conflict with failed refresh cannot fall into ambiguous-commit recovery", async () => {
  const h = fixture([response(), Response.json({ error: "changed" }, { status: 409 }), new Error("read failed"), response(saved)]);
  await h.open(); h.choose(); await h.submit();
  expect(h.isOpen()).toBe(true); expect(h.disabled()).toBe(true);
  expect(h.calls.map(call => call.method)).toEqual(["GET", "PATCH", "GET"]);
});
