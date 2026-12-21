import { expect, test } from "@playwright/test";
import { QueryClient } from "@tanstack/react-query";
import { purchaseContextDependencies } from "./helpers/purchase-context";
import { isRubberApprovalControls, type RubberApprovalControls } from "../src/lib/rubber-bills/approval-controls";
import type { PurchaseProduct } from "../src/lib/purchase-product";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { isApproverHistory } from "../src/lib/rubber-bills/approver-history";
import { isRubberApprovalPriceAccess } from "../src/lib/rubber-bills/approval-price-access";
const id = "7e000000-0000-4000-8000-000000000001";
const controls = { centralPrice: 30, adminAllowance: 3, adminPriceCap: 33, editWindowMinutes: 30,
  revision: 2, updatedByName: "Super", updatedAt: "2026-12-01T01:00:00Z" };
function harness(file: string, data: unknown, options: { denied?: boolean; throws?: boolean; error?: { code: string; message: string } } = {}) {
  const calls: Array<{ name: string; args: unknown }> = [];
  const guard = async () => options.denied ? { ok: false, response: new Response(null, { status: 403 }) }
    : { ok: true, auth: { role: "super_admin" }, supabase: { rpc: async (name: string, args: unknown) => {
      calls.push({ name, args }); if (options.throws) throw new Error("private DB failure"); return { data, error: options.error };
    } } };
  const route = loadSourceModule<{ GET: (req: NextRequest) => Promise<Response>; PUT: (req: NextRequest) => Promise<Response> }>(file, {
    "@/lib/server/auth": { requireRubberApprover: guard, requireSystemManager: guard, requireRole: guard },
  });
  return { route, calls };
}
const controlFile = "src/app/api/lanflow/rubber-bills/approval-settings/controls/route.ts";
const historyFile = "src/app/api/lanflow/dashboard/approver-history/route.ts";
const post = (data: unknown) => new NextRequest("http://local/controls", { method: "PUT", body: JSON.stringify(data) });
type ControlSave = {
  mutationFn: (input: { kind: string; value: number; expectedRevision: number }) => Promise<RubberApprovalControls>;
  onSuccess: (data: RubberApprovalControls) => Promise<unknown>;
};
const controlsAcknowledgement = { ...controls, priceRuleRevision: 2 };

async function delayedControlSave(current: RubberApprovalControls | undefined, product: PurchaseProduct = "rubber") {
  const client = new QueryClient();
  const key = ["rubberApprovalControls", id, ...(product === "rubber" ? [] : [product])];
  let mutation!: ControlSave, finish!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberApprovalControls")>(
    "src/hooks/useRubberApprovalControls.ts", purchaseContextDependencies({
      react: { useEffect: () => {} },
      "@tanstack/react-query": {
        useQueryClient: () => client, useQuery: () => ({}),
        useMutation: (options: ControlSave) => { mutation = options; return {}; },
      },
      "@/lib/auth-fetch": { authFetch: () => response },
      "@/lib/rubber-bills/approval": { clearAllRubberBillApprovalSettingsCache: () => {} },
      "@/hooks/useRubberBillApprovals": { RUBBER_BILL_APPROVAL_SETTINGS_KEY: "settings" },
      "@/lib/connectivity": { getConnectivitySnapshot: () => true },
    }, product),
  );
  try {
    hook.useRubberApprovalControls(id, true, undefined, async () => {});
    const pending = mutation.mutationFn({ kind: "adminAllowance", value: 3, expectedRevision: 1 });
    // A background read observes a newer committed version while the PUT response is delayed.
    if (current) {
      expect(isRubberApprovalControls(current)).toBe(true);
      client.setQueryData(key, current);
    }
    finish(Response.json(controlsAcknowledgement));
    const saved = await pending;
    expect(saved).toEqual(controlsAcknowledgement);
    await mutation.onSuccess(saved);
    return client.getQueryData<RubberApprovalControls>(key);
  } finally { client.clear(); }
}

