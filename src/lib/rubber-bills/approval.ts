import type { EffectiveRubberApprovalSettings } from "@/types";
import { bangkokDateString } from "@/lib/bangkok-date";
import { isUuid } from "@/lib/validation/primitives";
import type { PurchaseProduct } from "@/lib/purchase-product";

export function approvalReadSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
}

export function isPendingRubberApprovalIdentity(row: Record<string, unknown>): boolean {
  if (row.approval_pending !== true || !isUuid(row.approval_request_id)) return false;
  if (row.row_kind === "approval_create") {
    return row.approval_request_id === row.id && row.approval_operation === "create" && row.revision_no === 0;
  }
  return row.row_kind === "bill" && (row.approval_operation === "update" || row.approval_operation === "delete");
}

const CACHE_PREFIX = "lanflow:rubber-bill-approval-settings:v4:";

export type CachedRubberBillApprovalSettings = EffectiveRubberApprovalSettings & {
  cachedAt: string;
};

function browserStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function cacheKey(locationId: string, product: PurchaseProduct = "rubber") {
  return `${CACHE_PREFIX}${locationId}${product === "rubber" ? "" : `:${product}`}`;
}

export function assertOfflineRubberBillPriceAllowed(
  prices: number[],
  billDate: string,
  settings: Pick<
    EffectiveRubberApprovalSettings,
    "effectivePriceCap" | "nonCurrentDateRequiresApproval"
  > | null,
  isOnline: boolean,
  exactFscPrice = false,
) {
  if (isOnline) return;
  if (!settings) {
    throw new Error("เครื่องนี้ยังไม่เคยโหลดกติกาอนุมัติ กรุณาออนไลน์ก่อนสร้างบิล");
  }
  const isNonCurrentDate = billDate !== bangkokDateString();
  if (isNonCurrentDate && settings.nonCurrentDateRequiresApproval) {
    throw new Error("บิลต่างจากวันปัจจุบัน ต้องออนไลน์เพื่อส่งคำขออนุมัติ");
  }
  if (!exactFscPrice && prices.some((price) => price > settings.effectivePriceCap)) {
    throw new Error("ราคาบิลสูงกว่าราคาสูงสุดที่กำหนด ต้องออนไลน์เพื่อส่งคำขออนุมัติ");
  }
}

export function saveRubberBillApprovalSettingsCache(
  settings: EffectiveRubberApprovalSettings,
  cachedAt = new Date(),
  storage = browserStorage(),
  product: PurchaseProduct = "rubber",
) {
  if (!storage) return;
  const cache: CachedRubberBillApprovalSettings = {
    ...settings,
    cachedAt: cachedAt.toISOString(),
  };
  try {
    storage.setItem(cacheKey(settings.locationId, product), JSON.stringify(cache));
  } catch {
    // Browser storage is an optional offline optimization.
  }
}

export function loadRubberBillApprovalSettingsCache(
  locationId: string,
  storage = browserStorage(),
  product: PurchaseProduct = "rubber",
): CachedRubberBillApprovalSettings | null {
  if (!storage || !locationId) return null;
  try {
    const parsed = JSON.parse(storage.getItem(cacheKey(locationId, product)) ?? "null") as Partial<CachedRubberBillApprovalSettings> | null;
    if (!parsed) return null;
    const hasValidCachedAt = typeof parsed.cachedAt === "string" && Number.isFinite(Date.parse(parsed.cachedAt));
    if (!hasValidCachedAt || !isRubberBillApprovalSettings(parsed, locationId)) return null;
    return parsed as CachedRubberBillApprovalSettings;
  } catch {
    return null;
  }
}

export function isRubberBillApprovalSettings(
  value: unknown,
  locationId: string,
): value is EffectiveRubberApprovalSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const parsed = value as Partial<EffectiveRubberApprovalSettings>;
  const hasValidPrice = [parsed.centralPrice, parsed.priceAllowance, parsed.effectivePriceCap]
    .every((price) => typeof price === "number" && Number.isFinite(price) && price >= 0);
  const hasValidSource = (parsed.ruleSource === "ungrouped" && parsed.groupId === null)
    || (parsed.ruleSource === "group" && typeof parsed.groupId === "string" && parsed.groupId.length > 0);
  return typeof parsed.locationId === "string" && parsed.locationId === locationId
    && typeof parsed.nonCurrentDateRequiresApproval === "boolean"
    && hasValidSource
    && Number.isSafeInteger(parsed.editWindowMinutes) && (parsed.editWindowMinutes as number) >= 0
    && Number.isSafeInteger(parsed.priceRuleRevision) && (parsed.priceRuleRevision as number) > 0
    && hasValidPrice && (parsed.centralPrice as number) > 0
    && Math.round((parsed.centralPrice as number) * 100) + Math.round((parsed.priceAllowance as number) * 100)
      === Math.round((parsed.effectivePriceCap as number) * 100);
}

export function clearRubberBillApprovalSettingsCache(locationIds: string[], storage = browserStorage()) {
  if (!storage) return;
  for (const locationId of locationIds) {
    try {
      storage.removeItem(cacheKey(locationId));
      storage.removeItem(cacheKey(locationId, "cassava"));
      storage.removeItem(cacheKey(locationId, "dried_cassava"));
    } catch {
      // A successful Server mutation must not fail because local storage is unavailable.
    }
  }
}

export function clearAllRubberBillApprovalSettingsCache(storage = browserStorage()) {
  if (!storage) return;
  let keys: string[];
  try {
    keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key): key is string => key?.startsWith(CACHE_PREFIX) === true);
  } catch {
    return;
  }
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // Continue clearing any remaining cache entries when a storage shim fails selectively.
    }
  }
}
