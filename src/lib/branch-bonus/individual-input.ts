import { isIsoTimestamp, isJsonObject, isUuid } from "@/lib/validation/primitives";
import type { IndividualBonusBranchInput, IndividualBonusInput } from "@/types/individual-bonus";

export function individualBranch(locationId: string): IndividualBonusBranchInput {
  return { locationId, rate: 0, countRate: 0, lossTarget: 0, ageTarget: 0, lossWeight: 50, ageWeight: 50,
    cassava: { rate: 0, lossTarget: 1, ageTarget: 1, lossWeight: 50, ageWeight: 50 },
    dried_cassava: { rate: 0, lossTarget: 1, ageTarget: 1, lossWeight: 50, ageWeight: 50 } };
}
export function parseIndividualBonus(value: unknown): IndividualBonusInput | null {
  if (!isJsonObject(value) || Object.keys(value).some(k => !["profileId", "days", "branches"].includes(k))
    || !isUuid(value.profileId) || !Array.isArray(value.days) || !Array.isArray(value.branches)
    || value.days.length < 1 || value.days.length > 366 || value.branches.length < 1 || value.branches.length > 50) return null;
  const days: IndividualBonusInput["days"] = [];
  for (const d of value.days) {
    if (!isJsonObject(d) || Object.keys(d).some(k => !["date", "locationId"].includes(k))
      || !isUuid(d.locationId) || typeof d.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)
      || !isIsoTimestamp(`${d.date}T00:00:00Z`)) return null;
    days.push({ date: d.date, locationId: d.locationId.toLowerCase() });
  }
  if (new Set(days.map(d => d.date)).size !== days.length) return null;
  const branches: IndividualBonusBranchInput[] = [];
  const fields = ["rate", "countRate", "lossTarget", "ageTarget", "lossWeight", "ageWeight"] as const;
  for (const b of value.branches) {
    if (!isJsonObject(b) || !isUuid(b.locationId) || Object.keys(b).some(k => k !== "locationId" && k !== "cassava" && k !== "dried_cassava" && !fields.some(f => f === k))) return null;
    if (fields.some(k => typeof b[k] !== "number" || !Number.isFinite(b[k]) || b[k] < 0 || b[k] > 99999999.99 || Number(b[k].toFixed(2)) !== b[k])) return null;
    const branch = Object.fromEntries([...["locationId"].map(k => [k, String(b[k]).toLowerCase()]), ...fields.map(k => [k, b[k]])]) as IndividualBonusBranchInput;
    if (branch.rate > 1000 || branch.lossWeight + branch.ageWeight !== 100
      || (branch.lossWeight > 0 && branch.lossTarget <= 0) || (branch.ageWeight > 0 && branch.ageTarget <= 0)) return null;
    for (const product of ["cassava", "dried_cassava"] as const) if (product in b) {
      if (!isJsonObject(b[product]) || Object.keys(b[product]).some(k => !["rate", "lossTarget", "ageTarget", "lossWeight", "ageWeight"].includes(k))) return null;
      const parsed = parseIndividualBonus({ profileId: value.profileId, days: [{ date: days[0].date, locationId: b.locationId }],
        branches: [{ ...b[product], locationId: b.locationId, countRate: 0 }] });
      if (!parsed) return null;
      const { rate, lossTarget, ageTarget, lossWeight, ageWeight } = parsed.branches[0];
      branch[product] = { rate, lossTarget, ageTarget, lossWeight, ageWeight };
    }
    branches.push(branch);
  }
  const ids = new Set(branches.map(b => b.locationId));
  if (ids.size !== branches.length || days.some(d => !ids.has(d.locationId)) || branches.some(b => !days.some(d => d.locationId === b.locationId))) return null;
  return { profileId: value.profileId.toLowerCase(), days: days.sort((a, b) => a.date.localeCompare(b.date)), branches: branches.sort((a, b) => a.locationId.localeCompare(b.locationId)) };
}
