import { isUuid } from "@/lib/validation/primitives";
import { parsePurchaseUi, type PurchaseUi } from "@/lib/lanflow/purchase-ui";
import { parseKipSettings } from "@/lib/currency/settings";
import { parseFscSettings, type FscSettings } from "@/lib/rubber-bills/fsc-settings";
import type { KipSettings } from "@/lib/currency/payment";

export type BranchSettings = { purchaseUi: PurchaseUi; kipSettings: KipSettings; fscSettings: FscSettings };
type SettingsBranch = BranchSettings & { id: string; name: string; code: string; active: boolean; groupId: string | null };
export type BranchSettingsGroup = { id: string; number: number; revision: number; locationIds: string[]; settings: BranchSettings };
export const UNGROUPED_SETTINGS_ID = "00000000-0000-4000-8000-000000000000";
export type BranchSettingsState = { groups: BranchSettingsGroup[]; locations: SettingsBranch[]; ungrouped: { revision: number; settings: BranchSettings } };
export type GroupCommand = {
  requestId: string; groupId: string; action: "save" | "delete"; revision: number | null;
  locationIds: string[]; settings: BranchSettings | null;
  expectedLocations: Array<{ id: string; groupId: string | null; purchase: number; kip: number; fsc: number }>;
  expectedGroups: Record<string, number>;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const revision = (v: unknown): v is number => Number.isInteger(v) && Number(v) >= 0 && Number(v) <= 2147483647;

export function parseBranchSettings(value: unknown): BranchSettings | null {
  if (!object(value)) return null;
  const purchaseUi = parsePurchaseUi(value.purchaseUi), kipSettings = parseKipSettings(value.kipSettings), fscSettings = parseFscSettings(value.fscSettings);
  return purchaseUi && typeof purchaseUi.dried_cassava === "boolean" && kipSettings && fscSettings
    ? { purchaseUi, kipSettings, fscSettings } : null;
}
function settingsValues(settings: BranchSettings): BranchSettings {
  return { purchaseUi: { ...settings.purchaseUi, revision: 0 }, kipSettings: { ...settings.kipSettings, revision: 0 }, fscSettings: { ...settings.fscSettings, revision: 0 } };
}
export function parseBranchSettingsState(value: unknown): BranchSettingsState | null {
  if (!object(value) || !Array.isArray(value.groups) || !Array.isArray(value.locations) || !object(value.ungrouped)) return null;
  const ungroupedSettings = parseBranchSettings(value.ungrouped.settings);
  if (!ungroupedSettings || !revision(value.ungrouped.revision)) return null;
  const locations: SettingsBranch[] = [], groups: BranchSettingsGroup[] = [];
  for (const v of value.locations) {
    const settings = parseBranchSettings(v);
    if (!object(v) || !settings || !isUuid(v.id) || typeof v.name !== "string" || typeof v.code !== "string" || typeof v.active !== "boolean"
      || v.groupId !== null && !isUuid(v.groupId)) return null;
    locations.push({ id: v.id, name: v.name, code: v.code, active: v.active, groupId: v.groupId as string | null, ...settings });
  }
  for (const v of value.groups) {
    if (!object(v)) return null;
    const settings = parseBranchSettings(v.settings);
    if (!settings || !isUuid(v.id) || v.id === UNGROUPED_SETTINGS_ID || !revision(v.revision) || !Number.isSafeInteger(v.number) || Number(v.number) < 1
      || !Array.isArray(v.locationIds) || !v.locationIds.length || v.locationIds.some(id => !isUuid(id))) return null;
    groups.push({ id: v.id, number: Number(v.number), revision: v.revision, locationIds: v.locationIds as string[], settings });
  }
  if (new Set(locations.map(l => l.id)).size !== locations.length || new Set(groups.map(g => g.id)).size !== groups.length) return null;
  const members = new Set<string>();
  for (const group of groups) for (const id of group.locationIds) {
    const location = locations.find(l => l.id === id);
    if (members.has(id) || location?.groupId !== group.id) return null;
    members.add(id);
  }
  if (locations.some(l => l.groupId !== null && !members.has(l.id))) return null;
  return { locations, groups, ungrouped: { revision: value.ungrouped.revision, settings: ungroupedSettings } };
}
export function parseGroupCommand(value: unknown): GroupCommand | null {
  if (!object(value) || Object.keys(value).some(k => !["requestId", "groupId", "action", "revision", "locationIds", "settings", "expectedLocations", "expectedGroups"].includes(k))
    || !isUuid(value.requestId) || !isUuid(value.groupId) || value.action !== "save" && value.action !== "delete"
    || value.revision !== null && !revision(value.revision) || !Array.isArray(value.locationIds)
    || value.locationIds.length > 1000 || value.locationIds.some(id => !isUuid(id)) || new Set(value.locationIds).size !== value.locationIds.length
    || !Array.isArray(value.expectedLocations) || value.expectedLocations.length > 1000 || !object(value.expectedGroups)) return null;
  if (Object.entries(value.expectedGroups).some(([id, rev]) => !isUuid(id) || !revision(rev))) return null;
  for (const l of value.expectedLocations) if (!object(l) || !isUuid(l.id) || l.groupId !== null && !isUuid(l.groupId)
    || !revision(l.purchase) || !revision(l.kip) || !revision(l.fsc)) return null;
  if (new Set(value.expectedLocations.map(l => l.id)).size !== value.expectedLocations.length) return null;
  const settings = parseBranchSettings(value.settings);
  if (value.action === "save" && (value.groupId !== UNGROUPED_SETTINGS_ID && !value.locationIds.length || !settings)
    || value.action === "delete" && (value.groupId === UNGROUPED_SETTINGS_ID || value.revision === null || value.locationIds.length || value.settings !== null)) return null;
  // PostgreSQL serializes UUID receipts in lowercase, regardless of input case.
  return { requestId: value.requestId.toLowerCase(), groupId: value.groupId, action: value.action as GroupCommand["action"], revision: value.revision as number | null,
    locationIds: value.locationIds as string[], settings: settings ? settingsValues(settings) : null,
    expectedLocations: value.expectedLocations as GroupCommand["expectedLocations"], expectedGroups: value.expectedGroups as Record<string, number> };
}
export function buildGroupCommand(state: BranchSettingsState, groupId: string, locationIds: string[], settings: BranchSettings | null, action: GroupCommand["action"] = "save"): GroupCommand {
  const group = state.groups.find(g => g.id === groupId), ids = new Set([...(group?.locationIds ?? []), ...locationIds]);
  const affected = state.locations.filter(l => ids.has(l.id));
  const relatedGroups = new Set([groupId, ...affected.flatMap(l => l.groupId ? [l.groupId] : [])]);
  return { requestId: crypto.randomUUID(), groupId, action, revision: groupId === UNGROUPED_SETTINGS_ID ? state.ungrouped.revision : group?.revision ?? null, locationIds,
    settings: settings ? settingsValues(settings) : null,
    expectedLocations: affected.map(l => ({ id: l.id, groupId: l.groupId, purchase: l.purchaseUi.revision, kip: l.kipSettings.revision, fsc: l.fscSettings.revision })),
    expectedGroups: { ...Object.fromEntries(state.groups.filter(g => relatedGroups.has(g.id)).map(g => [g.id, g.revision])), [UNGROUPED_SETTINGS_ID]: state.ungrouped.revision } };
}
