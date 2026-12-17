import { parseFscNotice, type FscNotice, type RubberBillMode } from "./fsc-purchase";
export type FscSettings = { enabled: boolean; revision: number; mode?: RubberBillMode; rate?: number; notice?: FscNotice };
export function parseFscSettings(value: unknown): FscSettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as FscSettings;
  if (typeof v.enabled !== "boolean" || !Number.isInteger(v.revision) || v.revision < 0 || v.revision > 2147483647) return null;
  if (v.mode !== undefined && !["legacy", "normal", "choice"].includes(v.mode)) return null;
  if (v.rate !== undefined && (!Number.isFinite(v.rate) || v.rate < 0 || v.rate > 9999 || Math.round(v.rate * 100) / 100 !== v.rate)) return null;
  const notice = v.notice === undefined ? undefined : parseFscNotice(v.notice);
  if (notice === null) return null;
  return { enabled: v.enabled, revision: v.revision, ...(v.mode === undefined ? {} : { mode: v.mode }),
    ...(v.rate === undefined ? {} : { rate: v.rate }), ...(notice === undefined ? {} : { notice }) };
}
export function locationFscSettings(row: Record<string, unknown>): FscSettings {
  return parseFscSettings({ enabled: row.show_fsc_coupon ?? false, revision: row.fsc_coupon_revision ?? 0,
    mode: row.rubber_bill_mode, rate: row.fsc_rate == null ? undefined : Number(row.fsc_rate), notice: row.fsc_notice ?? undefined }) ?? { enabled: false, revision: 0 };
}
const prefix = (owner: string, location: string) => `lanflow:fsc-coupon:${owner}:${location}:`;
export function rememberFscSettings(owner: string, location: string, value: FscSettings) {
  const parsed = parseFscSettings(value);
  if (!owner || !location || !parsed) return;
  try {
    const cached = latestFscSettings(owner, location);
    const current = cached.revision > parsed.revision ? cached : parsed;
    const start = prefix(owner, location);
    const pruneBefore = (revision: number) => {
      const obsolete: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(start)) continue;
        const suffix = key.slice(start.length);
        if (/^(0|[1-9]\d*)$/.test(suffix) && Number(suffix) < revision) obsolete.push(key);
      }
      for (const key of obsolete) localStorage.removeItem(key);
    };
    // Free old history first, retaining the last valid snapshot if the write fails.
    pruneBefore(cached.revision);
    localStorage.setItem(start + current.revision, JSON.stringify(current));
    pruneBefore(current.revision);
  } catch { /* Optional cache. */ }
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
