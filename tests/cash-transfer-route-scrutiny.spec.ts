import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "10000000-0000-4000-8000-000000000003";
const source = "10000000-0000-4000-8000-000000000001";
const target = "10000000-0000-4000-8000-000000000002";
function detail() {
  return { id, location_id: source, target_location_id: target, created_by_name: "ผู้ส่ง", created_by_phone: "0800000000",
    money_transfer_cash_details: [{
      sent_coin_1_count: 0, sent_coin_2_count: 0, sent_coin_5_count: 0, sent_coin_10_count: 0,
      sent_banknote_20_count: 1, sent_banknote_50_count: 0, sent_banknote_100_count: 0, sent_banknote_500_count: 0, sent_banknote_1000_count: 0,
      sent_total: 20, received_total: null, difference_total: null, cash_status: "pending_receipt", sent_at: "2026-12-01T03:00:00Z",
    }] };
}
function getDetail(rpc: () => Promise<unknown>) {
  return loadSourceModule<typeof import("../src/app/api/lanflow/cash-branch-transfers/[id]/route")>(
    "src/app/api/lanflow/cash-branch-transfers/[id]/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { rpc } }) },
    });
}
const request = () => new Request(`http://local/cash/${id}`);
const params = () => ({ params: Promise.resolve({ id }) });

test("cash transfer writes reject oversized streamed JSON without invoking the RPC", async () => {
  const cases = [
    ["src/app/api/lanflow/cash-branch-transfers/route.ts", "POST"],
    ["src/app/api/lanflow/cash-branch-transfers/[id]/route.ts", "PATCH"],
    ["src/app/api/lanflow/cash-branch-transfers/[id]/receive/route.ts", "POST"],
    ["src/app/api/lanflow/cash-branch-transfers/delete-requests/[id]/decide/route.ts", "POST"],
  ] as const;
  const allow = async () => ({ ok: true, supabase: { rpc: async () => { throw new Error("Must not invoke RPC"); } } });
  for (const [file, method] of cases) {
    const route = loadSourceModule<Record<string, (request: Request, context: ReturnType<typeof params>) => Promise<Response>>>(file, {
      "@/lib/server/auth": { requireAuth: allow, requireSystemManager: allow },
    });
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new Uint8Array(17 * 1024).fill(32));
      controller.close();
    } });
    const request = new Request("http://local/cash", { method, body: stream, duplex: "half" } as RequestInit);
    expect((await route[method](request, params())).status, file).toBe(413);
  }
});

test("an active cash count returns a retryable business conflict instead of a server error", async () => {
  const { cashTransferErrorResponse } = loadSourceModule<typeof import("../src/lib/server/cash-branch-transfer-response")>(
    "src/lib/server/cash-branch-transfer-response.ts", {},
  );
  const response = cashTransferErrorResponse("CASH_COUNT_ACTIVE: สาขากำลังนับเงิน กรุณารอให้บันทึก ยกเลิก หรือหมดเวลา");
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "สาขากำลังนับเงิน กรุณารอให้บันทึก ยกเลิก หรือหมดเวลา" });
});

test("detail route contains thrown transport failures and returns redacted JSON", async () => {
  const route = getDetail(async () => { throw new Error("private connection diagnostic"); });
  const response = await route.GET(request(), params()).catch(() => undefined);
  expect(response?.status).toBe(500);
  expect(JSON.stringify(await response?.json())).not.toContain("private connection diagnostic");
});

for (const variant of ["null", "empty-detail", "wrong-id", "missing-count", "wrong-total", "received-without-counts"] as const) {
  test(`detail route rejects malformed RPC success: ${variant}`, async () => {
    const row = detail();
    if (variant === "empty-detail") row.money_transfer_cash_details = [];
    if (variant === "wrong-id") row.id = source;
    if (variant === "missing-count") Reflect.deleteProperty(row.money_transfer_cash_details[0], "sent_banknote_20_count");
    if (variant === "wrong-total") row.money_transfer_cash_details[0].sent_total = 999;
    if (variant === "received-without-counts") row.money_transfer_cash_details[0].cash_status = "received";
    const route = getDetail(async () => ({ data: variant === "null" ? null : row, error: null }));
    expect((await route.GET(request(), params())).status).toBe(500);
  });
}

test("detail route preserves valid receipts and expected not-found/access errors", async () => {
  const valid = detail();
  const route = getDetail(async () => ({ data: valid, error: null }));
  const response = await route.GET(request(), params());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ transfer: valid });
  for (const [message, status] of [["Cash transfer not found", 404], ["Location access denied", 403]] as const) {
    expect((await getDetail(async () => ({ data: null, error: { message } })).GET(request(), params())).status).toBe(status);
  }
});

test("a received receipt permits zero received cash and a negative difference", async () => {
  const valid = detail();
  const sent = valid.money_transfer_cash_details[0];
  Object.assign(sent, {
    cash_status: "received", received_at: "2026-12-01T04:00:00Z", received_total: 0, difference_total: -20,
    received_coin_1_count: 0, received_coin_2_count: 0, received_coin_5_count: 0, received_coin_10_count: 0,
    received_banknote_20_count: 0, received_banknote_50_count: 0, received_banknote_100_count: 0,
    received_banknote_500_count: 0, received_banknote_1000_count: 0,
  });
  const response = await getDetail(async () => ({ data: valid, error: null })).GET(request(), params());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ transfer: valid });
});

