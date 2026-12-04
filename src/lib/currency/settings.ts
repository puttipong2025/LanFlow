import type { KipSettings } from "./payment";
export function parseKipSettings(value: unknown): KipSettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as KipSettings;
  return typeof v.visible === "boolean" && Number.isFinite(v.rate) && v.rate >= 0 && v.rate <= 999999
    && (!v.visible || v.rate > 0) && Number(v.rate.toFixed(4)) === v.rate
    && Number.isInteger(v.revision) && v.revision >= 0 && v.revision <= 2147483647 ? { visible: v.visible, rate: v.rate, revision: v.revision } : null;
}
export function locationKipSettings(row: Record<string, unknown>): KipSettings {
  return { visible: row.show_kip_ui === true, rate: Number(row.kip_exchange_rate ?? 0), revision: Number(row.kip_ui_revision ?? 0) };
}
