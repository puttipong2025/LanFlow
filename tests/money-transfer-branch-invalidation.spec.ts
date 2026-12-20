import { expect, test } from "@playwright/test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { readFile } from "node:fs/promises";

import { parsePendingBranchMoneyTransfers } from "../src/hooks/useBranchTransferReceipts";
import { applySavedMoneyTransferToLists, mapMoneyTransferRow } from "../src/hooks/useMoneyTransfers";
import { loadBranchTransferDeleteRequests, loadPendingApprovalCount } from "../src/lib/income-expense/branch-transfer-delete-approvals";
import { loadSourceModule } from "./helpers/load-source-module";
import { moneyFlowQueryKeys } from "../src/lib/money-flow/query-keys";

test.use({ storageState: { cookies: [], origins: [] } });

test("transfer mapping retains bank-only cancellation protection while ordinary transfers stay editable", () => {
  expect(mapMoneyTransferRow({ id: "bank-advance", has_purchase_cancellation: true, purchase_cash_returned: 0 }))
    .toMatchObject({ hasPurchaseCancellation: true, purchaseCashReturned: 0 });
  expect(mapMoneyTransferRow({ id: "ordinary" }).hasPurchaseCancellation).toBe(false);
});

test("shared refresh invalidates bundle reads after purchase cancellation or advance application", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const keys = [["paymentBundleDetail", "bundle-a"], ["paymentBundleCandidates", "a", "customer"],
    ["paymentBundleCustomers", "a"]];
  const otherBranch = ["paymentBundleCandidates", "b", "customer"];
  for (const key of [...keys, otherBranch]) client.setQueryData(key, { amountDue: 12000 });
  const helper = loadSourceModule<typeof import("../src/lib/money-flow/invalidation")>("src/lib/money-flow/invalidation.ts", {
    "@/lib/money-flow/query-keys": { moneyFlowQueryKeys },
  });
  try {
    await helper.invalidateMoneyFlowLocation(client, { locationId: "a", ownerUserId: "u" });
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated, key.join(":")).toBe(true);
    expect(client.getQueryState(otherBranch)?.isInvalidated).toBe(false);
  } finally { client.clear(); }
});

test("the combined approval count requires an exact count for every queue", async () => {
  const supabase = (middle: number | null) => {
    const counts = [2, middle, 0, 0];
    return { from: () => ({ select: () => ({ eq: () => Promise.resolve({ count: counts.shift(), error: null }) }) }) };
  };
  await expect(loadPendingApprovalCount(supabase(0))).resolves.toBe(2);
  await expect(loadPendingApprovalCount(supabase(null))).rejects.toThrow();
});

