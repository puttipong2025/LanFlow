export type FscSettings = { enabled: boolean; revision: number };
export function parseFscSettings(value: unknown): FscSettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as FscSettings;
  return typeof v.enabled === "boolean" && Number.isInteger(v.revision) && v.revision >= 0 && v.revision <= 2147483647
    ? { enabled: v.enabled, revision: v.revision } : null;
}
export function locationFscSettings(row: Record<string, unknown>): FscSettings {
  return parseFscSettings({ enabled: row.show_fsc_coupon ?? false, revision: row.fsc_coupon_revision ?? 0 }) ?? { enabled: false, revision: 0 };
}
const prefix = (owner: string, location: string) => `lanflow:fsc-coupon:${owner}:${location}:`;
export function rememberFscSettings(owner: string, location: string, value: FscSettings) {
  if (!owner || !location || !parseFscSettings(value)) return;
  try { localStorage.setItem(prefix(owner, location) + value.revision, JSON.stringify(value)); } catch { /* Optional cache. */ }
}
export function latestFscSettings(owner: string, location: string, fallback?: FscSettings): FscSettings {
  let latest = parseFscSettings(fallback) ?? { enabled: false, revision: 0 };
  try {
    const start = prefix(owner, location);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(start)) continue;
      let candidate: FscSettings | null;
      try { candidate = parseFscSettings(JSON.parse(localStorage.getItem(key) ?? "null")); } catch { continue; }
      if (candidate && key === start + candidate.revision && candidate.revision > latest.revision) latest = candidate;
    }
  } catch { /* Retain bootstrap settings when storage is unavailable. */ }
  return latest;
}
export function clearFscSettingsCache(owner: string) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(`lanflow:fsc-coupon:${owner}:`)) localStorage.removeItem(key);
    }
  } catch { /* Optional cache. */ }
}
