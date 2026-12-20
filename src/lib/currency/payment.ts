export type CurrencyMode = "baht" | "mixed" | "kip";
export type CurrencyPayment = {
  kind: "direct" | "bill" | "exchange";
  mode: CurrencyMode;
  rate: number;
  rateRevision?: number;
  kipRoundingStep?: 5000;
  baht: number;
  kip: number;
  kipBeforeRounding: number;
  roundingDifference: number;
  exchangeDirection?: "to_kip" | "to_baht";
};
export type KipSettings = { visible: boolean; rate: number; revision: number };
export const KIP_DENOMINATIONS = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500] as const;

function decimal(value: number, places: number): bigint {
  if (!Number.isFinite(value) || value < 0 || value > 999_999_999_999) throw new Error("จำนวนเงินไม่ถูกต้อง");
  const scale = 10 ** places;
  const scaled = Math.round(value * scale);
  if (!Number.isSafeInteger(scaled) || Number(value.toFixed(places)) !== value) {
    throw new Error(`กรอกทศนิยมได้ไม่เกิน ${places} ตำแหน่ง`);
  }
  return BigInt(scaled);
}
function rounded(numerator: bigint, denominator: bigint) {
  return (numerator * BigInt(2) + denominator) / (denominator * BigInt(2));
}
function rateUnits(rate: number) {
  const units = decimal(rate, 4);
  if (units <= BigInt(0) || rate > 999999) throw new Error("อัตราต้องมากกว่า 0 และไม่เกิน 999,999 กีบต่อบาท");
  return units;
}
export function paymentReferenceBaht(payment: CurrencyPayment) {
  const rate = rateUnits(payment.rate);
  const satang = decimal(payment.baht, 2);
  const kip = decimal(payment.kip, 0);
  const result = Number(satang + rounded(kip * BigInt(1_000_000), rate)) / 100;
  if (result > 999_999_999.99) throw new Error("มูลค่าอ้างอิงบาทเกินขอบเขต");
  return result;
}
export function isZeroReferenceCurrency(value: unknown, cost: unknown) {
  try { return cost === 0 && isCurrencyPayment(value) && value.kind === "direct" && value.baht === 0
    && value.kip > 0 && paymentReferenceBaht(value) === 0; } catch { return false; }
}
export function directPayment(mode: CurrencyMode, baht: number, kip: number, rate: number): CurrencyPayment {
  rateUnits(rate);
  decimal(baht, 2); decimal(kip, 0);
  if ((mode === "baht" && kip !== 0) || (mode === "kip" && baht !== 0) || baht + kip <= 0) {
    throw new Error("กรอกยอดเงินจริงตามวิธีรับ–จ่ายที่เลือก");
  }
  if (baht > 999_999_999.99 || kip > 999_999_999_999) throw new Error("ยอดเงินเกินขอบเขต");
  return { kind: "direct", mode, baht, kip, rate, kipBeforeRounding: kip, roundingDifference: 0 };
}
export function billPayment(mode: CurrencyMode, total: number, baht: number, rate: number, step: 500 | 5000 = 500): CurrencyPayment {
  const totalUnits = decimal(total, 2), units = rateUnits(rate);
  const paid = mode === "baht" ? totalUnits : mode === "kip" ? BigInt(0) : decimal(baht, 2);
  if (paid > totalUnits) throw new Error("ยอดบาทเกินยอดบิล");
  const numerator = (totalUnits - paid) * units;
  const before = Number(numerator) / 1_000_000;
  const kip = Number(rounded(numerator, BigInt(step) * BigInt(1_000_000)) * BigInt(step));
  if (total > 999_999_999.99 || kip > 999_999_999_999) throw new Error("ยอดเงินเกินขอบเขต");
  if (mode !== "baht" && kip <= 0) throw new Error("ยอดกีบหลังปัดต้องมากกว่า 0");
  return { kind: "bill", mode, rate, baht: Number(paid) / 100, kip,
    kipBeforeRounding: before, roundingDifference: kip - before,
    ...(step === 5000 && mode !== "baht" ? { kipRoundingStep: 5000 as const } : {}) };
}
export function purchaseBillPayment(mode: CurrencyMode, total: number, baht: number, rate: number, initial?: CurrencyPayment): CurrencyPayment {
  if (isCurrencyPayment(initial) && initial.kind === "bill" && initial.mode === mode && initial.rate === rate
    && initial.baht === (mode === "baht" ? total : mode === "kip" ? 0 : baht)) {
    try {
      const unchanged = billPayment(mode, total, baht, rate, initial.kipRoundingStep ?? 500);
      if (unchanged.kip === initial.kip && Math.abs(unchanged.kipBeforeRounding - initial.kipBeforeRounding) < 0.0002) return { ...initial };
    } catch { /* A changed source must pass the current calculation below. */ }
  }
  return billPayment(mode, total, baht, rate, 5000);
}
export function exchangePayment(direction: "to_kip" | "to_baht", source: number, rate: number): CurrencyPayment {
  const units = rateUnits(rate);
  if (source <= 0) throw new Error("กรอกยอดแลกมากกว่า 0");
  if (direction === "to_kip") {
    const p = billPayment("kip", source, 0, rate);
    return { ...p, kind: "exchange", mode: "mixed", baht: source, exchangeDirection: direction };
  }
  const kip = decimal(source, 0);
  const baht = Number(rounded(kip * BigInt(1_000_000), units)) / 100;
  if (baht <= 0 || baht > 999_999_999.99) throw new Error("ยอดบาทที่แลกไม่ถูกต้อง");
  return { kind: "exchange", mode: "mixed", rate, baht, kip: source,
    kipBeforeRounding: source, roundingDifference: 0, exchangeDirection: direction };
}
export function isCurrencyPayment(value: unknown): value is CurrencyPayment {
  if (!value || typeof value !== "object") return false;
  const p = value as CurrencyPayment;
  if (p.kipRoundingStep !== undefined && (p.kipRoundingStep !== 5000 || p.kind !== "bill" || p.mode === "baht")) return false;
  if (!["direct", "bill", "exchange"].includes(p.kind) || !["baht", "mixed", "kip"].includes(p.mode)) return false;
  if (p.rateRevision !== undefined && (!Number.isInteger(p.rateRevision) || p.rateRevision < 0 || p.rateRevision > 2147483647)) return false;
  try {
    decimal(p.baht, 2); decimal(p.kip, 0); rateUnits(p.rate);
    if (p.baht > 999_999_999.99 || (p.baht + p.kip <= 0 && !(p.kind === "bill" && p.mode === "baht"))
      || !Number.isFinite(p.kipBeforeRounding) || p.kipBeforeRounding < 0
      || !Number.isFinite(p.roundingDifference)
      || Math.abs(p.kip - p.kipBeforeRounding - p.roundingDifference) > 0.0002) return false;
    return p.kind === "exchange" ? p.mode === "mixed" && ["to_kip", "to_baht"].includes(p.exchangeDirection ?? "")
      : p.exchangeDirection === undefined && (p.mode !== "baht" || p.kip === 0) && (p.mode !== "kip" || p.baht === 0);
  } catch { return false; }
}
export function currencyEffects(type: "income" | "expense", cost: number, payment?: CurrencyPayment) {
  const baht = payment?.baht ?? cost, kip = payment?.kip ?? 0;
  const exchange = payment?.kind === "exchange";
  return { incomeBaht: type === "income" ? baht : 0, expenseBaht: type === "expense" ? baht : 0,
    incomeKip: (exchange ? type === "expense" : type === "income") ? kip : 0,
    expenseKip: (exchange ? type === "income" : type === "expense") ? kip : 0 };
}
export function formatKip(value: number) { return `${value.toLocaleString("th-TH", { maximumFractionDigits: 0 })} กีบ`; }
