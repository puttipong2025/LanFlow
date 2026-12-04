export type IndividualBonusBranchInput = {
  locationId: string; rate: number; countRate: number; lossTarget: number;
  ageTarget: number; lossWeight: number; ageWeight: number;
  cassava?: IndividualBonusProductInput;
  dried_cassava?: IndividualBonusProductInput;
};
export type IndividualBonusProductInput = Pick<IndividualBonusBranchInput, "rate" | "lossTarget" | "ageTarget" | "lossWeight" | "ageWeight">;
export type IndividualBonusInput = {
  profileId: string; days: Array<{ date: string; locationId: string }>;
  branches: IndividualBonusBranchInput[];
};
export type IndividualBonusDay = {
  date: string;
  attendanceStatus?: "FULL" | "HALF_DAY" | "OFF" | "NO_DATA";
  bonusId?: string | null; locationId?: string | null;
  purchases?: Array<{ locationId: string; weight: number; pendingWeight: number | null }>;
};
export type IndividualBonusContext = {
  month: string; employees: Array<{ id: string; name: string }>;
  locations: Array<{ id: string; name: string }>; calendar: IndividualBonusDay[];
};
export type IndividualBonusPurchase = {
  productType?: "rubber" | "cassava" | "dried_cassava";
  id: string; billNo: string; date: string; netWeight: number; weight: number;
  exportId: string | null; exportNo: string | null; exportLocationId: string | null;
  originalWeight?: number | null; currentWeight?: number | null;
  loss: number | null; ageHours: number | null; ageEstimated: boolean | null; ready: boolean;
};
export type IndividualBonusPreview = {
  id?: string; createdAt?: string; createdByName?: string;
  profileId: string; profileName: string; input: IndividualBonusInput;
  days: IndividualBonusDay[]; amount: number; formulaVersion: string; asOf: string;
  fingerprint: string; canConfirm: boolean; issues: string[];
  branches: Array<{
    locationId: string; locationName: string; settings: IndividualBonusBranchInput;
    days: IndividualBonusDay[]; purchases: IndividualBonusPurchase[];
    counts: Array<{ id: string; date: string; countNo: string }>;
    gaps: Array<{ date: string; kind: string }>;
    weight: number; pendingWeight: number; lossActual: number | null; ageActual: number | null;
    lossAdjustment: number; ageAdjustment: number; adjustment: number;
    base: number; rubberAmount: number; countAmount: number; amount: number; countDays: number;
    products?: Array<IndividualBonusPreview["branches"][number] & { productType: "rubber" | "cassava" | "dried_cassava" }>;
  }>;
};
export type IndividualBonusRow = {
  id: string; createdAt: string; profileName: string; amount: number; days: IndividualBonusDay[];
};
export type IndividualBonusIntent = {
  id: string; expected: string; input: IndividualBonusInput;
};