for (const decideBetweenPages of [false, true]) test(`branch deletion approvals load all pages (decision between pages: ${decideBetweenPages})`, async () => {
  const rows: Array<Record<string, string | number | null>> = [...Array.from({ length: 1_001 }, (_, index) => ({
    id: `81000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    location_id: "location-1",
    location_name: "Branch 1",
    transfer_display_no: `TR-${index}`,
    amount: 1,
    request_status: "pending",
    requested_by_name: "Creator",
    requested_by_phone: "0800000000",
    decided_by_name: null,
    decided_by_phone: null,
    created_at: new Date(Math.floor(index / 2)).toISOString(),
  })), {
    id: "approved-1",
    location_id: "location-1",
    location_name: "Branch 1",
    transfer_display_no: "TR-approved",
    amount: 1,
    request_status: "approved",
    requested_by_name: "Creator",
    requested_by_phone: "0800000000",
    decided_by_name: "Manager",
    decided_by_phone: "0800000001",
    created_at: new Date(2_000).toISOString(),
  }];
  let pendingPages = 0;
  const supabase = {
    from: () => {
      let pending = true;
      let cursor: { createdAt: string; id: string } | undefined;
      const matchingRows = () => rows.filter((row) => (pending
        ? row.request_status === "pending"
        : row.request_status !== "pending")
        && (!cursor || String(row.created_at) < cursor.createdAt
          || (row.created_at === cursor.createdAt && String(row.id) < cursor.id)))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
      const read = (from: number, to: number) => {
        const data = matchingRows().slice(from, to).map((row) => ({ ...row }));
        if (pending && ++pendingPages === 1 && decideBetweenPages) rows[1_000].request_status = "approved";
        return Promise.resolve({ data, error: null });
      };
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          if (column === "request_status") pending = value === "pending";
          return query;
        },
        neq: () => {
          pending = false;
          return query;
        },
        order: () => query,
        or: (filter: string) => {
          const match = /^created_at\.lt\.([^,]+),and\(created_at\.eq\.\1,id\.lt\.([^)]+)\)$/.exec(filter);
          if (!match) throw new Error("Invalid approval cursor filter");
          cursor = { createdAt: match[1], id: match[2] };
          return query;
        },
        limit: (count: number) => read(0, count),
      };
      return query;
    },
  };

  const result = await loadBranchTransferDeleteRequests(supabase);
  expect(result).toHaveLength(1_002);
  expect(result.filter((row) => row.requestStatus === "pending")).toHaveLength(decideBetweenPages ? 1_000 : 1_001);
});

test("confirmed saves update cached lists before reconciling every affected location", async () => {
  const source = await readFile("src/hooks/useMoneyTransfers.ts", "utf8");

  expect(source).toContain("invalidateMoneyFlowLocations");
  expect(source).toContain("applySavedMoneyTransferToLists(queryClient, saved, operation)");
  expect(source).toContain("void refreshSavedLocations(saved, submitted).catch");
  expect(source).toContain("saved.locationId");
  expect(source).toContain("saved.targetLocationId");
  expect(source).toContain("submitted.locationId");
  expect(source).toContain("submitted.targetLocationId");
});

for (const [code, errorMessage, detailFailed] of [
  ["a revision conflict", "MT_REVISION_CONFLICT: ข้อมูลถูกแก้ไขแล้ว"],
  ["a branch report lock", "MT_REPORT_LOCKED:RPT-20260819-040"],
  ["a general report lock", "REPORT_LOCKED:RPT-20260819-040"],
  ["a missing detail", "Money transfer not found", true],
  ["a transfer removed after detail loaded", "MT_NOT_FOUND: ไม่พบรายการโอนเงิน"],
] as const) {
  test(`delete blocked by ${code} refreshes the affected list without retrying`, async () => {
    const queryClient = new QueryClient();
    const key = ["moneyTransferList", "location-1", "all"];
    const otherKey = ["moneyTransferList", "location-2", "all"];
    queryClient.setQueryData(key, []);
    queryClient.setQueryData(otherKey, []);
    const submittedRevisions: number[] = [];
    const { useMoneyTransferMutations } = loadSourceModule<typeof import("../src/hooks/useMoneyTransfers")>(
      "src/hooks/useMoneyTransfers.ts",
      {
        "@tanstack/react-query": {
          useQueryClient: () => queryClient,
          useMutation: (options: ConstructorParameters<typeof MutationObserver>[1]) => {
            const observer = new MutationObserver(queryClient, options);
            return { mutateAsync: observer.mutate };
          },
        },
        "@/lib/supabase/client": {
          createSupabaseBrowserClient: () => ({
            rpc: async (name: string, args: { p_expected_revision: number }) => {
              if (name === "get_money_transfer_detail") {
                if (detailFailed) return { error: { message: errorMessage } };
                return { data: { transfer_type: "branch", revision_no: 2 }, error: null };
              }
              submittedRevisions.push(args.p_expected_revision);
              return { error: { message: errorMessage } };
            },
          }),
        },
      },
    );

    const { deleteTransfer } = useMoneyTransferMutations("location-1");
    await expect(deleteTransfer.mutateAsync({ id: "transfer-1", revisionNo: 1 })).rejects.toThrow(errorMessage);
    expect(submittedRevisions).toEqual(detailFailed ? [] : [1]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherKey)?.isInvalidated).toBe(false);
  });
}

test("idempotent Money Transfer create replay does not inflate cached status counts", () => {
  const queryClient = new QueryClient();
  const key = ["moneyTransferList", "location-1", "all", ""];
  const transfer = {
    id: "83000000-0000-4000-8000-000000000001",
    locationId: "location-1",
    customerId: null,
    customerName: "Receiver",
    accountNumber: null,
    accountName: null,
    bankName: null,
    netAmountToPay: 100,
    transferType: "customer" as const,
    transferStatus: "pending" as const,
    createdAt: "2026-10-15T00:00:00.000Z",
  };
  queryClient.setQueryData(key, {
    pages: [{
      rows: [transfer],
      statusCounts: { all: 1, pending: 1 },
      nextCursor: null,
    }],
    pageParams: [null],
  });

  applySavedMoneyTransferToLists(queryClient, transfer, "create");

  expect(queryClient.getQueryData(key)).toMatchObject({
    pages: [{ statusCounts: { all: 1, pending: 1 } }],
  });
});

test("Money Transfer detail usage does not poll the unused pending-receipt queue", async () => {
  const [hook, module] = await Promise.all([
    readFile("src/hooks/useBranchTransferReceipts.ts", "utf8"),
    readFile("src/components/MoneyTransferModule.tsx", "utf8"),
  ]);

  expect(hook).toContain("includePending = true");
  expect(hook).toContain("enabled: Boolean(includePending && ownerUserId && locationId && online)");
  expect(module).toContain("{ includePending: false }");
});

test("pending branch receipt queue rejects malformed RPC payloads instead of hiding work", () => {
  expect(() => parsePendingBranchMoneyTransfers(null)).toThrow("รูปแบบคิวโอนเข้าบัญชีรอยืนยันไม่ถูกต้อง");
  expect(() => parsePendingBranchMoneyTransfers({ rows: [{}], total: 1 })).toThrow(
    "รูปแบบคิวโอนเข้าบัญชีรอยืนยันไม่ถูกต้อง",
  );
  expect(() => parsePendingBranchMoneyTransfers({ rows: [], total: 1 })).toThrow(
    "รูปแบบคิวโอนเข้าบัญชีรอยืนยันไม่ถูกต้อง",
  );
  expect(parsePendingBranchMoneyTransfers({
    rows: [{
      id: "83000000-0000-4000-8000-000000000001",
      net_amount_to_pay: 123.45,
      created_by_name: "Creator",
    }],
    total: 1,
  })).toEqual({
    transfers: [{
      id: "83000000-0000-4000-8000-000000000001",
      netAmountToPay: 123.45,
      createdByName: "Creator",
    }],
    total: 1,
  });
  expect(parsePendingBranchMoneyTransfers({
    rows: Array.from({ length: 20 }, (_, index) => ({
      id: `83000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      net_amount_to_pay: index + 1,
      created_by_name: "Creator",
    })),
    total: 21,
  })).toMatchObject({ total: 21, transfers: { length: 20 } });
});

