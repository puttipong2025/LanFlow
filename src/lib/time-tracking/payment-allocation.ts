import { billPayment, isCurrencyPayment, type CurrencyPayment } from "@/lib/currency/payment";
import { isNonNegativePostgresInteger, isUuid } from "@/lib/validation/primitives";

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
  return MONEY_PATTERN.test(raw) ? Number(raw) : null;
}

function parseTransferAmount(value: PaymentAllocationInput["transferAmount"]) {
  const amount = parseCanonicalPaymentAmount(value);
  if (amount === null) throw new Error("PAYMENT_INVALID_SPLIT");
  return amount;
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
  const transferAmount = parseTransferAmount(input.transferAmount);
  if (transferAmount < 0 || transferAmount > sourceAmount) throw new Error("PAYMENT_INVALID_SPLIT");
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
