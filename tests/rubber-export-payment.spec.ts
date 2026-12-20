import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { MutationObserver, QueryClient, onlineManager, type MutationObserverOptions } from "@tanstack/react-query";
import { loadSourceModule } from "./helpers/load-source-module";
import { isRubberExportPaymentDetail, isRubberExportPaymentResult, isRubberExportPaymentWorkspace } from "../src/lib/rubber-exports/payment-contract";
import { rubberExportPaymentLabel } from "../src/lib/rubber-exports/payment-presentation";
import { pendingWorkErrorResponse } from "../src/lib/server/pending-work-response";
import { rubberExportErrorResponse } from "../src/lib/server/rubber-export-response";
import type { RubberExportPaymentDetail, RubberExportPaymentWorkspace } from "../src/types/rubber-export-payment";

const id = "ed300000-0000-4000-8000-000000000002", locationId = "ed100000-0000-4000-8000-000000000001";
const detail = (): RubberExportPaymentDetail => ({ id, locationId, locationName: "สาขา", exportNo: "REX-PAY",
  workTotal: 50.25, workRate: 0.5, otherOperatingCost: 0.25, items: [], paymentStatus: "pending", revision: 1,
  paidAt: null, paidByName: null, cancelRequestId: null, reportLockNo: null });
const workspace = (): RubberExportPaymentWorkspace => ({ rows: [{ export_id: id, location_id: locationId,
  export_no: "REX-PAY", work_total: 50.25, revision: 1, pending_at: "2026-12-01T12:00:00Z" }], total: 1, requests: [], canApprove: false });
const context = (value = id) => ({ params: Promise.resolve({ id: value }) });
const request = (payload: unknown) => new Request("http://local/rex", { method: "POST", body: JSON.stringify(payload) });
type Handlers = typeof import("../src/app/api/lanflow/rubber-export-payments/[id]/route");
function route(rpc: (...args: unknown[]) => unknown) {
  return loadSourceModule<Handlers>("src/app/api/lanflow/rubber-export-payments/[id]/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { rpc } }) },
  });
}

test("workspace requires complete cardinality, branch scope, finite totals and unique identities", () => {
  expect(isRubberExportPaymentWorkspace(workspace(), locationId)).toBe(true);
  for (const value of [{ ...workspace(), rows: [] }, { ...workspace(), total: 100 }, { ...workspace(), total: NaN },
    { ...workspace(), rows: [{ ...workspace().rows[0], location_id: id }] },
    { ...workspace(), rows: [{ ...workspace().rows[0], work_total: Infinity }] }]) {
    expect(isRubberExportPaymentWorkspace(value, locationId)).toBe(false);
  }
  expect(isRubberExportPaymentWorkspace({ ...workspace(), total: 21 }, locationId, 2)).toBe(true);
});
test("details cannot disguise missing receiver metadata as paid, and legacy is read-only revision zero", () => {
  expect(isRubberExportPaymentDetail(detail(), id)).toBe(true);
  expect(isRubberExportPaymentDetail({ ...detail(), paymentStatus: "paid" }, id)).toBe(false);
  expect(isRubberExportPaymentDetail({ ...detail(), id: locationId }, id)).toBe(false);
  expect(isRubberExportPaymentDetail({ ...detail(), paymentStatus: "legacy", revision: 0 }, id)).toBe(true);
  expect(isRubberExportPaymentDetail({ ...detail(), paymentStatus: "pending", revision: 0 }, id)).toBe(false);
});
test("payment and approval results must match operation, identity and revision", () => {
  expect(isRubberExportPaymentResult({ id, status: "paid", revision: 2 }, id, "pay", 1)).toBe(true);
  expect(isRubberExportPaymentResult({ id, status: "pending", revision: 2 }, id, "pay", 1)).toBe(false);
  expect(isRubberExportPaymentResult({ id: locationId, status: "paid", revision: 2 }, id, "pay", 1)).toBe(false);
  expect(isRubberExportPaymentResult({ id, status: "approved" }, id, "approved")).toBe(true);
});