test("branch receipt and approved deletion invalidate every affected money-flow view", async () => {
  const [receiptHook, approvalHook] = await Promise.all([
    readFile("src/hooks/useBranchTransferReceipts.ts", "utf8"),
    readFile("src/hooks/useIncomeExpenseApprovals.ts", "utf8"),
  ]);

  expect(receiptHook).toContain("invalidateMoneyFlowLocation(queryClient, { ownerUserId, locationId })");
  expect(receiptHook).not.toContain("ACTIONABLE_BADGES_QUERY_KEY");
  expect(receiptHook).not.toContain("INCOME_EXPENSE_FEED_QUERY_KEY");
  expect(approvalHook).toContain("invalidateBranchTransferDeletionViews(queryClient)");

  const invalidation = await readFile("src/lib/money-flow/invalidation.ts", "utf8");
  expect(invalidation).toContain("moneyFlowQueryKeys.branchMoneyTransferReceiptsRoot()");
  expect(invalidation).toContain('["dashboardSnapshot"]');
  expect(invalidation).toContain('["dashboardMoneyHistory"]');
  expect(invalidation).toContain("moneyFlowQueryKeys.dashboardBranchSummaries()");
});

test("approval modal guards each request synchronously while independent requests remain available", async () => {
  const calls: string[] = [];
  let release!: () => void;
  let completed = 0;
  const held = new Promise<void>(resolve => { release = resolve; });
  const Cards = () => null;
  const module = loadSourceModule<typeof import("../src/components/income-expense/IncomeExpenseApprovalModal")>(
    "src/components/income-expense/IncomeExpenseApprovalModal.tsx", {
      react: { useEffect: () => {}, useMemo: (fn: () => unknown) => fn(), useRef: (current: unknown) => ({ current }), useState: (value: unknown) => [value, () => {}] },
      sonner: { toast: { success: () => { completed++; }, error: () => {} } },
      "@/hooks/useInputDialog": { useInputDialog: () => ({ requestInput: async () => "", inputDialog: null }) },
      "@/hooks/useLocations": { useLocations: () => ({ locations: [] }) },
      "@/hooks/useIncomeExpenseApprovals": { useIncomeExpenseApprovals: () => ({
        requests: [{ id: "a", locationId: "branch" }, { id: "b", locationId: "branch" }], cashDeleteRequests: [], branchDeleteRequests: [],
        decideRequest: ({ id }: { id: string }) => { calls.push(id); return held; },
      }) },
      "@/components/shared/ModalShell": { ModalShell: () => null },
      "@/components/shared/AlertDialog": { AlertDialog: () => null },
      "./IncomeExpenseApprovalTable": { IncomeExpenseApprovalTable: Cards },
      "./IncomeExpenseApprovalSettings": { IncomeExpenseApprovalSettings: () => null },
    },
  );
  type Element = { type?: unknown; props?: { children?: unknown; onDecision?: (id: string, decision: "rejected") => void } };
  function find(node: unknown): Element | undefined {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (!node || typeof node !== "object") return undefined;
    const element = node as Element;
    return element.type === Cards ? element : find(element.props?.children);
  }
  const card = find(module.IncomeExpenseApprovalModal({ initialLocationId: "branch", canEditSettings: false, onClose: () => {} }));
  expect(card).toBeTruthy();
  const decide = card!.props!.onDecision!;
  decide("a", "rejected"); decide("a", "rejected"); decide("b", "rejected");
  await expect.poll(() => calls).toEqual(["a", "b"]);
  release();
  await expect.poll(() => completed).toBe(2);
  decide("a", "rejected");
  await expect.poll(() => calls).toEqual(["a", "b", "a"]);
});

