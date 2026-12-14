import type { MoneyTransfer, MoneyTransferSlip } from "@/types";

const PAYMENT_TOLERANCE = 0.01;

export function sumMoneyTransferSlips(slips: Pick<MoneyTransferSlip, "amount">[] = []) {
  return slips.reduce((sum, slip) => sum + slip.amount, 0);
}

export function deriveMoneyTransferStatus({
  amountDue,
  amountPaid,
  branchPaysRemaining = false,
  cancelled = false,
}: {
  amountDue: number;
  amountPaid: number;
  branchPaysRemaining?: boolean;
  cancelled?: boolean;
}): MoneyTransfer["transferStatus"] {
  if (cancelled) return "cancelled";
  if (amountPaid <= 0) return "pending";
  if (amountDue <= 0) return "advance_payment";

  const remaining = amountDue - amountPaid;
  if (Math.abs(remaining) <= PAYMENT_TOLERANCE) return "paid";
  if (remaining > PAYMENT_TOLERANCE) {
    return branchPaysRemaining ? "branch_and_transfer" : "partial";
  }
  return "overpaid";
}

export function getMoneyTransferPaymentSummary(
  transfer: Pick<MoneyTransfer, "netAmountToPay" | "slips" | "transferStatus" | "paidAmount"> & Partial<Pick<MoneyTransfer, "branchPaidAmount" | "purchaseCashReturned" | "bundleSummary">>,
) {
  const amountDue = transfer.netAmountToPay;
  const amountPaid = transfer.bundleSummary?.bundlePaidTotal ?? transfer.paidAmount ?? sumMoneyTransferSlips(transfer.slips);
  const branchPaid = Math.max((transfer.branchPaidAmount ?? 0) - (transfer.purchaseCashReturned ?? 0), 0);
  const difference = (Math.round(amountPaid * 100) + Math.round(branchPaid * 100) - Math.round(amountDue * 100)) / 100;
  let status = deriveMoneyTransferStatus({
    amountDue,
    amountPaid: amountPaid + branchPaid,
    branchPaysRemaining: branchPaid === 0 && transfer.transferStatus === "branch_and_transfer",
    cancelled: transfer.transferStatus === "cancelled",
  });
  // The database keeps real cent balances open; legacy draft tolerance must not hide them.
  if (status === "paid" && ((transfer.transferStatus === "partial" && difference < 0)
    || (transfer.transferStatus === "overpaid" && difference > 0))) status = transfer.transferStatus;
  else if (status === "advance_payment" && transfer.transferStatus === "overpaid") status = "overpaid";
  else if (status === "paid" && branchPaid > 0) status = "branch_and_transfer";
  else if (amountDue === 0 && amountPaid + branchPaid === 0 && transfer.transferStatus === "paid") status = "paid";

  return {
    amountDue,
    amountPaid,
    difference,
    status,
  };
}
