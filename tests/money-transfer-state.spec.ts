import { expect, test } from "@playwright/test";

import {
  deriveMoneyTransferStatus,
  getMoneyTransferPaymentSummary,
  sumMoneyTransferSlips,
} from "../src/lib/money-transfers/state";

test.describe("Money transfer payment state", () => {
  for (const [paidAmount, branchPaidAmount, transferStatus, difference] of [
    [999.99, 0, "partial", -0.01], [1000.01, 0, "overpaid", 0.01],
    [899.99, 100, "partial", -0.01], [900.01, 100, "overpaid", 0.01],
  ] as const) {
    test(`server-confirmed ${transferStatus} retains a real one-satang difference with cash ${branchPaidAmount}`, () => {
      expect(getMoneyTransferPaymentSummary({ netAmountToPay: 1000, paidAmount,
        branchPaidAmount, transferStatus })).toMatchObject({ status: transferStatus, difference });
    });
  }
  test("a corrected zero-due transfer paid without a slip stays settled", () => {
    expect(getMoneyTransferPaymentSummary({ netAmountToPay: 0, paidAmount: 0,
      branchPaidAmount: 0, transferStatus: "paid" }).status).toBe("paid");
  });
  test("a corrected zero-payable bill remains overpaid instead of becoming an advance", () => {
    expect(getMoneyTransferPaymentSummary({ netAmountToPay: 0, paidAmount: 4000,
      branchPaidAmount: 0, transferStatus: "overpaid" }).status).toBe("overpaid");
  });
  test("recorded cash overpayment is not hidden by the branch-and-transfer status", () => {
    expect(getMoneyTransferPaymentSummary({ netAmountToPay: 3800, paidAmount: 3000,
      branchPaidAmount: 1000, transferStatus: "branch_and_transfer" }))
      .toMatchObject({ status: "overpaid", difference: 200 });
  });
  test("a corrected transfer counts previously recorded branch cash alongside slips", () => {
    const summary = getMoneyTransferPaymentSummary({ netAmountToPay: 4200, paidAmount: 3800,
      branchPaidAmount: 200, transferStatus: "partial" });
    expect(summary).toMatchObject({ amountPaid: 3800, difference: -200, status: "partial" });
  });
  test("derives every payment status from due and paid amounts", () => {
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 0 })).toBe("pending");
    expect(deriveMoneyTransferStatus({ amountDue: 0, amountPaid: 500 })).toBe("advance_payment");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 1_000 })).toBe("paid");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 999.991 })).toBe("paid");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 999.99 })).toBe("paid");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 999.98 })).toBe("partial");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 900 })).toBe("partial");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 900, branchPaysRemaining: true })).toBe("branch_and_transfer");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 1_001 })).toBe("overpaid");
    expect(deriveMoneyTransferStatus({ amountDue: 1_000, amountPaid: 1_000, cancelled: true })).toBe("cancelled");
  });

  test("separates the amount due from the actual slip total", () => {
    const slips = [
      { amount: 200 },
      { amount: 300 },
    ];

    expect(sumMoneyTransferSlips(slips)).toBe(500);
    expect(getMoneyTransferPaymentSummary({
      netAmountToPay: 0,
      transferStatus: "advance_payment",
      slips: slips.map((slip, index) => ({
        id: String(index),
        inputMethod: "manual",
        amount: slip.amount,
        referenceNumber: null,
        fee: 0,
        senderName: null,
        receiverName: null,
        transactionDate: null,
        slipImageUrl: null,
        sortOrder: index,
      })),
    })).toEqual({
      amountDue: 0,
      amountPaid: 500,
      difference: 500,
      status: "advance_payment",
    });
  });
});