const receiptRouteFile = "src/app/api/lanflow/money-transfers/[id]/receive/route.ts";
const receiptTransferId = "83000000-0000-4000-8000-000000000001";

function postBranchReceipt(requireAuth: () => Promise<unknown>) {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/[id]/receive/route")>(
    receiptRouteFile,
    { "@/lib/server/auth": { requireAuth } },
    { console: { error: () => {} } },
  );
  return route.POST(new Request("http://local/receive", {
    method: "POST", body: JSON.stringify({ revisionNo: 0 }),
  }), { params: Promise.resolve({ id: receiptTransferId }) });
}

for (const [message, status, publicMessage] of [
  ["CASH_COUNT_ACTIVE: สาขากำลังนับเงิน กรุณารอให้บันทึก ยกเลิก หรือหมดเวลา", 409, "สาขากำลังนับเงิน"],
  ["CASH_COUNT_OVERDUE_LOCKED: สาขาเกินกำหนดนับเงิน กรุณานับเงินหรือปลดล็อกชั่วคราว", 409, "สาขาเกินกำหนดนับเงิน"],
  ["REPORT_LOCKED:RPT-2026-1", 409, "รายการถูกล็อกโดยรายงาน"],
  ["MT_LOCATION_DENIED: ไม่มีสิทธิ์เข้าถึงสาขาผู้รับ", 403, "ไม่มีสิทธิ์เข้าถึงสาขาผู้รับ"],
  ["MT_NOT_FOUND: ไม่พบรายการโอนเงินรอยืนยัน", 404, "ไม่พบรายการโอนเงินรอยืนยัน"],
  ["MT_REVISION_CONFLICT: ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดใหม่", 409, "ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดใหม่"],
  ["MT_SLIP_REQUIRED: ต้องมีสลิปอย่างน้อยหนึ่งใบก่อนยืนยันรับเงิน", 400, "ต้องมีสลิปอย่างน้อยหนึ่งใบก่อนยืนยันรับเงิน"],
] as const) {
  test(`branch receipt handles the database outcome ${message.split(":")[0]}`, async () => {
    const response = await postBranchReceipt(async () => ({
      ok: true, supabase: { rpc: async () => ({ data: null, error: { code: "P0001", message } }) },
    }));
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body.error).toContain(publicMessage);
    if (message.startsWith("CASH_COUNT_OVERDUE_LOCKED:")) {
      expect(body.errorCode).toBe("CASH_COUNT_OVERDUE_LOCKED");
    }
  });
}

test("branch receipt returns a general message for a database failure", async () => {
  const response = await postBranchReceipt(async () => ({
    ok: true, supabase: { rpc: async () => ({
      data: null, error: { code: "40P01", message: "deadlock detected" },
    }) },
  }));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "ยืนยันรับเงินไม่สำเร็จ" });
});

