import { parsePurchaseUi, type PurchaseUi } from "@/lib/lanflow/purchase-ui";

function prefix(owner: string, locationId: string) {
  return `lanflow:purchase-ui:${owner}:${locationId}:`;
}

// Legacy tabs may overwrite a revision without the dried field. Keep a copy
// under a key they never write, alongside the legacy-compatible receipt.
export function rememberPurchaseUi(owner: string, locationId: string, value: PurchaseUi) {
  if (!owner || !locationId || !parsePurchaseUi(value)) return;
  try {
    const start = prefix(owner, locationId), serialized = JSON.stringify(value);
    localStorage.setItem(start + value.revision, serialized);
    if (value.dried_cassava !== undefined) localStorage.setItem(start + "dried_cassava:" + value.revision, serialized);
  } catch { /* cache is optional */ }
}

export function latestPurchaseUi(owner: string, locationId: string, fallback: PurchaseUi): PurchaseUi {
  let latest = fallback;
  let dried = fallback.dried_cassava;
  let driedRevision = dried === undefined ? -1 : fallback.revision;
  try {
    const start = prefix(owner, locationId);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(start)) continue;
      let candidate: PurchaseUi | null;
      try { candidate = parsePurchaseUi(JSON.parse(localStorage.getItem(key) ?? "null")); }
      catch { continue; }
      if (!candidate || (key !== start + candidate.revision && key !== start + "dried_cassava:" + candidate.revision)) continue;
      if (key === start + candidate.revision && candidate.revision > latest.revision) latest = candidate;
      if (candidate.dried_cassava !== undefined && candidate.revision > driedRevision) {
        dried = candidate.dried_cassava; driedRevision = candidate.revision;
      }
    }
  } catch { /* retain the validated bootstrap fallback */ }
  // Legacy clients may save newer rubber/head flags but cannot change dried.
  return driedRevision >= 0 && dried !== latest.dried_cassava && (dried || latest.dried_cassava !== undefined)
    ? { ...latest, dried_cassava: dried } : latest;
}

export function clearPurchaseUiCache(owner: string) {
  try {
    const start = `lanflow:purchase-ui:${owner}:`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(start)) localStorage.removeItem(key);
    }
  } catch { /* cache is optional */ }
}
