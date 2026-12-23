import { isIsoTimestamp, isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";

export type PayrollAuditLog = {
  id: string;
  admin_id: string;
  created_at: string;
  action: string;
  comment: string | null;
  old_data?: unknown;
  new_data?: unknown;
};

export function isPayrollAuditHistory(value: unknown, adminId?: string | null): value is PayrollAuditLog[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const row of value) {
    if (!isJsonObject(row) || !isUuid(row.id) || !isIsoTimestamp(row.created_at)
      || !(adminId == null ? isUuid(row.admin_id) : sameUuid(row.admin_id, adminId))
      || typeof row.action !== "string" || !row.action.trim()
      || (row.comment !== null && typeof row.comment !== "string")) return false;
    const id = row.id.toLowerCase();
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}