test("payment routes require the expected receipt revision for payment and cancellation", async () => {
  const requestId = "ed400000-0000-4000-8000-000000000004";
  for (const [operation, status, expectedRevision, returnedRevisions] of [
    ["pay", "paid", 4, [5, 4, 6]],
    ["cancel", "pending", 4, [5, 4, 6]],
    ["cancel", "pending_approval", 4, [4, 3, 5]],
  ] as const) {
    for (const [index, revision] of returnedRevisions.entries()) {
      const data = { id, status, revision, ...(status === "pending_approval" ? { requestId } : {}) };
      const response = await route(() => ({ data, error: null })).POST(request({ operation, revision: expectedRevision }), context());
      expect.soft(response.status).toBe(index === 0 ? 200 : 500);
    }
  }
});

test("payment routes contain a thrown authentication failure", async () => {
  const auth = { "@/lib/server/auth": { requireAuth: async () => { throw new Error("private auth diagnostics"); } } };
  const payment = loadSourceModule<Handlers>("src/app/api/lanflow/rubber-export-payments/[id]/route.ts", auth);
  const workspace = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-export-payments/route")>(
    "src/app/api/lanflow/rubber-export-payments/route.ts", auth,
  );
  for (const read of [
    () => workspace.GET(new NextRequest("http://local/rex?locationId=" + locationId)),
    () => payment.GET(new Request("http://local/rex"), context()),
    () => payment.POST(request({ operation: "pay", revision: 1 }), context()),
  ]) {
    const response = await read().catch(() => null);
    expect.soft(response?.status).toBe(500);
    if (response) {
      expect(await response.json()).toHaveProperty("error");
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
  }
});
test("new pending and cancellation keys produce actionable 409 responses", async () => {
  const response = pendingWorkErrorResponse({ message: "PENDING_WORK_BLOCKED", details: JSON.stringify({ blockers: [
    { key: "rex_payment_pending", count: 2 }, { key: "rex_payment_cancel_pending", count: 1 },
  ] }) });
  expect(response?.status).toBe(409);
  expect((await response?.json()).blockers).toHaveLength(2);
});
test("presentation separates the REX method from payment status and never invents old payment evidence", () => {
  expect(rubberExportPaymentLabel({ status: "draft" }).method).toBe("ยังไม่เลือก");
  expect(rubberExportPaymentLabel({ status: "verified", expenseDestination: "off_system" })).toEqual({ method: "จ่ายนอกระบบ", status: "รายการเดิม" });
  expect(rubberExportPaymentLabel({ status: "verified", expenseDestination: "branch" }).status).toBe("รายการเดิม");
  const payment = { contract_version: 1 as const, payment_status: "none" as const, revision: 1, paid_at: null, paid_by_name: null };
  expect(rubberExportPaymentLabel({ status: "verified", workTotal: 0, payment }).method).toBe("ไม่มียอดจ่าย");
});
test("invalid mutation input is rejected before the database", async () => {
  let calls = 0;
  const handlers = route(() => { calls++; throw new Error("must not be reached"); });
  for (const payload of [null, [], {}, { operation: "pay" }, { operation: "pay", revision: -1 }, { operation: "bogus", revision: 1 }]) {
    expect((await handlers.POST(request(payload), context())).status).toBe(400);
  }
  expect((await handlers.POST(request({ operation: "pay", revision: 1 }), context("invalid"))).status).toBe(400);
  expect(calls).toBe(0);
});

