import { CASH_DENOMINATIONS, type CashCounts } from "@/types/cash-counts";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { KIP_DENOMINATIONS } from "@/lib/currency/payment";

export function parseCashCountOcrResponse(value: unknown): { evidenceId: string; amount: number } | null {
  if (!isJsonObject(value) || !isUuid(value.evidenceId) || typeof value.amount !== "number"
    || !Number.isFinite(value.amount) || value.amount < 0 || value.amount > 999_999_999_999.99
    || Number(value.amount.toFixed(2)) !== value.amount) return null;
  return { evidenceId: value.evidenceId, amount: value.amount };
}

export function validCashCountCounts(value: unknown): value is CashCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const counts = value as Record<string, unknown>;
  const keys = Object.keys(counts);
  const hasKip = keys.some(key => key.startsWith("kip_"));
  const expected = [...CASH_DENOMINATIONS.map(String), ...(hasKip ? KIP_DENOMINATIONS.map(d => `kip_${d}`) : [])];
  if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) return false;
  return expected.every((denomination) => typeof counts[denomination] === "number"
    && Number.isInteger(counts[denomination]) && Number(counts[denomination]) >= 0 && Number(counts[denomination]) <= 10_000_000);
}
