import type { Location } from "@/types";
import type { PurchaseProduct } from "@/lib/purchase-product";
import type { Tab } from "@/components/lanflow/tabs";
import type { BranchThresholdCheck } from "./branch-threshold-alert";

export type PurchaseUi = { rubber: boolean; cassava: boolean; dried_cassava?: boolean; revision: number };
export const DEFAULT_PURCHASE_UI: PurchaseUi = { rubber: true, cassava: true, dried_cassava: false, revision: 0 };
export type PurchaseUiSource = { locationId: string; tab: Tab } | null;

export function canMountPurchaseTab(tab: Tab, location: Location, source: PurchaseUiSource) {
  return showsPurchaseTab(tab, location) || source?.locationId === location.id && source.tab === tab;
}

export function visibleApprovalCount(data: { rubber: number; cassava: number; dried_cassava?: number; byLocation?: Record<string, { rubber: number; cassava: number; dried_cassava?: number }> } | undefined,
  locations: Location[], product: PurchaseProduct, canInspect = false): number | undefined {
  if (!data) return undefined;
  if (canInspect || locations.every(l => showsPurchaseProduct(l, product))) return data[product];
  if (!data.byLocation) return undefined;
  return locations.filter(l => showsPurchaseProduct(l, product)).reduce((sum, l) => sum + (data.byLocation?.[l.id]?.[product] ?? 0), 0);
}

export function parsePurchaseUi(value: unknown): PurchaseUi | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return typeof row.rubber === "boolean" && typeof row.cassava === "boolean"
    && (row.dried_cassava === undefined || typeof row.dried_cassava === "boolean")
    && typeof row.revision === "number" && Number.isInteger(row.revision) && row.revision >= 0 && row.revision <= 2_147_483_647
    ? { rubber: row.rubber, cassava: row.cassava, ...(row.dried_cassava === undefined ? {} : { dried_cassava: row.dried_cassava as boolean }), revision: row.revision } : null;
}

export function locationPurchaseUi(row: Record<string, unknown>): PurchaseUi {
  const value = parsePurchaseUi({ rubber: row.show_rubber_ui, cassava: row.show_cassava_ui, dried_cassava: row.show_dried_cassava_ui, revision: row.purchase_ui_revision });
  if (value) return value;
  if (row.show_rubber_ui === undefined && row.show_cassava_ui === undefined && row.purchase_ui_revision === undefined) return { ...DEFAULT_PURCHASE_UI };
  throw new Error("ข้อมูลการแสดงสินค้าไม่ถูกต้อง");
}

export function showsPurchaseProduct(location: Pick<Location, "purchaseUi"> | undefined, product: PurchaseProduct) {
  return (location?.purchaseUi ?? DEFAULT_PURCHASE_UI)[product] === true;
}

// Inspection is a display policy. Operational tab visibility and API permissions stay unchanged.
export function canInspectPurchaseProduct(location: Pick<Location, "purchaseUi"> | undefined, product: PurchaseProduct, canManageSystem: boolean) {
  return canManageSystem || showsPurchaseProduct(location, product);
}

export function tabPurchaseProduct(tab: Tab): PurchaseProduct | null {
  return tab === "rubber" || tab === "rubber-export" ? "rubber"
    : tab === "cassava" || tab === "cassava-export" ? "cassava"
    : tab === "dried-cassava" || tab === "dried-cassava-export" ? "dried_cassava" : null;
}

export function showsPurchaseTab(tab: Tab, location: Pick<Location, "purchaseUi"> | undefined) {
  const product = tabPurchaseProduct(tab);
  return !product || showsPurchaseProduct(location, product);
}

export function visiblePurchaseBadges<T extends Partial<Record<Tab, number>>>(counts: T, location: Location | undefined, canInspect = false): T {
  if (canInspect) return counts;
  return Object.fromEntries(Object.entries(counts).filter(([tab]) => showsPurchaseTab(tab as Tab, location))) as T;
}

export type ThresholdAlertView = BranchThresholdCheck & {
  visibleProducts?: PurchaseProduct[];
  hiddenProducts?: Record<string, { rubber: boolean; cassava: boolean; dried_cassava?: boolean }>;
};

export function visibleThresholdAlert(alert: BranchThresholdCheck | null, locations: Location[], options: { manual?: boolean; canInspect?: boolean } = {}): ThresholdAlertView | null {
  if (!alert) return null;
  const scope = locations.filter(l => l.active !== false);
  const inspecting = options.manual === true && options.canInspect === true;
  const byId = new Map(scope.map(l => [l.id, l]));
  const visible = (item: { kind: string; locationId: string }) => !["weight", "cassava_weight", "dried_cassava_weight"].includes(item.kind)
    || byId.has(item.locationId) && canInspectPurchaseProduct(byId.get(item.locationId), item.kind === "weight" ? "rubber" : item.kind === "cassava_weight" ? "cassava" : "dried_cassava", inspecting);
  const candidates = alert.candidates.filter(visible), unavailable = alert.unavailable.filter(visible);
  if (!options.manual && alert.candidates.length + alert.unavailable.length > 0 && candidates.length + unavailable.length === 0) return null;
  return { ...alert, candidates, unavailable,
    visibleProducts: (["rubber", "cassava", "dried_cassava"] as const).filter(product => scope.some(l => canInspectPurchaseProduct(l, product, inspecting))),
    hiddenProducts: Object.fromEntries(scope.map(l => [l.id, { rubber: !showsPurchaseProduct(l, "rubber"), cassava: !showsPurchaseProduct(l, "cassava"), dried_cassava: !showsPurchaseProduct(l, "dried_cassava") }])),
  };
}
