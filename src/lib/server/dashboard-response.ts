import { NextResponse } from "next/server";
import { isDashboardInterval } from "@/lib/dashboard-freshness";
import { isIsoTimestamp, isJsonObject, isPostgresText, isUuid } from "@/lib/validation/primitives";
import type { DashboardManagerConfig, DashboardMoneyHistory, DashboardMoneyHistoryAction, DashboardOverview, DashboardSnapshot } from "@/types/dashboard";

export const DASHBOARD_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export function dashboardAccessDenied(error: { code: string; message: string }) {
  return error.code === "42501" || (error.code === "P0001" && error.message === "Location access denied");
}

export function dashboardForbidden() {
  return NextResponse.json({ error: "ไม่มีสิทธิ์เข้าถึงสาขา" }, { status: 403, headers: DASHBOARD_HEADERS });
}

export function dashboardUnavailable(message: string) {
  return NextResponse.json({ error: message }, { status: 503,
    headers: { ...DASHBOARD_HEADERS, "Retry-After": "3" } });
}

export function dashboardThreshold(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    && value <= 999_999_999_999.99 && Number(value.toFixed(2)) === value;
}

const nullableText = (value: unknown) => value === null || typeof value === "string";
const nullableDate = (value: unknown): value is string | null => value === null || isIsoTimestamp(value);
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);

type RawHistory = Omit<DashboardMoneyHistory, "nextCursor"> & {
  nextCursor: { at: string; id: string } | null;
};

function historyDate(value: unknown): value is string {
  return typeof value === "string" && isIsoTimestamp(`${value}T00:00:00Z`);
}

function moneyRow(value: unknown) {
  return isJsonObject(value) && isIsoTimestamp(value.occurredAt)
    && (value.direction === "income" || value.direction === "expense")
    && finite(value.amount)
    && ["id", "kind", "number", "title"].every(key => typeof value[key] === "string");
}

function historyRow(value: unknown): value is DashboardMoneyHistory["rows"][number] {
  return isJsonObject(value) && moneyRow(value) && isUuid(value.id)
    && (value.action === "create" || value.action === "update" || value.action === "delete")
    && Number(value.amount) >= 0 && typeof value.sourceType === "string" && typeof value.actorName === "string";
}

