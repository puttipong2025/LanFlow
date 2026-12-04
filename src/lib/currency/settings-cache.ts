import { parseKipSettings } from "./settings";
import type { KipSettings } from "./payment";

const prefix = (owner: string, location: string) => `lanflow:kip-settings:${owner}:${location}:`;
export function rememberKipSettings(owner: string, location: string, value: KipSettings) {
  if (!parseKipSettings(value)) return;
  try { localStorage.setItem(prefix(owner, location) + value.revision, JSON.stringify(value)); } catch { /* Optional cache. */ }
}
export function latestKipSettings(owner: string, location: string, fallback?: KipSettings) {
  let latest = parseKipSettings(fallback) ?? undefined;
  try {
    const start = prefix(owner, location);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(start)) continue;
      let candidate: KipSettings | null;
      try { candidate = parseKipSettings(JSON.parse(localStorage.getItem(key) ?? "null")); } catch { continue; }
      if (candidate && key === start + candidate.revision && (!latest || candidate.revision > latest.revision)) latest = candidate;
    }
  } catch { /* Retain validated bootstrap fallback. */ }
  return latest;
}
export function clearKipSettingsCache(owner: string) {
  try {
    const start = `lanflow:kip-settings:${owner}:`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(start)) localStorage.removeItem(key);
    }
  } catch { /* Optional cache. */ }
}