for (const stage of ["auth", "rpc"] as const) {
  test(`branch receipt contains a thrown ${stage} failure`, async () => {
    const fail = async () => { throw new Error("upstream receipt failure"); };
    const response = await postBranchReceipt(stage === "auth"
      ? fail : async () => ({ ok: true, supabase: { rpc: fail } })).catch(() => undefined);
    expect(response?.status).toBe(500);
    expect(await response?.json()).toEqual({ error: "ยืนยันรับเงินไม่สำเร็จ" });
  });
}

test("branch receipt route rejects a malformed successful RPC result", async () => {
  const transferId = "83000000-0000-4000-8000-000000000001";
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/[id]/receive/route")>(
    "src/app/api/lanflow/money-transfers/[id]/receive/route.ts",
    {
      "@/lib/server/auth": {
        requireAuth: async () => ({
          ok: true,
          supabase: { rpc: async () => ({ data: null, error: null }) },
        }),
      },
    },
  );

  const response = await route.POST(new Request("http://local/receive", {
    method: "POST",
    body: JSON.stringify({ revisionNo: 0 }),
  }), { params: Promise.resolve({ id: transferId }) });

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "ระบบไม่ตอบกลับผลการยืนยันรับเงินตามรูปแบบที่กำหนด",
  });
});

test("branch receipt route rejects malformed slip rows before reporting a committed receipt", async () => {
  const transferId = "83000000-0000-4000-8000-000000000001";
  const locationId = "81000000-0000-4000-8000-000000000001";
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/[id]/receive/route")>(
    "src/app/api/lanflow/money-transfers/[id]/receive/route.ts",
    {
      "@/lib/server/auth": {
        requireAuth: async () => ({
          ok: true,
          supabase: {
            rpc: async () => ({
              data: {
                id: transferId,
                transfer_type: "branch",
                record_status: "active",
                branch_receipt_contract_version: 1,
                branch_receipt_status: "received",
                virtualStatus: "branch_received",
                idempotentReplay: false,
                revision_no: 1,
                location_id: locationId,
                target_location_id: locationId,
                branch_received_by_user_id: "82000000-0000-4000-8000-000000000002",
                branch_received_by_name: "Receiver",
                branch_received_at: "2026-10-10T01:00:00.000Z",
                accounting_date: "2026-10-10",
                slips: [null],
              },
              error: null,
            }),
          },
        }),
      },
    },
  );

  const response = await route.POST(new Request("http://local/receive", {
    method: "POST",
    body: JSON.stringify({ revisionNo: 0 }),
  }), { params: Promise.resolve({ id: transferId }) });

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "ระบบไม่ตอบกลับผลการยืนยันรับเงินตามรูปแบบที่กำหนด",
  });
});

for (const [transferVersion, slipVersion, sortOrder] of [[4, 4, 0], [7, 4, 0], [4, 7, 0], [4, 4, -1]]) {
  test(`branch receipt route accepts UUIDv${transferVersion} transfers with UUIDv${slipVersion} slips at sort order ${sortOrder}`, async () => {
    const transferId = `8a000000-0000-${transferVersion}000-8000-00000000000a`;
    const locationId = "8b000000-0000-4000-8000-00000000000b";
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/[id]/receive/route")>(
      "src/app/api/lanflow/money-transfers/[id]/receive/route.ts",
      {
        "@/lib/server/auth": {
          requireAuth: async () => ({
            ok: true,
            supabase: {
              rpc: async () => ({
                data: {
                  id: transferId,
                  transfer_type: "branch",
                  record_status: "active",
                  branch_receipt_contract_version: 1,
                  branch_receipt_status: "received",
                  virtualStatus: "branch_received",
                  idempotentReplay: false,
                  revision_no: 1,
                  location_id: locationId,
                  target_location_id: locationId,
                  branch_received_by_user_id: "8c000000-0000-4000-8000-00000000000c",
                  branch_received_by_name: "Receiver",
                  branch_received_at: "2026-10-10T01:00:00.000Z",
                  accounting_date: "2026-10-10",
                  slips: [{
                    id: `8d000000-0000-${slipVersion}000-8000-00000000000d`,
                    input_method: "manual",
                    amount: 123.45,
                    reference_number: null,
                    fee: 0,
                    sender_name: null,
                    receiver_name: null,
                    transaction_date: "2026-10-10T00:59:00.000Z",
                    slip_image_url: null,
                    sort_order: sortOrder,
                  }],
                },
                error: null,
              }),
            },
          }),
        },
      },
    );

    const response = await route.POST(new Request("http://local/receive", {
      method: "POST",
      body: JSON.stringify({ revisionNo: 0 }),
    }), { params: Promise.resolve({ id: transferId.toUpperCase() }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: transferId, branch_receipt_status: "received" });
  });
}

