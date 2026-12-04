import { expect, test } from "@playwright/test";
import { QueryClient, type InfiniteData } from "@tanstack/react-query";
import { directPayment, exchangePayment, currencyEffects, paymentReferenceBaht } from "@/lib/currency/payment";
import { buildIncomeExpensePayload } from "@/lib/income-expense/build-income-expense-payload";
import { upsertSyncedIntoFeedCache } from "@/lib/income-expense/feed-cache";
import type { IncomeExpense } from "@/types";
import type { SyncEvent } from "@/lib/idb-queue";
import type { IncomeExpenseOperationalFeedPage as Page } from "@/lib/income-expense/operational-list";
import { loadSourceModule } from "./helpers/load-source-module";

const owner = "fc120000-0000-4000-8000-000000000001", branch = "fc120000-0000-4000-8000-000000000002";
const requestId = "fc120000-0000-4000-8000-000000000003", serverId = "fc120000-0000-4000-8000-000000000004";
const receipt = { id: serverId, serverBillNo: "CURRENCY-ROUND3", revisionNo: 2, serverReceivedAt: "2026-12-04T00:00:00Z" };

for (const type of ["income", "expense"] as const) for (const mode of ["baht", "kip", "mixed"] as const) {
  test(`confirmed ${type} ${mode} payment replaces previous feed cash effects`, () => {
    const q = new QueryClient();
    const previous = directPayment("mixed", 1000, 600250, 600);
    const payment = mode === "baht" ? directPayment(mode, 2000.42, 0, 600)
      : mode === "kip" ? directPayment(mode, 0, 1200250, 600) : directPayment(mode, 500, 900250, 600);
    const row: IncomeExpense = { id: serverId, clientTempId: "round3-cash", serverBillNo: receipt.serverBillNo, localBillNo: "LOCAL",
      syncStatus: "synced", idempotencyKey: "old", locationId: branch, type, number: "1", title: "fixture", cost: 2000.42,
      currencyPayment: previous, cashEffects: currencyEffects(type, 2000.42, previous), billOption: type === "income" ? "รายรับ" : "ค่าใช้จ่าย",
      txDate: "2026-12-04", clientCreatedAt: "2026-12-04T00:00:00Z", clientRecordedAt: "2026-12-04T00:00:00Z",
      createdByUserId: owner, createdByName: "fixture", createdByPhone: "000", revisionNo: 1, recordStatus: "active" };
    const key = ["incomeExpenseFeed", owner, branch, "operational", "latest", ""];
    const other = ["incomeExpenseFeed", "other-owner", branch, "operational", "latest", ""];
    const page: InfiniteData<Page> = { pages: [{ rows: [row], nextCursor: null, hasMore: false, pendingApprovalCount: 0 }], pageParams: [null] };
    q.setQueryData(key, page); q.setQueryData(other, page);
    const payload = buildIncomeExpensePayload({ ...row, currencyPayment: payment, cost: paymentReferenceBaht(payment) }, "update");
    const event: SyncEvent = { id: row.clientTempId, entity: "income_expense", ownerUserId: owner, locationId: branch,
      operation: "update", status: "pending", timestamp: 1, payload };
    upsertSyncedIntoFeedCache(q, owner, branch, event, receipt);
    const confirmed = q.getQueryData<InfiniteData<Page>>(key)!.pages[0].rows[0];
    expect(confirmed.currencyPayment).toEqual(payment);
    expect(confirmed.cashEffects ?? currencyEffects(type, confirmed.cost, confirmed.currencyPayment)).toEqual(currencyEffects(type, payload.cost, payment));
    expect(confirmed.revisionNo).toBe(2);
    expect(q.getQueryData(other)).toEqual(page);
    q.clear();
  });
}

const moneyKeys = [["dashboardSnapshot", branch], ["dashboardMoneyHistory", branch, "all"], ["dashboardBranchSummaries", owner]];
for (const kind of ["decideRequest", "decideCashDeleteRequest"] as const) for (const valid of [false, true]) {
  test(`${kind} refreshes native money views only after matching acknowledgement, valid=${valid}`, async () => {
    const q = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    for (const key of [...moneyKeys, ["unrelated", branch]]) q.setQueryData(key, { netCashFlow: 1000, netCashFlowKip: 600250 });
    const hook = loadSourceModule<typeof import("../src/hooks/useIncomeExpenseApprovals")>("src/hooks/useIncomeExpenseApprovals.ts", {
      react: { useEffect: () => {} },
      "@tanstack/react-query": { useQuery: () => ({}), useQueryClient: () => q,
        useMutation: (options: { mutationFn: (input: unknown) => Promise<unknown>; onSuccess?: () => Promise<unknown>; onError?: () => Promise<unknown> }) => ({
          mutateAsync: async (input: unknown) => {
            const result = await options.mutationFn(input).catch(async (error: unknown) => { await options.onError?.(); throw error; });
            await options.onSuccess?.(); return result;
          },
        }) },
      "@/lib/supabase/client": { createSupabaseBrowserClient: () => ({}) },
      "@/lib/auth-fetch": { authFetch: async () => Response.json(valid ? { requestId, incomeExpenseId: serverId, status: "approved" } : {}) },
      "@/lib/connectivity": { getConnectivitySnapshot: () => true },
    }).useIncomeExpenseApprovals();
    await hook[kind]({ id: requestId, decision: "approved" }).catch(() => {});
    for (const key of moneyKeys) expect(q.getQueryState(key)?.isInvalidated).toBe(valid);
    expect(q.getQueryState(["unrelated", branch])?.isInvalidated).toBe(false);
    q.clear();
  });
}

test("confirmed exchange rate correction replaces both native legs in cached receipt", () => {
  const previous = exchangePayment("to_kip", 1000, 600), payment = exchangePayment("to_kip", 1000, 635);
  const cache = loadSourceModule<typeof import("../src/lib/income-expense/feed-cache")>("src/lib/income-expense/feed-cache.ts", {});
  const event = { entity: "income_expense", id: "exchange", ownerUserId: owner, locationId: branch, operation: "update",
    status: "pending", timestamp: 1, payload: { type: "expense", cost: 1000, currencyPayment: payment } } as SyncEvent;
  const row = cache.incomeExpenseFromReceipt(event, receipt, { cashEffects: currencyEffects("expense", 1000, previous) } as IncomeExpense);
  expect(row.cashEffects ?? currencyEffects(row.type, row.cost, row.currencyPayment)).toEqual({ incomeBaht: 0, expenseBaht: 1000, incomeKip: 635000, expenseKip: 0 });
});
