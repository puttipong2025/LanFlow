import { isJsonObject, sameUuid } from "@/lib/validation/primitives";
import { isPayrollMoney, isPayrollMonth } from "./validation";

type WageRecalculationMonth = {
  month: string;
  closed: boolean;
  oldDeduction: number;
  newDeduction: number;
  delta: number;
  restoredAmount: number;
  additionalDeduction: number;
};

export type WageRecalculationPreview = {
  profileId: string;
  oldMonthly?: boolean;
  newMonthly?: boolean;
  oldWage: number;
  newWage: number;
  throughMonth: string;
  noOp: boolean;
  digest: string;
  months: WageRecalculationMonth[];
  totals: {
    oldDeduction: number;
    newDeduction: number;
    delta: number;
    restoredAmount: number;
    additionalDeduction: number;
  };
};

function validDeductions(row: Record<string, unknown>): row is Record<string, unknown> & {
  oldDeduction: number; newDeduction: number; delta: number;
} {
  if (!isPayrollMoney(row.oldDeduction) || !isPayrollMoney(row.newDeduction)) return false;
  const delta = (Math.round(row.newDeduction * 100) - Math.round(row.oldDeduction * 100)) / 100;
  return row.delta === delta && row.restoredAmount === Math.max(0, -delta)
    && row.additionalDeduction === Math.max(0, delta);
}

export function isWageRecalculationResult(
  data: unknown, profileId: string, wage: number, monthly: boolean, expectedDigest?: string,
): data is WageRecalculationPreview {
  if (!isJsonObject(data) || !sameUuid(data.profileId, profileId) || data.newWage !== wage
    || data.newMonthly !== monthly || typeof data.oldMonthly !== "boolean"
    || typeof data.oldWage !== "number" || !Number.isFinite(data.oldWage) || data.oldWage < 0
    || data.noOp !== (data.oldWage === wage && data.oldMonthly === monthly)
    || typeof data.digest !== "string" || !/^[a-f0-9]{64}$/.test(data.digest)) return false;
  if (expectedDigest !== undefined && (data.digest !== expectedDigest || data.committed !== !data.noOp)) return false;
  const totals = data.totals;
  if (!isJsonObject(totals) || !validDeductions(totals) || !Array.isArray(data.months)
    || !isPayrollMonth(data.throughMonth)) return false;
  // The planner returns either no months or a continuous series ending at throughMonth.
  let previousMonth: number | undefined;
  let oldSatang = 0, newSatang = 0;
  for (const month of data.months) {
    if (!isJsonObject(month) || !isPayrollMonth(month.month)
      || typeof month.closed !== "boolean" || !validDeductions(month)) return false;
    const index = Number(month.month.slice(0, 4)) * 12 + Number(month.month.slice(5));
    if (previousMonth !== undefined && index !== previousMonth + 1) return false;
    previousMonth = index;
    // The SQL plan shows closed months for reference but totals only open months.
    if (month.closed) {
      if (month.delta !== 0) return false;
      continue;
    }
    oldSatang += Math.round(month.oldDeduction * 100);
    newSatang += Math.round(month.newDeduction * 100);
  }
  return (!data.months.length || data.months[data.months.length - 1].month === data.throughMonth)
    && totals.oldDeduction === oldSatang / 100 && totals.newDeduction === newSatang / 100;
}