for (const [file, method] of [
  ["src/app/api/lanflow/cash-branch-transfers/route.ts", "POST"],
  ["src/app/api/lanflow/cash-branch-transfers/[id]/route.ts", "PATCH"],
  ["src/app/api/lanflow/cash-branch-transfers/[id]/receive/route.ts", "POST"],
] as const) test(`${method} ${file} rejects malformed input before the RPC`, async () => {
  let calls = 0;
  const route = loadSourceModule<Record<string, (request: Request, context: ReturnType<typeof params>) => Promise<Response>>>(file, {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { rpc: async () => { calls++; throw new Error("must not run"); } } }) },
  });
  for (const body of ["{", "null", JSON.stringify({ sourceLocationId: source, targetLocationId: target, sent: { coin1: 0 } })]) {
    const response = await route[method](new Request("http://local/cash", { method, body }), params());
    expect(response.status).toBe(400);
  }
  expect(calls).toBe(0);
});

test("cash receipt contains a thrown authentication failure", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/cash-branch-transfers/[id]/receive/route")>(
    "src/app/api/lanflow/cash-branch-transfers/[id]/receive/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => { throw new Error("upstream authentication failure"); } },
    },
  );
  const response = await route.POST(new Request("http://local/cash", { method: "POST", body: "{}" }), params())
    .catch(() => undefined);
  expect(response?.status).toBe(500);
  expect(await response?.json()).toEqual({ error: "ดำเนินการรายการเงินสดไม่สำเร็จ" });
});

test("all cash entry points preserve an authentication rejection without calling the database", async () => {
  let calls = 0;
  for (const [file, methods] of [
    ["src/app/api/lanflow/cash-branch-transfers/route.ts", ["GET", "POST"]],
    ["src/app/api/lanflow/cash-branch-transfers/[id]/route.ts", ["GET", "PATCH", "DELETE"]],
    ["src/app/api/lanflow/cash-branch-transfers/[id]/receive/route.ts", ["POST"]],
  ] as const) {
    const route = loadSourceModule<Record<string, (request: Request, context: ReturnType<typeof params>) => Promise<Response>>>(file, {
      "@/lib/server/auth": { requireAuth: async () => ({ ok: false, response: Response.json({ error: "session expired" }, { status: 401 }),
        supabase: { rpc: async () => { calls++; } } }) },
    });
    for (const method of methods) expect((await route[method](new Request("http://local/cash", { method }), params())).status).toBe(401);
  }
  expect(calls).toBe(0);
});

test("pending queue treats upper/lowercase UUIDs as the same owned branch without widening access", async () => {
  const owned = "abcdef00-0000-4000-8000-000000000001";
  const rpcLocations: string[] = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/cash-branch-transfers/route")>(
    "src/app/api/lanflow/cash-branch-transfers/route.ts", {
      "@/lib/server/auth": {
        hasSystemManagerAccess: () => false,
        requireAuth: async () => ({ ok: true, auth: { locationIds: [owned] }, supabase: {
          rpc: async (_name: string, args: { p_location_id: string }) => {
            rpcLocations.push(args.p_location_id); return { data: { transfers: [], total: 0 }, error: null };
          },
        } }),
      },
    });
  for (const locationId of [owned, owned.toUpperCase()]) {
    const response = await route.GET({ nextUrl: new URL(`http://local/cash?locationId=${locationId}`) } as never);
    expect(response.status).toBe(200);
  }
  expect((await route.GET({ nextUrl: new URL(`http://local/cash?locationId=${target}`) } as never)).status).toBe(403);
  expect(rpcLocations).toEqual([owned, owned]);
});

for (const method of ["POST", "PATCH"] as const) test(`${method} rejects unsupported PostgreSQL text before the RPC and permits Thai/emoji`, async () => {
  let calls = 0;
  const file = method === "POST" ? "src/app/api/lanflow/cash-branch-transfers/route.ts"
    : "src/app/api/lanflow/cash-branch-transfers/[id]/route.ts";
  const route = loadSourceModule<Record<string, (request: Request, context: ReturnType<typeof params>) => Promise<Response>>>(file, {
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { rpc: async () => {
      calls++; return { data: { id, status: "synced" }, error: null };
    } } }) },
  });
  const sent = { coin1: 0, coin2: 0, coin5: 0, coin10: 0, banknote20: 1, banknote50: 0, banknote100: 0, banknote500: 0, banknote1000: 0 };
  const fields = method === "POST" ? ["note", "clientTempId", "idempotencyKey"] : ["note"];
  for (const field of fields) for (const invalid of ["text\u0000", "text\uD800"]) {
    const body = { sourceLocationId: source, targetLocationId: target, sent, [field]: invalid };
    expect((await route[method](new Request("http://local/cash", { method, body: JSON.stringify(body) }), params())).status).toBe(400);
  }
  expect(calls).toBe(0);
  const body = { sourceLocationId: source, targetLocationId: target, sent, note: "เงินสดทดสอบ ✅ 💵", clientTempId: "client-test", idempotencyKey: "cash:test" };
  expect((await route[method](new Request("http://local/cash", { method, body: JSON.stringify(body) }), params())).status).toBe(200);
  expect(calls).toBe(1);
});