test("operation coercion and PostgreSQL integer overflow are rejected without any RPC", async () => {
  const calls: unknown[][] = [];
  const handlers = route((...args) => { calls.push(args); return { data: { id, status: "pending", revision: 3 }, error: null }; });
  for (const operation of [["pay"], ["cancel"], ["approved"], { toString: "pay" }]) {
    expect((await handlers.POST(request({ operation, revision: 2 }), context())).status).toBe(400);
  }
  for (const revision of [2_147_483_648, Number.MAX_SAFE_INTEGER]) {
    expect((await handlers.POST(request({ operation: "pay", revision }), context())).status).toBe(400);
  }
  expect(calls).toEqual([]);
});

test("oversized streamed payment commands stop before RPC without trusting content-length", async () => {
  let calls = 0;
  const handlers = route(() => { calls++; return { data: { id, status: "paid", revision: 2 }, error: null }; });
  for (const contentLength of [undefined, "1", "100000"]) {
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.from(JSON.stringify({ operation: "pay", revision: 1, padding: "ก".repeat(2048) })));
      controller.close();
    } });
    const response = await handlers.POST(new NextRequest("http://local/rex", { method: "POST", body,
      duplex: "half", ...(contentLength ? { headers: { "content-length": contentLength } } : {}) }), context());
    expect.soft(response.status).toBe(413);
  }
  expect(calls).toBe(0);
});

test("payment body budget accepts its exact byte boundary and rejects one byte more", async () => {
  let calls = 0;
  const handlers = route(() => { calls++; return { data: { id, status: "paid", revision: 2 }, error: null }; });
  const overhead = Buffer.byteLength(JSON.stringify({ operation: "pay", revision: 1, padding: "" }));
  for (const bytes of [4096, 4097]) {
    const payload = { operation: "pay", revision: 1, padding: "x".repeat(bytes - overhead) };
    expect(Buffer.byteLength(JSON.stringify(payload))).toBe(bytes);
    const response = await handlers.POST(request(payload), context());
    expect(response.status).toBe(bytes === 4096 ? 200 : 413);
  }
  expect(calls).toBe(1);
});

test("invalid UTF-8 and body read failures remain opaque input errors without RPC", async () => {
  let calls = 0;
  const handlers = route(() => { calls++; throw new Error("must not execute"); });
  const invalid = Buffer.concat([Buffer.from('{"operation":"pay","revision":1,"padding":"'), Buffer.from([255]), Buffer.from('"}')]);
  const failed = new ReadableStream({ start(controller) { controller.error(new Error("private stream diagnostics")); } });
  for (const body of [invalid, failed]) {
    const response = await handlers.POST(new NextRequest("http://local/rex", { method: "POST", body, duplex: "half" }), context());
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).not.toContain("private stream");
  }
  expect(calls).toBe(0);
});

test("payment routes keep thrown database failures inside an opaque JSON response", async () => {
  const handlers = route(() => { throw new Error("private database transport diagnostics"); });
  for (const response of [await handlers.GET(new Request("http://local/rex"), context()),
    await handlers.POST(request({ operation: "pay", revision: 1 }), context())]) {
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(JSON.stringify(await response.json())).not.toContain("private database");
  }
  const workspaceHandlers = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-export-payments/route")>("src/app/api/lanflow/rubber-export-payments/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { rpc: () => { throw new Error("private workspace transport diagnostics"); } } }) },
  });
  const response = await workspaceHandlers.GET(new NextRequest(`http://local/rex?locationId=${locationId}`));
  expect(response.status).toBe(500); expect(JSON.stringify(await response.json())).not.toContain("private workspace");
});

test("response validators reject non-ISO times and unsupported mutation operations", () => {
  expect(isRubberExportPaymentWorkspace({ ...workspace(), rows: [{ ...workspace().rows[0], pending_at: "1" }] }, locationId)).toBe(false);
  expect(isRubberExportPaymentDetail({ ...detail(), paymentStatus: "paid", paidAt: "1", paidByName: "payer" }, id)).toBe(false);
  expect(isRubberExportPaymentResult({ id, status: "pending", revision: 3 }, id, "unknown")).toBe(false);
});

