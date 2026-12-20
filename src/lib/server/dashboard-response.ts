import { NextResponse } from "next/server";
import { isIsoTimestamp, isJsonObject, isUuid } from "@/lib/validation/primitives";
import type { DashboardManagerConfig, DashboardMoneyHistory, DashboardSnapshot } from "@/types/dashboard";

export const DASHBOARD_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export function dashboardUnavailable(message: string) {
  return NextResponse.json({ error: message }, { status: 503,
    headers: { ...DASHBOARD_HEADERS, "Retry-After": "3" } });
}

export function dashboardThreshold(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    && value <= 999_999_999_999.99 && Number(value.toFixed(2)) === value;
}

export function isDashboardInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 10 && value <= 1440;
}

const nullableText = (value: unknown) => value === null || typeof value === "string";
const nullableDate = (value: unknown) => value === null || isIsoTimestamp(value);
const integer = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);

type RawHistory = Omit<DashboardMoneyHistory, "nextCursor"> & {
  nextCursor: { at: string; id: string } | null;
};

function historyDate(value: unknown) {
  return typeof value === "string" && isIsoTimestamp(`${value}T00:00:00Z`);
}

function historyRow(value: unknown) {
  return isJsonObject(value) && isUuid(value.id) && isIsoTimestamp(value.occurredAt)
    && (value.action === "create" || value.action === "update" || value.action === "delete")
    && (value.direction === "income" || value.direction === "expense")
    && typeof value.amount === "number" && Number.isFinite(value.amount) && value.amount >= 0
    && ["sourceType", "kind", "number", "title", "actorName"].every(key => typeof value[key] === "string");
}

export function validDashboardMoneyHistory(value: unknown): value is RawHistory {
  if (!isJsonObject(value) || !historyDate(value.selectedDate) || !historyDate(value.availableFrom)
    || !historyDate(value.availableTo) || !integer(value.retentionDays) || value.retentionDays === 0
    || !nullableDate(value.latestAt) || !Array.isArray(value.rows) || !value.rows.every(historyRow)) return false;
  const { counts, nextCursor } = value;
  return isJsonObject(counts) && ["all", "create", "update", "delete"].every(key => integer(counts[key]))
    && (nextCursor === null || (isJsonObject(nextCursor) && isIsoTimestamp(nextCursor.at) && isUuid(nextCursor.id)));
}

function numbers(value: unknown, keys: string[]) {
  return isJsonObject(value) && keys.every(key => finite(value[key]));
}
function rubber(value: unknown, paid = false) {
  return isJsonObject(value) && integer(value.billCount) && integer(value.unpricedBillCount)
    && integer(value.pendingApprovalCount)
    && numbers(value, ["netWeight", "rubberValue", "deductionTotal", ...(paid ? ["paidTotal"] : [])])
    && (value.averagePrice === null || finite(value.averagePrice));
}

function remaining(value: unknown) {
  if (!isJsonObject(value) || !rubber(value)) return false;
  const receipts = value.branchReceipts;
  if (receipts === undefined) return true;
  if (!isJsonObject(receipts)) return false;
  return [receipts.crossBranch, receipts.sameBranch].every(entry =>
    isJsonObject(entry) && integer(entry.billCount) && numbers(entry, ["netWeight", "rubberValue"]),
  );
}

function productSummary(value: unknown): boolean {
  if (!isJsonObject(value) || !rubber(value.purchaseToday, true) || !remaining(value.rubberRemaining)
    || !numbers(value.purchase7Days, ["paidTotal", "dailyAverage", "netWeight"])
    || !isJsonObject(value.purchase7Days)
    || !(value.purchase7Days.averageCostPerKg === null || finite(value.purchase7Days.averageCostPerKg))
    || !finite(value.rubberInventoryWeight) || !isJsonObject(value.waterLoss7Days)
    || !integer(value.waterLoss7Days.exportCount) || !finite(value.waterLoss7Days.weight)
    || !(value.waterLoss7Days.percent === null || finite(value.waterLoss7Days.percent))) return false;
  return true;
}
function summary(value: unknown) {
  if (!isJsonObject(value) || !productSummary(value)
    || !numbers(value, ["netCashFlow", "operatingExpenseAccumulated", "payablePurchaseAccumulated"])
    || !(value.operatingBurdenPercent === null || finite(value.operatingBurdenPercent))
    || !numbers(value.cashToday, ["income", "expense", "net"])
    || !isJsonObject(value.stock) || !integer(value.stock.inStockCount) || !integer(value.stock.outOfStockCount)
    || !Array.isArray(value.stock.items) || !value.stock.items.every(item => isJsonObject(item)
      && isUuid(item.productId) && typeof item.name === "string" && typeof item.unit === "string" && finite(item.balance))) return false;
  return ["cassava", "dried_cassava"].every(key => value[key] === undefined || productSummary(value[key]));
}

export function validDashboardSnapshot(value: unknown): value is DashboardSnapshot {
  return isJsonObject(value) && typeof value.status === "string"
    && ["dirty", "queued", "running", "ready", "failed"].includes(value.status)
    && integer(value.sourceVersion) && integer(value.snapshotVersion)
    && Number(value.snapshotVersion) <= Number(value.sourceVersion)
    && (value.summary === null || summary(value.summary))
    && nullableDate(value.calculatedAt) && nullableDate(value.manualRequestedAt) && nullableText(value.lastError)
    && (value.status !== "ready" || value.summary !== null)
    && (value.isOverdue === undefined || typeof value.isOverdue === "boolean")
    && (value.nextCheckAt === undefined || nullableDate(value.nextCheckAt));
}

export function validDashboardSettings(value: unknown) {
  return isJsonObject(value) && isDashboardInterval(value.intervalMinutes)
    && isIsoTimestamp(value.updatedAt) && nullableText(value.updatedByName);
}

export function validDashboardThresholds(value: unknown, locationId: string) {
  if (!isJsonObject(value) || !isUuid(value.locationId) || value.locationId.toLowerCase() !== locationId.toLowerCase()
    || !(value.purchaseAverageMin === null || dashboardThreshold(value.purchaseAverageMin))
    || !dashboardThreshold(value.netCashMin) || !nullableDate(value.updatedAt)
    || !nullableText(value.updatedByName) || !Array.isArray(value.stockItems)) return false;
  const products = new Set<string>();
  return value.stockItems.every(item => {
    if (!isJsonObject(item) || !isUuid(item.productId) || typeof item.name !== "string" || typeof item.unit !== "string"
      || !(item.minimumBalance === null || dashboardThreshold(item.minimumBalance)) || products.has(item.productId.toLowerCase())) return false;
    products.add(item.productId.toLowerCase()); return true;
  });
}

export function validDashboardConfig(value: unknown, locationId: string): value is DashboardManagerConfig {
  if (!isJsonObject(value) || !validDashboardSettings(value) || !validDashboardThresholds(value.thresholds, locationId)
    || !Array.isArray(value.locations) || !validDashboardSnapshot(value.snapshot)) return false;
  const locations = new Set<string>();
  return value.locations.every(item => {
    if (!isJsonObject(item) || !isUuid(item.id) || typeof item.name !== "string" || locations.has(item.id.toLowerCase())) return false;
    locations.add(item.id.toLowerCase()); return true;
  });
}