for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
  test(`a late ${product} controls acknowledgement cannot replace a newer controls revision`, async () => {
    const current = { ...controls, adminAllowance: 4, adminPriceCap: 34, revision: 3, priceRuleRevision: 3 };
    expect(await delayedControlSave(current, product)).toEqual(current);
  });
  test(`a late ${product} controls acknowledgement cannot replace a newer price rule with the same controls revision`, async () => {
    const current = { ...controls, centralPrice: 31, adminPriceCap: 34, priceRuleRevision: 3 };
    expect(await delayedControlSave(current, product)).toEqual(current);
  });
}
for (const current of [undefined, { ...controls, adminAllowance: 1, adminPriceCap: 31, revision: 1, priceRuleRevision: 1 },
  controlsAcknowledgement]) {
  test(`a matching acknowledgement initializes or advances controls from revision ${current?.revision ?? "missing"}`, async () => {
    expect(await delayedControlSave(current)).toEqual(controlsAcknowledgement);
  });
}

test("price reasons are consistent with the current ceiling and maximum item", () => {
  const row = { requestId: id, maxPrice: 41.5, priceCap: 42, allowed: true, reason: null };
  expect(isRubberApprovalPriceAccess([row], [id])).toBe(true);
  expect(isRubberApprovalPriceAccess([{ ...row, allowed: false, priceCap: 0, reason: "NOT_READY" }], [id])).toBe(true);
  expect(isRubberApprovalPriceAccess([{ ...row, allowed: false, maxPrice: null, reason: "MISSING_PRICE" }], [id])).toBe(true);
  for (const reason of ["UNKNOWN", "NOT_READY", "MISSING_PRICE", "OVER_LIMIT"]) {
    expect(isRubberApprovalPriceAccess([{ ...row, reason }], [id])).toBe(false);
  }
});

test("global controls reads remain private and independent of legacy settings DTO", async () => {
  const f = harness(controlFile, controls);
  const response = await f.route.GET(new NextRequest("http://local/controls"));
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual(controls);
  expect(f.calls).toEqual([{ name: "get_rubber_approval_controls", args: undefined }]);
});
for (const body of [{ kind: "adminAllowance", value: -1, expectedRevision: 1 }, { kind: "adminAllowance", value: 0.001, expectedRevision: 1 },
  { kind: "editWindowMinutes", value: 1.5, expectedRevision: 1 }, { kind: "editWindowMinutes", value: 2147483648, expectedRevision: 1 },
  { kind: "editWindowMinutes", value: 30, expectedRevision: 0 }, { kind: "__proto__", value: 1, expectedRevision: 1 }, null]) {
  test(`controls reject invalid input before RPC ${JSON.stringify(body)}`, async () => {
    const f = harness(controlFile, controls); expect((await f.route.PUT(post(body))).status).toBe(400); expect(f.calls).toEqual([]);
  });
}
test("controls reject stale and inconsistent successful acknowledgements", async () => {
  const body = { kind: "adminAllowance", value: 3, expectedRevision: 1 };
  expect((await harness(controlFile, controls).route.PUT(post(body))).status).toBe(200);
  for (const data of [null, { ...controls, adminPriceCap: 34 }, { ...controls, revision: 5 }, { ...controls, adminAllowance: 4, adminPriceCap: 34 }])
    expect((await harness(controlFile, data).route.PUT(post(body))).status).toBe(500);
  const error = { code: "P0001", message: "RUBBER_CONTROL_STALE: กติกาเปลี่ยนแล้ว" };
  expect((await harness(controlFile, null, { error }).route.PUT(post(body))).status).toBe(409);
});
test("auth rejection cannot reach controls or approval history RPC", async () => {
  for (const file of [controlFile, historyFile]) {
    const f = harness(file, null, { denied: true });
    expect((await f.route.GET(new NextRequest("http://local/"))).status).toBe(403); expect(f.calls).toEqual([]);
  }
});
test("control and history routes contain rejected dependencies without leaking messages", async () => {
  for (const file of [controlFile, historyFile]) {
    const response = await harness(file, null, { throws: true }).route.GET(new NextRequest("http://local/"));
    expect(response.status).toBe(503); expect(await response.text()).not.toContain("private DB");
  }
});
const person = { id, name: "Current", total: 2, create: 1, update: 1, delete: 0, latestAt: "2026-12-01T01:00:00Z" };
const history = { retentionDays: 15, availableFrom: "2026-11-17", availableTo: "2026-12-01", totalPeople: 1, totalRows: 0,
  totals: { all: 2, create: 1, update: 1, delete: 0 }, actor: null, people: [person], locations: [], rows: [] };
