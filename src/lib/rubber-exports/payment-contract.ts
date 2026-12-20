import type { RubberExportPaymentDetail, RubberExportPaymentWorkspace } from "@/types/rubber-export-payment";
import { isJsonObject as record, isUuidV1ToV8 as id, isIsoTimestamp as date, isPostgresInteger } from "@/lib/validation/primitives";

const money = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const revision = (value: unknown): value is number => isPostgresInteger(value) && value > 0;

export function isRubberExportPaymentWorkspace(value: unknown, locationId: string, page = 1): value is RubberExportPaymentWorkspace {
  return record(value) && typeof value.total === "number" && Number.isSafeInteger(value.total) && value.total >= 0 && typeof value.canApprove === "boolean"
    && Array.isArray(value.rows) && value.rows.length === Math.min(20, Math.max(0, value.total - (page - 1) * 20))
    && new Set(value.rows.map(row => record(row) ? row.export_id : null)).size === value.rows.length
    && value.rows.every(row => record(row) && id(row.export_id) && row.location_id === locationId
      && typeof row.export_no === "string" && money(row.work_total) && row.work_total > 0 && revision(row.revision) && date(row.pending_at))
    && Array.isArray(value.requests) && value.requests.every(row => record(row) && id(row.id) && id(row.export_id)
      && row.location_id === locationId && typeof row.export_no === "string" && money(row.amount) && revision(row.payment_revision)
      && typeof row.requested_by_name === "string" && date(row.created_at));
}
export function isRubberExportPaymentDetail(value: unknown, exportId: string): value is RubberExportPaymentDetail {
  return record(value) && value.id === exportId && id(value.locationId) && typeof value.locationName === "string"
    && typeof value.exportNo === "string" && money(value.workTotal) && value.workTotal > 0
    && money(value.otherOperatingCost) && (value.workRate === null || money(value.workRate))
    && (value.paymentStatus === "legacy" ? value.revision === 0 : revision(value.revision))
    && (value.paymentStatus === "pending" || value.paymentStatus === "paid" || value.paymentStatus === "legacy")
    && (value.paymentStatus === "paid" ? date(value.paidAt) && typeof value.paidByName === "string" : value.paidAt === null && value.paidByName === null)
    && (value.cancelRequestId === null || id(value.cancelRequestId)) && (value.reportLockNo === null || typeof value.reportLockNo === "string")
    && Array.isArray(value.items) && value.items.every(row => record(row) && id(row.id) && typeof row.billNo === "string"
      && typeof row.customerName === "string" && money(row.netWeight) && money(row.rubberValueAmount));
}
export function isRubberExportPaymentResult(value: unknown, expectedId: string, operation: string, expectedRevision?: unknown): boolean {
  if (!record(value) || !id(value.id) || !id(expectedId) || value.id.toLowerCase() !== expectedId.toLowerCase()) return false;
  if (operation === "approved" || operation === "rejected") return value.status === operation;
  if (!revision(expectedRevision) || !revision(value.revision)) return false;
  if (operation === "pay") return value.status === "paid" && value.revision === expectedRevision + 1;
  if (operation !== "cancel") return false;
  if (value.status === "pending_approval") return value.revision === expectedRevision && id(value.requestId);
  return value.status === "pending" && value.revision === expectedRevision + 1;
}
