import type { DashboardSnapshot } from "@/types/dashboard";

export function isDashboardInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 10 && value <= 1440;
}

const STATUS_LABELS = {
  dirty: "ข้อมูลรออัปเดต",
  queued: "อยู่ในคิวคำนวณ",
  running: "กำลังคำนวณ",
  failed: "อัปเดตไม่สำเร็จ",
} as const;

export function dashboardStatusLabel(
  status: DashboardSnapshot["status"],
  isOverdue = false,
) {
  if (status === "ready") return null;
  return isOverdue ? "อัปเดตล่าช้า" : STATUS_LABELS[status];
}

export function dashboardPollInterval(
  data: DashboardSnapshot | undefined,
  requestedVersion: number | null,
  now = Date.now(),
): number | false {
  if (!data) return false;
  if (requestedVersion !== null && data.snapshotVersion < requestedVersion
    && (data.status !== "failed" || data.sourceVersion < requestedVersion)) return 1_000;
  if (data.status === "queued" || data.status === "running") return 5_000;
  // Failure backoff applies even when there is no previous successful summary.
  if (data.status === "failed") {
    const nextCheck = Date.parse(data.nextCheckAt ?? "");
    return Number.isFinite(nextCheck) ? Math.max(5_000, nextCheck - now) : 30_000;
  }
  if (!data.summary || !data.summary.rubberRemaining?.branchReceipts) return 5_000;
  // A ready snapshot can become dirty after a write in another session or at day rollover.
  if (data.status === "ready") return 60_000;
  const nextCheck = Date.parse(data.nextCheckAt ?? "");
  return Number.isFinite(nextCheck) ? Math.max(5_000, nextCheck - now) : 5_000;
}