test("the original REX error mapper distinguishes active counting from internal diagnostics", async () => {
  expect.soft(rubberExportErrorResponse("CASH_COUNT_ACTIVE: สาขากำลังนับเงิน").status).toBe(409);
  const response = rubberExportErrorResponse("relation private.internal_table does not exist");
  expect(response.status).toBe(500);
  expect(JSON.stringify(await response.json())).not.toContain("private.internal_table");
});

test("existing REX create, update, verify, revert and delete handlers contain transport exceptions", async () => {
  const dependencies = {
    "@/lib/server/auth": { hasSystemManagerAccess: () => true, requireAuth: async () => ({ ok: true,
      auth: { sub: id, role: "super_admin", locationIds: [locationId] },
      supabase: { rpc: () => { throw new Error("private REX transport diagnostics"); }, from: () => { throw new Error("private REX query diagnostics"); } } }) },
  };
  const original = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/route")>("src/app/api/lanflow/rubber-exports/route.ts", dependencies);
  const detail = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/[exportId]/route")>("src/app/api/lanflow/rubber-exports/[exportId]/route.ts", dependencies);
  const verify = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/[exportId]/verify/route")>("src/app/api/lanflow/rubber-exports/[exportId]/verify/route.ts", dependencies);
  const options = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/options/route")>("src/app/api/lanflow/rubber-exports/options/route.ts", dependencies);
  const preview = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/preview/route")>("src/app/api/lanflow/rubber-exports/preview/route.ts", dependencies);
  const items = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/[exportId]/items/route")>("src/app/api/lanflow/rubber-exports/[exportId]/items/route.ts", dependencies);
  const sale = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/[exportId]/sale/route")>("src/app/api/lanflow/rubber-exports/[exportId]/sale/route.ts", dependencies);
  const weight = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-exports/[exportId]/weight/route")>("src/app/api/lanflow/rubber-exports/[exportId]/weight/route.ts", dependencies);
  const sourceContext = { params: Promise.resolve({ exportId: id }) };
  const calls = [() => original.POST(request({ locationId, selectedReportItemIds: [id] })),
    () => detail.PATCH(request({ currentWeight: 90, workRate: 0.5, otherOperatingCost: 0 }), sourceContext),
    () => detail.DELETE(new Request("http://local/rex", { method: "DELETE" }), sourceContext),
    () => verify.POST(request({ currentWeight: 90, workRate: 0.5, otherOperatingCost: 0, expenseDestination: "branch", clientContractVersion: 1 }), sourceContext),
    () => verify.DELETE(new Request("http://local/rex", { method: "DELETE" }), sourceContext),
    () => original.GET(new NextRequest(`http://local/rex?locationId=${locationId}`)),
    () => detail.GET(new NextRequest("http://local/rex"), sourceContext),
    () => options.GET(new NextRequest(`http://local/rex?locationId=${locationId}`)),
    () => preview.POST(request({ locationId, selectedReportItemIds: [id] })),
    () => items.PUT(request({ selectedReportItemIds: [id] }), sourceContext),
    () => sale.PATCH(request({ soldOut: true }), sourceContext),
    () => weight.PATCH(request({ currentWeight: 90, expectedCurrentWeight: 100 }), sourceContext)];
  for (const call of calls) {
    const response = await call();
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(JSON.stringify(await response.json())).not.toContain("private REX");
  }
});
test("path UUIDs are canonicalized before committed response identity checks", async () => {
  const calls: unknown[][] = [];
  const handlers = route((...args) => { calls.push(args); return { data: { id, status: "paid", revision: 2 }, error: null }; });
  expect((await handlers.POST(request({ operation: "pay", revision: 1 }), context(id.toUpperCase()))).status).toBe(200);
  expect(calls).toEqual([["confirm_rubber_export_payment", { p_export_id: id, p_expected_revision: 1 }]]);
});
test("route rejects malformed success and keeps database diagnostics private", async () => {
  for (const data of [null, {}, { id, status: "paid" }, { id: locationId, status: "paid", revision: 2 }]) {
    expect((await route(() => ({ data, error: null })).POST(request({ operation: "pay", revision: 1 }), context())).status).toBe(500);
  }
  const response = await route(() => ({ data: null, error: { message: "secret SQL diagnostics" } })).POST(request({ operation: "pay", revision: 1 }), context());
  expect(response.status).toBe(500); expect(JSON.stringify(await response.json())).not.toContain("secret");
  expect((await route(() => ({ data: null, error: { message: "REX_CONFLICT: กรุณาโหลดใหม่" } })).POST(request({ operation: "pay", revision: 1 }), context())).status).toBe(409);
});
test("an authentication rejection is preserved before any RPC call", async () => {
  const handlers = loadSourceModule<Handlers>("src/app/api/lanflow/rubber-export-payments/[id]/route.ts", {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: false, response: Response.json({}, { status: 401 }) }) },
  });
  expect((await handlers.GET(new Request("http://local/rex"), context())).status).toBe(401);
  expect((await handlers.POST(request({ operation: "pay", revision: 1 }), context())).status).toBe(401);
});
test("post-commit refresh failures cannot reject a confirmed payment", async () => {
  let mutation: { mutationFn: (input: { id: string; operation: string; revision: number }) => Promise<unknown>; onSuccess: () => void } | undefined;
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberExportPayments")>("src/hooks/useRubberExportPayments.ts", {
    "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async () => { throw new Error("cache offline"); } }),
      useQuery: () => ({}), useMutation: (options: typeof mutation) => { mutation = options; return {}; } },
    "@/lib/money-flow/invalidation": { invalidateMoneyFlowLocation: async () => { throw new Error("read offline"); } },
    "@/lib/auth-fetch": { authFetch: async () => Response.json({ id, status: "paid", revision: 2 }), assertApiResponse: async () => {} },
  }, { console: { ...console, error: () => {} } });
  hook.useRubberExportPayments("owner", locationId, true, 1, id);
  expect(await mutation!.mutationFn({ id, operation: "pay", revision: 1 })).toEqual({ id, status: "paid", revision: 2 });
  const error = await mutation!.mutationFn({ id, operation: "pay", revision: 2 }).then(() => null, cause => cause);
  expect(error?.message).toContain("ยังยืนยันผลไม่ได้");
  expect(mutation!.onSuccess()).toBeUndefined();
  await new Promise(resolve => setTimeout(resolve, 0));
});

