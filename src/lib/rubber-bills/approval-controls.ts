import { isIsoTimestamp, isJsonObject, isNonNegativeNumeric12Scale2, isNonNegativePostgresInteger, isSafePositiveInteger } from "@/lib/validation/primitives";

export type RubberApprovalControls = {
  centralPrice: number; adminAllowance: number; adminPriceCap: number; editWindowMinutes: number;
  revision: number; priceRuleRevision?: number; updatedByName: string; updatedAt: string;
};
export type RubberControlKind = "adminAllowance" | "editWindowMinutes";
export function isRubberApprovalControls(value: unknown, allowUnconfigured = false): value is RubberApprovalControls {
  return isJsonObject(value) && isNonNegativeNumeric12Scale2(value.centralPrice) && (value.centralPrice > 0 || allowUnconfigured)
    && isNonNegativeNumeric12Scale2(value.adminAllowance) && isNonNegativeNumeric12Scale2(value.adminPriceCap)
    && Math.round(value.centralPrice * 100) + Math.round(value.adminAllowance * 100) === Math.round(value.adminPriceCap * 100)
    && isNonNegativePostgresInteger(value.editWindowMinutes) && isSafePositiveInteger(value.revision)
    && (value.priceRuleRevision === undefined || isSafePositiveInteger(value.priceRuleRevision))
    && typeof value.updatedByName === "string" && isIsoTimestamp(value.updatedAt);
}