test("branch deletion decision route accepts only the matching request and decision", async () => {
  const requestId = "85000000-0000-4000-8000-000000000001";
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route")>(
    "src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route.ts",
    {
      "@/lib/server/auth": {
        requireSystemManager: async () => ({
          ok: true,
          supabase: {
            rpc: async () => ({
              data: {
                status: "approved",
                requestId: "85000000-0000-4000-8000-000000000099",
              },
              error: null,
            }),
          },
        }),
      },
    },
  );

  const response = await route.POST(new Request("http://local/decide", {
    method: "POST",
    body: JSON.stringify({ decision: "approved" }),
  }), { params: Promise.resolve({ id: requestId }) });

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "ระบบไม่ตอบกลับผลการตัดสินคำขอลบตามรูปแบบที่กำหนด",
  });

  const validRoute = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route")>(
    "src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route.ts",
    {
      "@/lib/server/auth": {
        requireSystemManager: async () => ({
          ok: true,
          supabase: {
            rpc: async () => ({
              data: { status: "rejected", requestId },
              error: null,
            }),
          },
        }),
      },
    },
  );
  const validResponse = await validRoute.POST(new Request("http://local/decide", {
    method: "POST",
    body: JSON.stringify({ decision: "rejected" }),
  }), { params: Promise.resolve({ id: requestId }) });

  expect(validResponse.status).toBe(200);
  expect(await validResponse.json()).toEqual({ status: "rejected", requestId });
});

test("branch deletion decision route accepts PostgreSQL-canonical UUID casing after commit", async () => {
  const requestId = "8e000000-0000-4000-8000-00000000000e";
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route")>(
    "src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route.ts",
    {
      "@/lib/server/auth": {
        requireSystemManager: async () => ({
          ok: true,
          supabase: {
            rpc: async () => ({
              data: { status: "approved", requestId },
              error: null,
            }),
          },
        }),
      },
    },
  );

  const response = await route.POST(new Request("http://local/decide", {
    method: "POST",
    body: JSON.stringify({ decision: "approved" }),
  }), { params: Promise.resolve({ id: requestId.toUpperCase() }) });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "approved", requestId });
});

test("branch deletion decision route validates comments against the database text format", async () => {
  const requestId = "85000000-0000-4000-8000-000000000001";
  const comments: string[] = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route")>(
    "src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route.ts",
    {
      "@/lib/server/auth": {
        requireSystemManager: async () => ({
          ok: true,
          supabase: {
            rpc: async (_name: string, params: { p_comment: string }) => {
              comments.push(params.p_comment);
              return { data: { status: "rejected", requestId }, error: null };
            },
          },
        }),
      },
    },
  );
  const send = (comment: string) => route.POST(new Request("http://local/decide", {
    method: "POST",
    body: JSON.stringify({ decision: "rejected", comment }),
  }), { params: Promise.resolve({ id: requestId }) });

  const atLimit = "🙂".repeat(500);
  expect((await send(atLimit)).status).toBe(200);
  expect((await send(atLimit + "🙂")).status).toBe(400);
  expect.soft((await send("เหตุผล\u0000เพิ่มเติม")).status).toBe(400);
  expect.soft((await send("เหตุผล\uD800")).status).toBe(400);
  expect(comments).toEqual([atLimit]);
});

test("branch deletion decision route reports a changed request as a conflict", async () => {
  const requestId = "85000000-0000-4000-8000-000000000001";
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route")>(
    "src/app/api/lanflow/money-transfers/delete-requests/[id]/decide/route.ts",
    {
      "@/lib/server/auth": {
        requireSystemManager: async () => ({
          ok: true,
          supabase: {
            rpc: async () => ({
              data: null,
              error: { message: "คำขอลบถูกแก้ไขแล้ว กรุณาลองใหม่", code: "P0001" },
            }),
          },
        }),
      },
    },
  );

  const response = await route.POST(new Request("http://local/decide", {
    method: "POST",
    body: JSON.stringify({ decision: "approved" }),
  }), { params: Promise.resolve({ id: requestId }) });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "คำขอลบถูกแก้ไขแล้ว กรุณาโหลดใหม่" });
});

