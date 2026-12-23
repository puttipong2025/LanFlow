import { billPayment, isCurrencyPayment, type CurrencyPayment } from "@/lib/currency/payment";
import { isJsonObject, isNonNegativePostgresInteger, isUuid, sameUuid } from "@/lib/validation/primitives";
import { isPayrollMoney } from "./validation";

export type PaymentChannel = "branch_and_transfer" | "outside_system";

export type PaymentAllocationInput = {
  channel: PaymentChannel;
  expenseLocationId: string | null;
  transferAmount: string | number | null;
  expectedSourceAmount: number;
  currencyPayment?: CurrencyPayment;
  expectedPaymentRevision?: number;
  requestId?: string;
};

export type PaymentAllocation = {
  contractVersion: 1;
  channel: PaymentChannel;
  expenseLocationId: string | null;
  transferAmount: number;
  expectedSourceAmount: number;
  currencyPayment?: CurrencyPayment;
  branchPaidAmount: number;
};

export const KIP_PAYMENT_METADATA_TOLERANCE = 0.0002;
const MONEY_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function derivePaymentAmounts(sourceAmount: number, transferAmount: number) {
  return {
    transferAmount: roundMoney(transferAmount),
    branchPaidAmount: roundMoney(sourceAmount - transferAmount),
  };
}

export function deriveRecommendedPaymentAmounts(
  sourceAmount: number,
  netCashFlow: number | null | undefined,
) {
  const availableBranchAmount = typeof netCashFlow === "number" && Number.isFinite(netCashFlow)
    ? Math.min(Math.max(roundMoney(netCashFlow), 0), sourceAmount)
    : 0;
  return derivePaymentAmounts(sourceAmount, roundMoney(sourceAmount - availableBranchAmount));
}

export function resolveDefaultPaymentLocationId(
  locationIds: readonly string[],
  primaryLocationId?: string | null,
) {
  return primaryLocationId && locationIds.includes(primaryLocationId) ? primaryLocationId : "";
}

export function parseCanonicalPaymentAmount(value: PaymentAllocationInput["transferAmount"]) {
  const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!MONEY_PATTERN.test(raw)) return null;
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount : null;
}

export function parseTimePayrollPayment(value: unknown) {
  if (!isJsonObject(value)) return null;
  const payment = value as PaymentAllocationInput;
  try {
    return parsePaymentAllocationInput(payment, payment.expectedSourceAmount);
  } catch {
    return null;
  }
}

function matchesCurrencyPayment(data: unknown, expected: PaymentAllocation["currencyPayment"]) {
  if (!expected) return data == null;
  if (!isCurrencyPayment(data)) return false;
  // PostgreSQL stores exact decimals. Allow float differences only in the calculation metadata.
  return data.kind === expected.kind && data.mode === expected.mode
    && data.baht === expected.baht && data.kip === expected.kip
    && data.rate === expected.rate && data.rateRevision === expected.rateRevision
    && data.kipRoundingStep === expected.kipRoundingStep
    && Math.abs(data.kipBeforeRounding - expected.kipBeforeRounding) <= KIP_PAYMENT_METADATA_TOLERANCE
    && Math.abs(data.roundingDifference - expected.roundingDifference) <= KIP_PAYMENT_METADATA_TOLERANCE;
}

export function matchesPaymentAllocation(data: unknown, expected: PaymentAllocation) {
  return isJsonObject(data) && data.contractVersion === expected.contractVersion && data.channel === expected.channel
    && data.expectedSourceAmount === expected.expectedSourceAmount && data.transferAmount === expected.transferAmount
    && data.branchPaidAmount === expected.branchPaidAmount
    && matchesCurrencyPayment(data.currencyPayment, expected.currencyPayment)
    && (expected.expenseLocationId === null
      ? data.expenseLocationId === null
      : sameUuid(data.expenseLocationId, expected.expenseLocationId));
}

export function isTimePayrollPaymentChangeReceipt(data: unknown, expected: PaymentAllocation) {
  return isJsonObject(data) && data.status === "updated" && matchesPaymentAllocation(data.payment, expected);
}

export function matchesPayrollPayout(net: number, channel: unknown, location: unknown, transfer: unknown, currency: unknown) {
  if (net === 0) return channel == null && location == null && (transfer == null || transfer === 0) && currency == null;
  if (channel === "outside_system") return location == null && transfer === 0 && currency == null;
  return channel === "branch_and_transfer" && isPayrollMoney(transfer) && parseTimePayrollPayment({
    channel, expenseLocationId: location, transferAmount: transfer, expectedSourceAmount: net, currencyPayment: currency,
  }) !== null;
}

export function parsePaymentAllocationInput(
  input: PaymentAllocationInput,
  sourceAmount: number,
): PaymentAllocation {
  if (input.requestId !== undefined && !isUuid(input.requestId)) throw new Error("PAYMENT_INVALID_PAYLOAD");
  if (input.expectedPaymentRevision !== undefined && !isNonNegativePostgresInteger(input.expectedPaymentRevision)) {
    throw new Error("PAYMENT_INVALID_PAYLOAD");
  }
  if (!Number.isFinite(sourceAmount) || sourceAmount < 0) throw new Error("PAYMENT_INVALID_SOURCE_AMOUNT");
  if (!Number.isFinite(input.expectedSourceAmount) || input.expectedSourceAmount !== sourceAmount) {
    throw new Error("PAYMENT_AMOUNT_CHANGED");
  }

  if (input.channel === "outside_system") {
    if (input.expenseLocationId !== null || input.transferAmount !== null || input.currencyPayment != null) {
      throw new Error("PAYMENT_INVALID_OUTSIDE_SYSTEM");
    }
    return {
      contractVersion: 1,
      channel: input.channel,
      expenseLocationId: null,
      transferAmount: 0,
      expectedSourceAmount: sourceAmount,
      branchPaidAmount: 0,
    };
  }

  if (input.channel !== "branch_and_transfer" || !isUuid(input.expenseLocationId)) {
    throw new Error("PAYMENT_BRANCH_REQUIRED");
  }
  const transferAmount = parseCanonicalPaymentAmount(input.transferAmount);
  if (transferAmount === null || transferAmount > sourceAmount) throw new Error("PAYMENT_INVALID_SPLIT");
  const amounts = derivePaymentAmounts(sourceAmount, transferAmount);
  const cash = input.currencyPayment;
  if (cash != null) {
    if (transferAmount !== 0 || !isCurrencyPayment(cash) || cash.kind !== "bill"
      || cash.mode === "baht" || cash.kipRoundingStep !== 5000 || !Number.isInteger(cash.rateRevision)) {
      throw new Error("PAYMENT_INVALID_CURRENCY");
    }
    const calculated = billPayment(cash.mode, sourceAmount, cash.baht, cash.rate, 5000);
    for (const key of ["baht", "kip", "kipBeforeRounding", "roundingDifference"] as const) {
      if (Math.abs(cash[key] - calculated[key]) > (key === "baht" || key === "kip" ? 0 : KIP_PAYMENT_METADATA_TOLERANCE)) {
        throw new Error("PAYMENT_INVALID_CURRENCY");
      }
    }
  }
  return {
    contractVersion: 1,
    channel: input.channel,
    expenseLocationId: input.expenseLocationId,
    transferAmount: amounts.transferAmount,
    expectedSourceAmount: sourceAmount,
    branchPaidAmount: amounts.branchPaidAmount,
    ...(cash ? { currencyPayment: cash } : {}),
  };
}