test("an offline payment rejects immediately instead of becoming a paused reconnect mutation", async () => {
  type Input = { id: string; operation: "pay"; revision: number };
  let options: MutationObserverOptions<unknown, Error, Input> | undefined;
  let writes = 0;
  const client = new QueryClient(); client.mount();
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberExportPayments")>("src/hooks/useRubberExportPayments.ts", {
    "@tanstack/react-query": { useQueryClient: () => client, useQuery: () => ({}), useMutation: (value: typeof options) => { options = value; return {}; } },
    "@/lib/auth-fetch": { authFetch: async () => { writes++; return Response.json({ id, status: "paid", revision: 2 }); }, assertApiResponse: async () => {} },
  });
  hook.useRubberExportPayments("owner", locationId, false, 1, id);
  onlineManager.setOnline(false);
  const observer = new MutationObserver(client, options!);
  const pending = observer.mutate({ id, operation: "pay", revision: 1 });
  try {
    const outcome = await Promise.race([pending.then(() => "accepted", error => error.message), new Promise(resolve => setTimeout(() => resolve("paused"), 100))]);
    expect(outcome).toBe("ต้องออนไลน์ก่อนดำเนินการ");
    expect(writes).toBe(0);
  } finally {
    onlineManager.setOnline(true); await pending.catch(() => {}); client.clear(); client.unmount();
  }
});