test("branch deletion uses report-first locking before choosing its deletion path", async () => {
  const [expandMigration, cutoverMigration] = await Promise.all([
    readFile(
      "supabase/migrations/20261009020000_branch_transfer_receipt_expand.sql",
      "utf8",
    ),
    readFile(
      "supabase/migrations/20261009021000_branch_transfer_receipt_cutover.sql",
      "utf8",
    ),
  ]);

  const deleteRequestFunction = expandMigration.match(
    /create or replace function public\.request_branch_money_transfer_delete[\s\S]*?\nend;\n\$\$;/,
  )?.[0];
  const deleteDecisionFunction = expandMigration.match(
    /create or replace function public\.decide_branch_transfer_delete_request[\s\S]*?\nend;\n\$\$;/,
  )?.[0];
  const deleteFunction = cutoverMigration.match(
    /create or replace function public\.delete_money_transfer\([\s\S]*?\nend;\n\$\$;/,
  )?.[0];

  expect(deleteRequestFunction).toBeTruthy();
  expect(deleteDecisionFunction).toBeTruthy();
  expect(deleteFunction).toBeTruthy();

  expect(deleteRequestFunction).toMatch(
    /private\.lock_report_locations[\s\S]*?select \* into v_transfer[\s\S]*?for update;/,
  );
  expect(deleteFunction).toMatch(
    /private\.lock_report_locations[\s\S]*?select \* into v_transfer[\s\S]*?for update;[\s\S]*?return public\.delete_money_transfer_before_branch_receipt/,
  );
  expect(deleteDecisionFunction).toMatch(
    /private\.lock_report_locations[\s\S]*?select \* into v_request[\s\S]*?for update;[\s\S]*?select \* into v_transfer[\s\S]*?for update;/,
  );
});

test("branch receipt mutations reject out-of-scope users before acquiring report locks", async () => {
  const [expandMigration, cutoverMigration] = await Promise.all([
    readFile(
      "supabase/migrations/20261009020000_branch_transfer_receipt_expand.sql",
      "utf8",
    ),
    readFile(
      "supabase/migrations/20261009021000_branch_transfer_receipt_cutover.sql",
      "utf8",
    ),
  ]);

  const receiveFunction = expandMigration.match(
    /create or replace function public\.receive_branch_money_transfer[\s\S]*?\nend;\n\$\$;/,
  )?.[0];
  const deleteRequestFunction = expandMigration.match(
    /create or replace function public\.request_branch_money_transfer_delete[\s\S]*?\nend;\n\$\$;/,
  )?.[0];
  const deleteFunction = cutoverMigration.match(
    /create or replace function public\.delete_money_transfer\([\s\S]*?\nend;\n\$\$;/,
  )?.[0];

  expect(receiveFunction).toMatch(
    /private\.can_access_location\(v_target_location_id\)[\s\S]*?private\.lock_report_locations/,
  );
  expect(deleteRequestFunction).toMatch(
    /private\.can_access_location\(v_locked_location_id\)[\s\S]*?private\.lock_report_locations/,
  );
  expect(deleteFunction).toMatch(
    /private\.can_access_location\(v_locked_location_id\)[\s\S]*?private\.lock_report_locations/,
  );
});

test("branch update rechecks receipt state after acquiring the transfer row lock", async () => {
  const migration = await readFile(
    "supabase/migrations/20261009021000_branch_transfer_receipt_cutover.sql",
    "utf8",
  );
  const saveFunction = migration.match(
    /create or replace function public\.save_money_transfer\([\s\S]*?\nend;\n\$\$;/,
  )?.[0];

  expect(saveFunction).toBeTruthy();
  expect(saveFunction).toMatch(
    /private\.lock_report_locations[\s\S]*?select \* into v_existing[\s\S]*?for update;[\s\S]*?v_existing\.location_id is distinct from v_locked_location_id[\s\S]*?v_existing\.branch_receipt_status <> 'pending_receipt'[\s\S]*?update public\.money_transfers transfer set\s+branch_receipt_contract_version = null/,
  );
});
