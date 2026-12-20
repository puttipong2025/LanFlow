import { GROUP_LABELS } from "@/lib/history-retention-groups";
import { isIsoTimestamp, isJsonObject as record } from "@/lib/validation/primitives";
import type { HistoryCleanupStatus } from "@/types/history-retention";

const REQUIRED_GROUPS = Object.keys(GROUP_LABELS);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validRetentionDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !value.startsWith("0000") && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function days(value: unknown) {
  return count(value) && value >= 1 && value <= 365;
}

function counts(value: unknown) {
  return record(value) && Object.values(value).every(count);
}

function nullableTimestamp(value: unknown) {
  return value === null || isIsoTimestamp(value);
}

function cleanupSummary(value: unknown) {
  return value === null || (record(value) && typeof value.id === "string" && UUID.test(value.id)
    && (value.source === "manual" || value.source === "automatic")
    && (value.status === "running" || value.status === "succeeded" || value.status === "failed")
    && days(value.retentionDays) && validRetentionDate(value.cutoffDate)
    && counts(value.deletedCounts) && counts(value.remainingCounts) && count(value.batches)
    && nullableTimestamp(value.countsAsOf) && nullableTimestamp(value.completedAt)
    && isIsoTimestamp(value.startedAt)
    && (value.hasMore === null || typeof value.hasMore === "boolean")
    && (value.errorMessage === null || typeof value.errorMessage === "string"));
}

export function validRetentionStatus(value: unknown): value is HistoryCleanupStatus & Record<string, unknown> {
  if (!record(value) || !days(value.currentDays) || !validRetentionDate(value.cutoffDate)
    || !isIsoTimestamp(value.updatedAt) || !cleanupSummary(value.lastCleanup)) return false;
  const scheduler = value.schedulerCleanup;
  return scheduler === undefined || scheduler === null || (record(scheduler)
    && isIsoTimestamp(scheduler.checkedAt) && count(scheduler.deletedCount)
    && (scheduler.errorCode === null || (typeof scheduler.errorCode === "string" && /^[A-Z0-9]{5}$/.test(scheduler.errorCode))));
}

type ExpectedWindow = { action: "preview"; days: number } | { action: "save"; days: number; cutoffDate: string };

export function validRetentionOverview(value: unknown, expected?: ExpectedWindow) {
  if (!validRetentionStatus(value) || !days(value.requestedDays)
    || (expected && value.requestedDays !== expected.days)
    || (expected?.action === "save" && value.cutoffDate !== expected.cutoffDate)
    || (expected?.action !== "preview" && value.currentDays !== value.requestedDays)
    || !(value.totalEligible === null || count(value.totalEligible)) || !Array.isArray(value.groups)
    || !(value.updatedByName === null || typeof value.updatedByName === "string")) return false;
  const keys = new Set<string>();
  let total = 0;
  let incomplete = false;
  for (const group of value.groups) {
    if (!record(group) || typeof group.key !== "string" || !group.key || keys.has(group.key)
      || !(group.eligibleCount === null || count(group.eligibleCount))) return false;
    // The count and minimum date come from the same rows strictly before the cutoff.
    if (group.eligibleCount === null || group.eligibleCount === 0) {
      if (group.oldestDate !== null) return false;
    } else if (!validRetentionDate(group.oldestDate) || group.oldestDate >= value.cutoffDate) return false;
    keys.add(group.key);
    if (group.eligibleCount === null) incomplete = true;
    else total += group.eligibleCount;
  }
  if (!REQUIRED_GROUPS.every(key => keys.has(key))) return false;
  return incomplete ? value.totalEligible === null : total === value.totalEligible;
}

export function validRetentionReceipt(value: unknown) {
  return record(value) && typeof value.runId === "string" && UUID.test(value.runId)
    && (value.status === "running" || value.status === "succeeded" || value.status === "failed");
}