for (const query of ["page=0", "page=1000001", "date=2026-02-30", "actor=invalid", "action=no", "locationId=x", `search=${"x".repeat(101)}`]) {
  test(`approver route rejects invalid filters ${query.slice(0, 30)}`, async () => {
    const f = harness(historyFile, history); expect((await f.route.GET(new NextRequest(`http://local/?${query}`))).status).toBe(400); expect(f.calls).toEqual([]);
  });
}
test("approver contract validates counts, sorting, identities and finite prices", () => {
  expect(isApproverHistory(history)).toBe(true);
  for (const value of [{ ...history, totals: { ...history.totals, all: 9 } }, { ...history, people: [person, person] },
    { ...history, people: [{ ...person, id: "7e000000-0000-4000-8000-000000000002", total: 1, update: 0 }, person] },
    { ...history, retentionDays: 0 }]) expect(isApproverHistory(value)).toBe(false);
  expect(isRubberApprovalPriceAccess([{ requestId: id, maxPrice: 33.00001, priceCap: 33, allowed: false }], [id])).toBe(true);
  for (const maxPrice of [NaN, Infinity, -1, "33"]) expect(isRubberApprovalPriceAccess([{ requestId: id, maxPrice, priceCap: 33, allowed: false }], [id])).toBe(false);
  expect(isRubberApprovalPriceAccess([{ requestId: id, maxPrice: 33, priceCap: 33, allowed: true }], [])).toBe(false);
});
test("approver route preserves a bounded typed response and does not use money-history RPC", async () => {
  const emptyPage = { ...history, people: [] };
  const f = harness(historyFile, emptyPage);
  const response = await f.route.GET(new NextRequest("http://local/?page=2&search=Current"));
  expect(response.status).toBe(200); expect(await response.json()).toEqual(emptyPage);
  expect(f.calls).toEqual([{ name: "get_rubber_approver_history", args: { p_page: 2, p_actor: null, p_location_id: null, p_date: null, p_action: "all", p_search: "Current" } }]);
});

test("approver search passes literal all and encoded names through the hook and route", async () => {
  const f = harness(historyFile, { ...history, people: [], totalPeople: 0, totals: { all: 0, create: 0, update: 0, delete: 0 } });
  const hook = loadSourceModule<{
    useRubberApproverHistory: (owner: string, online: boolean, filters: Record<string, unknown>) => {
      queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
    };
  }>("src/hooks/useRubberApproverHistory.ts", {
    "@tanstack/react-query": { useQuery: (options: unknown) => options },
    "@/lib/auth-fetch": {
      authFetch: (path: string) => f.route.GET(new NextRequest("http://local" + path)),
      assertApiResponse: (response: Response) => expect(response.status).toBe(200),
    },
  });
  for (const search of ["", "ALL", "สมชาย + A&B", "all"]) {
    const query = hook.useRubberApproverHistory("manager", true, { search, action: "all", actor: "", date: "", locationId: "", page: 1 });
    await query.queryFn({ signal: new AbortController().signal });
    expect(f.calls.at(-1)?.args).toMatchObject({ p_action: "all", p_search: search });
  }
});

test("approver history must match the selected view, page, branch, operation and Bangkok date", async () => {
  const locationId = "7e000000-0000-4000-8000-000000000002";
  const row = { id, operation: "create", locationId, locationName: "A", actorName: "Old", billNo: "B",
    approvedAt: "2026-11-30T17:00:00Z" };
  const detail = { ...history, actor: person, people: [], totalRows: 1, locations: [{ id: locationId, name: "A" }], rows: [row] };
  const query = `actor=${id.toUpperCase()}&action=create&locationId=${locationId}&date=2026-12-01`;
  const read = async (params: string, body: unknown) =>
    (await harness(historyFile, body).route.GET(new NextRequest("http://local/?" + params))).status;
  expect(await read(query, detail)).toBe(200);
  expect(await read("actor=" + id, { ...history, people: [], actor: null })).toBe(200);
  expect.soft(await read("", detail)).toBe(500);
  expect.soft(await read("page=2", history)).toBe(500);
  expect.soft(await read(query, history)).toBe(500);
  for (const patch of [{ locationId: id }, { operation: ["create"] }, { operation: "update" }, { approvedAt: "2026-11-30T16:59:59Z" }]) {
    expect.soft(await read(query, { ...detail, rows: [{ ...row, ...patch }] }), JSON.stringify(patch)).toBe(500);
  }
  expect.soft(await read("actor=" + id, { ...detail, totalRows: 2, rows: [row, row] })).toBe(500);
  expect.soft(await read(query, { ...detail, locations: [...detail.locations, ...detail.locations] })).toBe(500);
});