export function validDashboardMoneyHistory(
  value: unknown,
  date: string | null,
  action: DashboardMoneyHistoryAction,
  page: number | null,
): value is RawHistory {
  if (!isJsonObject(value) || !historyDate(value.selectedDate) || !historyDate(value.availableFrom)
    || !historyDate(value.availableTo) || !integer(value.retentionDays) || value.retentionDays === 0
    || (date !== null && value.selectedDate !== date)
    || value.selectedDate < value.availableFrom || value.selectedDate > value.availableTo
    || !nullableDate(value.latestAt) || !Array.isArray(value.rows) || value.rows.length > 10 || !value.rows.every(historyRow)) return false;
  const { counts, nextCursor, rows } = value;
  if (!isJsonObject(counts) || !integer(counts.all) || !integer(counts.create) || !integer(counts.update) || !integer(counts.delete)
    || counts.all !== counts.create + counts.update + counts.delete) return false;

  const startOfDay = Date.parse(`${value.selectedDate}T00:00:00+07:00`);
  const endOfDay = startOfDay + 86_400_000;
  const inSelectedDay = (timestamp: string) => {
    const time = Date.parse(timestamp);
    return time >= startOfDay && time < endOfDay;
  };
  if (value.latestAt === null ? counts.all !== 0 : !inSelectedDay(value.latestAt)) return false;

  const remaining = { create: counts.create, update: counts.update, delete: counts.delete };
  if (page !== null) {
    const total = action === "all" ? counts.all : remaining[action];
    const expectedRows = Math.min(10, Math.max(0, total - (page - 1) * 10));
    if (rows.length !== expectedRows) return false;
  }
  const ids = new Set<string>();
  for (const row of rows) {
    const id = row.id.toLowerCase();
    if (!inSelectedDay(row.occurredAt) || ids.has(id) || (action !== "all" && row.action !== action)
      || remaining[row.action] === 0) return false;
    ids.add(id);
    remaining[row.action]--;
  }
  const last = rows.at(-1);
  return nextCursor === null || (last !== undefined && isJsonObject(nextCursor)
    && nextCursor.at === last.occurredAt && nextCursor.id === last.id);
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

function trends(value: Record<string, unknown>) {
  if (!numbers(value.purchase7Days, ["paidTotal", "dailyAverage", "netWeight"])
    || !isJsonObject(value.purchase7Days)
    || !(value.purchase7Days.averageCostPerKg === null || finite(value.purchase7Days.averageCostPerKg))
    || !finite(value.rubberInventoryWeight) || !isJsonObject(value.waterLoss7Days)
    || !integer(value.waterLoss7Days.exportCount) || !finite(value.waterLoss7Days.weight)
    || !(value.waterLoss7Days.percent === null || finite(value.waterLoss7Days.percent))) return false;
  return true;
}

function productSummary(value: unknown) {
  return isJsonObject(value) && rubber(value.purchaseToday, true) && remaining(value.rubberRemaining) && trends(value);
}

function stock(value: unknown) {
  return isJsonObject(value) && integer(value.inStockCount) && integer(value.outOfStockCount)
    && Array.isArray(value.items) && value.items.every(item => isJsonObject(item)
      && isUuid(item.productId) && typeof item.name === "string" && typeof item.unit === "string" && finite(item.balance));
}

function overviewKey(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && isPostgresText(value) && !value.includes("|");
}

export function decodeDashboardCursor(cursor: string | null, kind: "overview" | "history") {
  if (cursor === null) return { at: null, key: null };
  const decoded = Buffer.from(cursor, "base64").toString("utf8");
  // Buffer ignores invalid base64 characters. Only accept cursors that round-trip.
  if (Buffer.from(decoded).toString("base64") !== cursor) return null;
  const parts = decoded.split("|");
  const [at, key] = parts;
  if (parts.length !== 2 || !isIsoTimestamp(at) || !(kind === "overview" ? overviewKey(key) : isUuid(key))) return null;
  return { at, key };
}

type RawOverview = Omit<DashboardOverview, "nextCursor"> & { nextCursor: { at: string; key: string } | null };

export function validDashboardOverview(value: unknown): value is RawOverview {
  if (!isJsonObject(value) || !isJsonObject(value.summary)) return false;
  const { summary, rows, nextCursor } = value;
  return isJsonObject(summary.purchaseToday) && integer(summary.purchaseToday.billCount)
    && numbers(summary.purchaseToday, ["netWeight", "paidTotal"]) && trends(summary) && stock(summary.stock)
    && numbers(summary, ["netCashFlow", "operatingExpenseAccumulated"])
    && Array.isArray(rows) && rows.length <= 10 && rows.every(row => isJsonObject(row) && moneyRow(row)
      && typeof row.createdByName === "string")
    && (nextCursor === null || (isJsonObject(nextCursor) && isIsoTimestamp(nextCursor.at) && overviewKey(nextCursor.key)));
}

function summary(value: unknown) {
  if (!isJsonObject(value) || !productSummary(value)
    || !numbers(value, ["netCashFlow", "operatingExpenseAccumulated", "payablePurchaseAccumulated"])
    || !(value.operatingBurdenPercent === null || finite(value.operatingBurdenPercent))
    || !numbers(value.cashToday, ["income", "expense", "net"])
    || !stock(value.stock)) return false;
  if ((value.netCashFlowKip !== undefined || value.cashTodayKip !== undefined)
    && (!finite(value.netCashFlowKip) || !numbers(value.cashTodayKip, ["income", "expense", "net"]))) return false;
  return ["cassava", "dried_cassava"].every(key => value[key] === undefined || productSummary(value[key]));
}

export function validDashboardSnapshot(value: unknown): value is DashboardSnapshot {
  return isJsonObject(value) && typeof value.status === "string"
    && ["dirty", "queued", "running", "ready", "failed"].includes(value.status)
    && integer(value.sourceVersion) && value.sourceVersion > 0 && integer(value.snapshotVersion)
    && value.snapshotVersion <= value.sourceVersion
    && (value.summary === null || summary(value.summary))
    && nullableDate(value.calculatedAt) && nullableDate(value.manualRequestedAt) && nullableText(value.lastError)
    && (value.summary === null) === (value.calculatedAt === null)
    && (value.status !== "ready" || (value.summary !== null && value.snapshotVersion === value.sourceVersion && !value.isOverdue))
    && (value.isOverdue === undefined || typeof value.isOverdue === "boolean")
    && (value.nextCheckAt === undefined || nullableDate(value.nextCheckAt));
}

export function validDashboardSettings(value: unknown, expectedMinutes?: number) {
  return isJsonObject(value) && isDashboardInterval(value.intervalMinutes)
    && (expectedMinutes === undefined || value.intervalMinutes === expectedMinutes)
    && isIsoTimestamp(value.updatedAt) && nullableText(value.updatedByName);
}

export function validDashboardThresholds(value: unknown, locationId: string): value is DashboardManagerConfig["thresholds"] {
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
