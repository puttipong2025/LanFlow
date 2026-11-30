import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { individualBranch, parseIndividualBonus } from "../src/lib/branch-bonus/individual-input";
import { pendingIndividualBonus, saveIndividualIntent } from "../src/lib/branch-bonus/individual-client";

const employee = "ba010000-0000-4000-8000-000000000002", a = "ba020000-0000-4000-8000-000000000001", b = "ba020000-0000-4000-8000-000000000002";
const input = () => ({ profileId: employee, days: [{ date: "2020-01-01", locationId: a }], branches: [{ ...individualBranch(a), lossTarget: 2, ageTarget: 4 }] });
function harness(status?: number, error?: string) {
  const calls: Array<{ name: string; args: unknown }> = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/branch-bonuses/route")>("src/app/api/lanflow/branch-bonuses/route.ts", {
    "@/lib/server/auth": { requireSystemManager: async () => status ? { ok: false, response: Response.json({}, { status }) } : {
      ok: true, supabase: { rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: {}, error: error ? { message: error } : null }; } },
    } },
  });
  return { calls, post: (body: unknown) => route.POST(new Request("http://localhost/api/lanflow/branch-bonuses", { method: "POST", body: JSON.stringify(body) })),
    get: (query: string) => route.GET(new Request(`http://localhost/api/lanflow/branch-bonuses?model=individual&${query}`)) };
}
test("canonical input sorts days/branches and rejects duplicates after UUID normalization", () => {
  const two = { ...input(), days: [{ date: "2020-01-02", locationId: b }, ...input().days], branches: [{ ...input().branches[0], locationId: b }, ...input().branches] };
  const parsed = parseIndividualBonus(two)!;
  expect(parsed.days[0].date).toBe("2020-01-01"); expect(parsed.branches[0].locationId).toBe(a);
  expect(parseIndividualBonus({ ...two, days: [two.days[0], two.days[0]] })).toBeNull();
  expect(parseIndividualBonus({ ...two, branches: [...two.branches, { ...two.branches[0], locationId: b.toUpperCase() }] })).toBeNull();
});
test("invalid dates, totals, targets, precision and extra fields never reach SQL", async () => {
  const h = harness();
  for (const value of [{ ...input(), amount: 500 }, { ...input(), days: [{ date: "2020-02-30", locationId: a }] },
    { ...input(), branches: [{ ...input().branches[0], rate: 0.001 }] }, { ...input(), branches: [{ ...input().branches[0], lossTarget: 0 }] },
    { ...input(), branches: [{ ...input().branches[0], ageWeight: 20 }] }]) {
    expect((await h.post({ model: "individual", action: "previewIndividual", input: value })).status).toBe(400);
  }
  expect((await h.post({ model: "individual", action: "confirmIndividual", input: input(), id: crypto.randomUUID(), expected: "a".repeat(32), finalAmount: 99 })).status).toBe(400);
  expect(h.calls).toEqual([]);
});
test("individual requests retain the manager boundary and use server calculator", async () => {
  for (const status of [401, 403]) {
    const denied = harness(status); expect((await denied.post({ model: "individual", action: "previewIndividual", input: input() })).status).toBe(status);
    expect((await denied.get("view=context")).status).toBe(status); expect(denied.calls).toEqual([]);
  }
  const h = harness(); const response = await h.post({ model: "individual", action: "previewIndividual", input: input() });
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
  expect(h.calls).toEqual([{ name: "preview_individual_bonus", args: { p_input: input() } }]);
});
test("context/details/cursors do not require a Header location", async () => {
  const h = harness();
  expect((await h.get(`view=context&profileId=${employee}&month=2020-01`)).status).toBe(200);
  expect(h.calls[0]).toEqual({ name: "get_individual_bonus_context", args: { p_profile: employee, p_month: "2020-01" } });
  expect((await h.get("view=detail&id=bad")).status).toBe(400); expect((await h.get(`beforeId=${employee}`)).status).toBe(400);
  expect((await h.get("view=list")).status).toBe(200);
});
test("stale is a recoverable conflict; internal failures stay opaque", async () => {
  const stale = harness(undefined, "BONUS_SOURCE_CHANGED: ตรวจใหม่");
  const response = await stale.post({ model: "individual", action: "previewIndividual", input: input() });
  expect(response.status).toBe(409); expect((await response.json()).code).toBe("BONUS_SOURCE_CHANGED");
  const failure = harness(undefined, "private sql details"); expect((await failure.get("view=list")).status).toBe(503);
});
test("pending request survives employee/header changes, retains identity and canonical payload", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage"); const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) } });
  try {
    const intent = { id: crypto.randomUUID(), input: input(), expected: "a".repeat(32) };
    saveIndividualIntent(employee, intent); expect(pendingIndividualBonus(employee)).toEqual(intent);
    expect(pendingIndividualBonus(a)).toBeNull(); saveIndividualIntent(employee, null); expect(pendingIndividualBonus(employee)).toBeNull();
  } finally { if (original) Object.defineProperty(globalThis, "localStorage", original); else Reflect.deleteProperty(globalThis, "localStorage"); }
});
