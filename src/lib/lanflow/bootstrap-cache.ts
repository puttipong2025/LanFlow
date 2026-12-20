import type { Location, Profile } from "@/types";
import { bootstrapCacheKey, invalidateBootstrapSnapshot, readBootstrapCacheGeneration } from "@/lib/lanflow/bootstrap-snapshot";
import { profileAccessKey } from "@/lib/permissions";
import { DEFAULT_PURCHASE_UI, parsePurchaseUi } from "@/lib/lanflow/purchase-ui";
import { rememberPurchaseUi, latestPurchaseUi, clearPurchaseUiCache } from "@/lib/lanflow/purchase-ui-cache";
import { rememberKipSettings, latestKipSettings, clearKipSettingsCache } from "@/lib/currency/settings-cache";
import { rememberFscSettings, latestFscSettings, clearFscSettingsCache } from "@/lib/rubber-bills/fsc-settings";
import {
  BRANCH_CONFIRMATION_DEFAULT_MINUTES,
  validBranchConfirmationMinutes,
} from "@/lib/lanflow/branch-create-guard";
import {
  resolveRubberWeightAlertConfig,
  type RubberWeightAlertConfig,
} from "@/lib/lanflow/rubber-weight-alert";

type BootstrapCacheData = {
  locations: Location[];
  profile: Profile;
  selectedLocationId: string;
  confirmationMinutes: number;
  rubberWeightAlertConfig: RubberWeightAlertConfig;
};

export { invalidateBootstrapSnapshot, readBootstrapCacheGeneration } from "@/lib/lanflow/bootstrap-snapshot";

function lastLocationPreferenceKey(userId: string) {
  return `lanflow:last-location:${userId}`;
}

export function writeLastLocationPreference(userId: string, locationId: string) {
  if (!userId || !locationId) return;
  try {
    localStorage.setItem(lastLocationPreferenceKey(userId), locationId);
  } catch { /* skip */ }
}

export function readLastLocationPreference(userId: string) {
  if (!userId) return null;
  try {
    return localStorage.getItem(lastLocationPreferenceKey(userId));
  } catch {
    return null;
  }
}

export function resolveSelectedLocationId(
  locations: Array<Pick<Location, "id" | "active">>,
  allowedLocationIds: string[],
  preferredLocationId: string | null,
  primaryLocationId: string | null = null,
) {
  const allowed = new Set(allowedLocationIds);
  const accessibleLocations = locations.filter(
    (location) => location.active && allowed.has(location.id)
  );
  const preferredLocation = accessibleLocations.find(
    (location) => location.id === preferredLocationId
  );
  const primaryLocation = accessibleLocations.find(
    (location) => location.id === primaryLocationId
  );
  return preferredLocation?.id ?? primaryLocation?.id ?? accessibleLocations[0]?.id ?? "";
}

export function writeBootstrapCache(userId: string, data: BootstrapCacheData, generation: string | null = null) {
  try {
    if (generation !== readBootstrapCacheGeneration(userId)) return;
    for (const location of data.locations) {
      if (location.purchaseUi) rememberPurchaseUi(userId, location.id, location.purchaseUi);
      if (location.kipSettings) rememberKipSettings(userId, location.id, location.kipSettings);
      if (location.fscSettings) rememberFscSettings(userId, location.id, location.fscSettings);
    }
    localStorage.setItem(bootstrapCacheKey(userId), JSON.stringify({ ...data, generation }));
  } catch { /* skip */ }
}

export function readBootstrapCache(userId: string, expectedAccess?: string | null): BootstrapCacheData | null {
  try {
    const raw = localStorage.getItem(bootstrapCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if ((parsed?.generation ?? null) !== readBootstrapCacheGeneration(userId)) return null;
    
    // Strict validation
    if (!parsed.profile || parsed.profile.id !== userId) return null;
    if (expectedAccess && profileAccessKey(parsed.profile) !== expectedAccess) return null;
    if (!Array.isArray(parsed.locations) || parsed.locations.length === 0) return null;
    
    // Only keep locations the user has access to
    const allowedLocations = parsed.locations.filter(
      (l: any) => l.active === true && parsed.profile.locationIds.includes(l.id)
    );
    if (allowedLocations.length === 0) return null;

    // Fallback selectedLocationId if invalid
    const validSelected = allowedLocations.some((l: any) => l.id === parsed.selectedLocationId);

    return {
      locations: allowedLocations.map((location: Location) => {
        const latest = latestPurchaseUi(userId, location.id, parsePurchaseUi(location.purchaseUi) ?? DEFAULT_PURCHASE_UI);
        const kipSettings = latestKipSettings(userId, location.id, location.kipSettings);
        const merged = location.purchaseUi === undefined && latest === DEFAULT_PURCHASE_UI ? location : { ...location, purchaseUi: latest };
        const fscSettings = latestFscSettings(userId, location.id, location.fscSettings);
        return { ...merged, ...(kipSettings ? { kipSettings } : {}), ...(location.fscSettings || fscSettings.revision > 0 ? { fscSettings } : {}) };
      }),
      profile: parsed.profile,
      selectedLocationId: validSelected ? parsed.selectedLocationId : allowedLocations[0].id,
      confirmationMinutes: validBranchConfirmationMinutes(parsed.confirmationMinutes)
        ? parsed.confirmationMinutes
        : BRANCH_CONFIRMATION_DEFAULT_MINUTES,
      rubberWeightAlertConfig: resolveRubberWeightAlertConfig(
        parsed.rubberWeightAlertConfig,
      ),
    };
  } catch {
    return null;
  }
}

export function clearBusinessBootstrapCache(userId: string) {
  if (!userId) return;
  clearPurchaseUiCache(userId);
  clearKipSettingsCache(userId);
  clearFscSettingsCache(userId);
  invalidateBootstrapSnapshot(userId);
  try {
    localStorage.removeItem(lastLocationPreferenceKey(userId));
  } catch { /* skip */ }
}

export function updateBootstrapProfileName(userId: string, name: string) {
  const generation = readBootstrapCacheGeneration(userId);
  const cached = readBootstrapCache(userId);
  if (cached) writeBootstrapCache(userId, { ...cached, profile: { ...cached.profile, name } }, generation);
}
