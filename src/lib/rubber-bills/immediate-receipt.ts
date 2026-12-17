import type { EffectiveRubberApprovalSettings, RubberBill } from "@/types";
import { bangkokDateString } from "@/lib/bangkok-date";
import { isRubberBillApprovalSettings } from "./approval";
import { hasExactFscPrice } from "./fsc-purchase";

export function rubberReceiptEligibility(bill: RubberBill, settings: EffectiveRubberApprovalSettings | null | undefined, now = Date.now(), previous?: RubberBill) {
  if (bill.approvalPending) return "approval_required";
  if (bill.reportLockNo || bill.transferLockId || previous?.reportLockNo || previous?.transferLockId) return "approval_required";
  if (!isRubberBillApprovalSettings(settings, bill.locationId)) return "unknown";
  const prices = bill.weighItems?.map(item => item.price) ?? [];
  if (!prices.length || prices.some(price => !Number.isFinite(price) || price < 0)) return "unknown";
  if ((!hasExactFscPrice(bill) && prices.some(price => price > settings.effectivePriceCap))
    || (settings.nonCurrentDateRequiresApproval && bill.billDate !== bangkokDateString(new Date(now)))) return "approval_required";
  if (bill.serverBillNo || bill.id !== bill.clientTempId) {
    // Match the owner's currency-correction approval rule; a missing base cannot prove eligibility.
    if (bill.currencyPayment && !previous) return "unknown";
    if (previous?.currencyPayment && bill.currencyPayment && previous.netTotal === bill.netTotal
      && (previous.currencyPayment.mode !== bill.currencyPayment.mode || previous.currencyPayment.baht !== bill.currencyPayment.baht
        || previous.currencyPayment.kip !== bill.currencyPayment.kip)) return "approval_required";
    const created = Date.parse(bill.serverCreatedAt ?? "");
    if (!Number.isFinite(created)) return "unknown";
    if (now >= created + settings.editWindowMinutes * 60000) return "approval_required";
  }
  return "allowed";
}

/** An immutable local document; never used to alter queue or Server state. */
export function immediateRubberReceipt(bill: RubberBill, settings: EffectiveRubberApprovalSettings | null | undefined, previous?: RubberBill): RubberBill | null {
  if (rubberReceiptEligibility(bill, settings, Date.now(), previous) !== "allowed") return null;
  return JSON.parse(JSON.stringify({ ...bill, id: bill.clientTempId, serverBillNo: undefined,
    billNo: bill.billNumbering ? bill.serverBillNo ?? bill.localBillNo : bill.localBillNo, syncStatus: "pending", serverSubmissionAttempted: false,
    approvalPending: false, approvalState: "not_required", approvalRevisionNo: null,
    approvalApprovedByName: null, configuredPriceSnapshot: settings!.effectivePriceCap })) as RubberBill;
}
