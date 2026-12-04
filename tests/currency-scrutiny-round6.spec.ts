import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { IDBFactory } from "fake-indexeddb";
import { isIncomeExpenseFeedPayload, isIncomeExpenseHistoryRow } from "@/lib/income-expense/contracts";
import { loadSourceModule } from "./helpers/load-source-module";
import type { IncomeExpense } from "@/types";

const branch = "ff120000-0000-4000-8000-000000000001", owner = "ff120000-0000-4000-8000-000000000002";
const base = { id: "row", clientTempId: "row", idempotencyKey: "server:row", localBillNo: "LOCAL", serverBillNo: "FINAL",
  locationId: branch, type: "expense", billOption: "ค่าใช้จ่าย", number: "FINAL", txDate: "2026-12-04", title: "cash effects fixture",
  cost: 2000.42, syncStatus: "synced", recordStatus: "active", revisionNo: 1,
  clientCreatedAt: "2026-12-04T00:00:00Z", clientRecordedAt: "2026-12-04T00:00:00Z" };
const valid = { incomeBaht: 0, expenseBaht: 1000.42, incomeKip: 0, expenseKip: 600250 };
const page = (cashEffects: unknown) => ({ rows: [{ ...base, ...(cashEffects === undefined ? {} : { cashEffects }) }],
  hasMore: false, nextCursor: null, pendingApprovalCount: 0 });
function route(data: unknown) {
  return loadSourceModule<typeof import("../src/app/api/lanflow/income-expense/feed/route")>("src/app/api/lanflow/income-expense/feed/route.ts", {
    "@/lib/server/auth": { hasSystemManagerAccess: () => true, requireAuth: async () => ({ ok: true,
      auth: { locationIds: [branch] }, supabase: { rpc: async () => ({ data, error: null }) } }) },
  });
}

for (const [name, effects] of [["legacy missing", undefined], ["mixed", valid], ["all zero", { incomeBaht: 0, expenseBaht: 0, incomeKip: 0, expenseKip: 0 }],
  ["aggregate above single-payment cap", { ...valid, expenseBaht: 2000000000.29, expenseKip: 2000000000000 }]] as const) {
  test(`native feed control retains ${name}`, async () => {
    const data = page(effects);
    expect(isIncomeExpenseFeedPayload(data, branch, "latest", "")).toBe(true);
    expect(isIncomeExpenseHistoryRow(data.rows[0], branch)).toBe(true);
    const response = await route(data).GET(new NextRequest(`http://localhost/feed?locationId=${branch}`));
    expect(response.status).toBe(200); expect((await response.json()).rows[0].cashEffects).toEqual(effects);
  });
}

for (const [name, effects] of [["null", null], ["empty", {}], ["array", []], ["string", "bad"],
  ["numeric string", { ...valid, expenseBaht: "1000.42" }], ["missing leg", { incomeBaht: 0, expenseBaht: 1000, incomeKip: 0 }],
  ["negative leg", { ...valid, expenseKip: -1 }], ["fractional kip", { ...valid, expenseKip: 1.5 }],
  ["sub-satang baht", { ...valid, expenseBaht: 1.001 }], ["nonfinite leg", { ...valid, expenseKip: Infinity }]] as const) {
  test(`native feed rejects ${name} before forwarding to amount display or offline history`, async () => {
    const data = page(effects);
    expect.soft(isIncomeExpenseFeedPayload(data, branch, "latest", "")).toBe(false);
    expect.soft(isIncomeExpenseHistoryRow(data.rows[0], branch)).toBe(false);
    const response = await route(data).GET(new NextRequest(`http://localhost/feed?locationId=${branch}`));
    expect(response.status).toBe(500); expect(await response.json()).not.toHaveProperty("rows");
  });
}

test("invalid cash-effects page cannot replace a valid offline copy", async () => {
  const browser = { indexedDB: new IDBFactory() };
  const history = loadSourceModule<typeof import("../src/lib/income-expense/history-idb")>("src/lib/income-expense/history-idb.ts", {}, { window: browser });
  await history.patchIncomeExpenseHistory(owner, branch, base.clientTempId, { ...base, cashEffects: valid } as IncomeExpense);
  const original = await history.readIncomeExpenseHistory(owner, branch);
  expect(original?.rows).toHaveLength(1);
  const generation = await history.startIncomeExpenseHistoryRefresh(owner, branch);
  const poisoned = { ...base, title: "bad page", cashEffects: { ...valid, expenseKip: "600250" } };
  const result = await history.saveIncomeExpenseHistoryPage(owner, branch, generation, [poisoned as unknown as IncomeExpense]);
  expect(result).toBeNull();
  expect((await history.readIncomeExpenseHistory(owner, branch))?.rows).toEqual(original?.rows);
});
