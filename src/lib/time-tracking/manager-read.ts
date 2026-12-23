import { isJsonObject } from "@/lib/validation/primitives";
import { WORKDAY_END_TIME, isIsoDate } from "./attendance-validation";

const permissionKeys = [
  "canManage", "canDecide", "canConfigure", "canEditGlobalConfig", "canManageCompensation", "canViewAudit",
];

export function isManagerPayrollRead(data: unknown) {
  if (!isJsonObject(data) || !Array.isArray(data.users)) return false;
  const ids = new Set<string>();
  for (const user of data.users) {
    if (!isJsonObject(user) || typeof user.id !== "string" || !user.id || ids.has(user.id)
      || typeof user.name !== "string"
      || (user.period_state != null && !isJsonObject(user.period_state))) return false;
    ids.add(user.id);
  }
  for (const field of ["pendingTransactions", "pendingSlips"]) {
    const rows = data[field];
    if (rows !== undefined && (!Array.isArray(rows)
      || !rows.every(row => isJsonObject(row) && typeof row.profile_id === "string"))) return false;
  }
  for (const field of ["paymentLocations", "admins"]) {
    const rows = data[field];
    if (rows !== undefined && (!Array.isArray(rows)
      || !rows.every(row => isJsonObject(row) && typeof row.id === "string" && typeof row.name === "string"))) return false;
  }
  const permissions = data.permissions;
  if (permissions !== undefined && (!isJsonObject(permissions)
    || permissionKeys.some(key => permissions[key] !== undefined && typeof permissions[key] !== "boolean"))) return false;
  const settings = data.settings;
  return settings === undefined || (isJsonObject(settings)
    && typeof settings.workdayEndTime === "string" && WORKDAY_END_TIME.test(settings.workdayEndTime)
    && (settings.pendingWorkdayEndTime == null || (typeof settings.pendingWorkdayEndTime === "string"
      && WORKDAY_END_TIME.test(settings.pendingWorkdayEndTime)))
    && (settings.pendingEffectiveDate == null || isIsoDate(settings.pendingEffectiveDate)));
}
