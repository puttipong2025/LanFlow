import { expect, test } from "@playwright/test";
import type { Location } from "../src/types";
import type { ReportDetails } from "../src/types/reports";
import { canInspectPurchaseProduct, visibleApprovalCount, visiblePurchaseBadges, visibleThresholdAlert } from "../src/lib/lanflow/purchase-ui";
import { buildReportPresentation } from "../src/lib/reports/report-presentation";
import { deriveEffectiveCapabilities } from "../src/lib/permissions";
import { parseBranchThresholdCheck } from "../src/lib/lanflow/branch-threshold-alert";

const branch: Location = { id: "a", name: "A", code: "A", active: true, purchaseUi: { rubber: true, cassava: false, revision: 1 } };
const alert = { config: { thresholdKg: 10000, intervalMinutes: 60 }, configuredCount: 2, checkedCount: 2,
  candidates: [{ kind: "cassava_weight" as const, locationId: "a", locationName: "A", groupId: "g", groupOrder: 1, threshold: 10000, value: 11000, calculatedAt: "2026-12-03T00:00:00Z" }], unavailable: [] };

test("manual empty results remain inspectable while hidden automatic alerts stay silent", () => {
  expect(visibleThresholdAlert(alert, [branch])).toBeNull();
  const ordinary = visibleThresholdAlert(alert, [branch], { manual: true });
  expect(ordinary?.candidates).toEqual([]);
  expect(ordinary?.visibleProducts).toEqual(["rubber"]);
  const manager = visibleThresholdAlert(alert, [branch], { manual: true, canInspect: true });
  expect(manager?.candidates).toHaveLength(1);
  expect(manager?.visibleProducts).toEqual(["rubber", "cassava", "dried_cassava"]);
  expect(manager?.hiddenProducts?.a.cassava).toBe(true);
  expect(visibleThresholdAlert(alert, [branch], { canInspect: true })).toBeNull();
  expect(visibleThresholdAlert(alert, [], { manual: true, canInspect: true })?.candidates).toEqual([]);
});

test("inspection does not rewrite product settings or grant manager status to ordinary users", () => {
  for (const role of ["super_admin", "admin", "user"] as const) for (const flag of [false, true]) {
    const inspect = deriveEffectiveCapabilities({ role, canAccessSystemManager: flag }).canManageSystem;
    expect(canInspectPurchaseProduct(branch, "cassava", inspect)).toBe(role === "super_admin" || role === "admin" && flag);
  }
  expect(branch.purchaseUi?.cassava).toBe(false);
  const counts = { rubber: 2, cassava: 4, byLocation: { a: { rubber: 2, cassava: 4 } } };
  expect(visibleApprovalCount(counts, [branch], "cassava")).toBe(0);
  expect(visibleApprovalCount(counts, [branch], "cassava", true)).toBe(4);
  expect(visiblePurchaseBadges({ cassava: 4 }, branch)).toEqual({});
  expect(visiblePurchaseBadges({ cassava: 4 }, branch, true)).toEqual({ cassava: 4 });
});

test("report product groups keep legacy rubber, independent totals, and one shared ledger", () => {
  const row = { date: "2026-12-03", number: "RB-1", customer: "fixture", customerGroup: "farmer" as const,
    billType: "ชั่งเล็ก", netWeight: 10, averagePrice: 2, rubberValue: 20, deduction: 1, net: 19 };
  const details: ReportDetails = {
    report: { id: "r", reportNo: "RPT", locationId: "a", locationName: "A", cutoffAt: "2026-12-03T00:00:00Z", createdAt: "2026-12-03T00:00:00Z", createdByName: "fixture", itemCount: 3 },
    rubberBills: [row, { ...row, productType: "cassava", number: "RB-2", netWeight: 30, rubberValue: 90, net: 89 }],
    incomeExpense: [{ date: "2026-12-03", number: "OPEN", type: "income", title: "ยอดยกมา", amount: 100, isOpeningBalance: true }],
    stock: [], stockBalances: [], bankTransfers: [], timePayroll: [],
  };
  const presentation = buildReportPresentation(details);
  expect(presentation.purchaseProducts.map(p => p.productType)).toEqual(["rubber", "cassava", "dried_cassava"]);
  expect(presentation.purchaseProducts[0].groups.find(g => g.key === "farmer")?.rows.map(r => r.number)).toEqual(["RB-1"]);
  expect(presentation.purchaseProducts[1].groups.find(g => g.key === "farmer")?.rows.map(r => r.number)).toEqual(["RB-2"]);
  expect(presentation.purchaseProducts.map(p => p.totals.weight)).toEqual([10, 30, 0]);
  expect(presentation.purchaseProducts.every(p => p.groups.length === 3)).toBe(true);
  expect(presentation.totals.balance).toBe(100);
  expect(presentation.counts.incomeExpense).toBe(0);
  expect(details.rubberBills[0]).toEqual(row);
  expect(buildReportPresentation({ ...details, rubberBills: [] }).purchaseProducts.map(p => p.count)).toEqual([0, 0, 0]);
});

test("new shared weight metadata is validated while old payloads stay readable", () => {
  expect(parseBranchThresholdCheck({ ...alert, configuredWeightCount: 1 })).toHaveProperty("configuredWeightCount", 1);
  for (const configuredWeightCount of [-1, 0.5, "1", 3]) expect(parseBranchThresholdCheck({ ...alert, configuredWeightCount })).toBeNull();
  expect(parseBranchThresholdCheck(alert)).not.toBeNull();
});
