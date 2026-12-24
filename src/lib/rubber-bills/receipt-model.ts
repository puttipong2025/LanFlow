import { parseFscPurchase, type FscPurchase } from "./fsc-purchase";
import { readPurchaseProduct } from "@/lib/purchase-product";
import { thaiBahtText } from "@/lib/thai-baht-text";
import { applyRubberBillCalculation, multiplyMoneyFloorBaht } from "./calculations";
import type { RubberBill } from "@/types";
import { formatBangkokDateTime } from "@/lib/bangkok-date";

export type RubberBillReceiptModel = {
  purchaseFsc?: FscPurchase;
  fscIncrease?: number;
  currencyPayment?: RubberBill["currencyPayment"];
  productType?: import("@/lib/purchase-product").PurchaseProduct;
  receiptKind: "offline" | "synced";
  referenceLabel: "เลขอ้างอิงบนเครื่อง" | "เลขบิล" | "เลขที่บิล";
  referenceNo: string;
  localReferenceNo?: string;
  billDate: string;
  customerName: string;
  approvalLabel: string;
  hasZeroPrice: boolean;
  weighItems: Array<{
    label: string;
    inWeight: number;
    outWeight: number;
    netWeight: number;
    price: number;
    lineTotal: number;
  }>;
  deductions: Array<{ label: string; amount: number }>;
  totalWeight: number;
  deductWeight: number;
  netWeight: number;
  rubberValue: number;
  averagePrice: number;
  priceAdjustmentTarget?: number;
  deductionTotal: number;
  netTotal: number;
  netTotalText: string;
  sourceExportNo?: string | null;
  receivedAt?: string | null;
  receivedAgeHours?: number | null;
  receivedAgeIsEstimated?: boolean;
};

export function formatBillTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatBangkokDateTime(date);
}

export function getDisplayBillNo(bill: RubberBill) {
  return bill.serverBillNo ?? (bill.billNumbering ? bill.billNo : bill.localBillNo) ?? bill.billNo;
}

export function getRubberBillPrintBlockReason(bill: RubberBill) {
  if (bill.billType !== "บิลเครื่องชั่งเล็ก") return "รองรับเฉพาะบิลเครื่องชั่งเล็ก";
  if (bill.recordStatus !== "active") return "พิมพ์ได้เฉพาะบิลที่ยังใช้งาน";
  if (bill.approvalPending) return "บิลนี้ยังรออนุมัติ จึงยังพิมพ์ไม่ได้";
  if (bill.syncStatus === "pending"
      && (bill.serverBillNo || bill.serverSubmissionAttempted === true)) {
    return "บิลที่ส่งถึงเซิร์ฟเวอร์แล้วกำลังรอยืนยันผล";
  }
  if (bill.syncStatus === "failed" || bill.syncStatus === "conflict") {
    return "บิลมีปัญหาการซิงก์ กรุณาแก้ไขก่อนพิมพ์";
  }
  if (bill.syncStatus !== "pending" && bill.syncStatus !== "synced") {
    return "สถานะบิลนี้ยังไม่พร้อมพิมพ์";
  }
  return null;
}

function currentRevisionApprovalLabel(
  bill: RubberBill,
  receiptKind: RubberBillReceiptModel["receiptKind"]
) {
  if (receiptKind === "offline") {
    return bill.configuredPriceSnapshot === null
      ? "ไม่ได้เปิดใช้กฎอนุมัติราคา"
      : "ผ่านการตรวจราคาบนเครื่อง — ไม่ต้องอนุมัติ";
  }
  if (
    bill.approvalState === "approved"
    && bill.approvalRevisionNo === bill.revisionNo
  ) {
    return `อนุมัติแล้ว — ${bill.approvalApprovedByName?.trim() || "ไม่ระบุ"}`;
  }
  return "ไม่ต้องอนุมัติ";
}

export function buildRubberBillReceiptModel(bill: RubberBill): RubberBillReceiptModel {
  const purchase = parseFscPurchase(bill.purchaseFsc);
  const receiptKind = bill.syncStatus === "synced" && Boolean(bill.serverBillNo)
    ? "synced"
    : "offline";
  const displayBill = receiptKind === "offline"
    ? applyRubberBillCalculation({ ...bill, weighItems: bill.weighItems ?? [] })
    : bill;
  const deductions = [
    ...(displayBill.acidItems ?? []).map((item) => ({
      label: `${item.name} ${formatReceiptNumber(item.quantity)} ${item.unit}`,
      amount: item.total ?? multiplyMoneyFloorBaht(item.quantity, item.unitPrice)
    })),
    ...(displayBill.debtItems ?? (displayBill.debtItem ? [displayBill.debtItem] : [])).map((item) => ({
      label: item.title,
      amount: item.amount
    }))
  ];

  const weighItems = (displayBill.weighItems ?? []).map((item) => ({
    label: item.label,
    inWeight: item.inWeight,
    outWeight: item.outWeight,
    netWeight: item.netWeight,
    price: item.price,
    lineTotal: item.total ?? multiplyMoneyFloorBaht(item.netWeight, item.price)
  }));

  return {
    receiptKind,
    ...(purchase ? { purchaseFsc: purchase } : {}),
    fscIncrease: purchase?.kind === "normal" && (purchase.notice.promotion?.mode ?? "calculate") === "calculate" ? Math.max(0, applyRubberBillCalculation({ ...bill, weighItems: (bill.weighItems ?? []).map(item => ({ ...item, price: Math.round((item.price + purchase.rate) * 100000) / 100000 })) }).netTotal - applyRubberBillCalculation({ ...bill, weighItems: bill.weighItems ?? [] }).netTotal) : 0,
    ...(bill.currencyPayment ? { currencyPayment: bill.currencyPayment } : {}),
    ...(bill.productType !== undefined && bill.productType !== "rubber" ? { productType: readPurchaseProduct(bill.productType) } : {}),
    localReferenceNo: receiptKind === "synced" && !bill.billNumbering ? bill.localBillNo : undefined,
    referenceLabel: bill.billNumbering ? "เลขที่บิล" : receiptKind === "synced" ? "เลขบิล" : "เลขอ้างอิงบนเครื่อง",
    referenceNo: bill.billNumbering ? getDisplayBillNo(bill) : receiptKind === "synced"
      ? bill.serverBillNo!
      : bill.localBillNo,
    billDate: bill.billDate,
    customerName: bill.customerName,
    approvalLabel: currentRevisionApprovalLabel(bill, receiptKind),
    hasZeroPrice: weighItems.some((item) => item.price === 0),
    weighItems,
    totalWeight: displayBill.weight,
    deductWeight: displayBill.deductWeight,
    netWeight: displayBill.netWeight,
    rubberValue: displayBill.rubberValue,
    averagePrice: displayBill.price,
    priceAdjustmentTarget: bill.priceAdjustmentTarget ?? 0,
    deductions,
    deductionTotal: displayBill.deductionTotal,
    netTotal: displayBill.netTotal,
    netTotalText: thaiBahtText(displayBill.netTotal),
    sourceExportNo: bill.sourceExportNo ?? null,
    receivedAt: bill.receivedAt ?? null,
    receivedAgeHours: bill.receivedAgeHours ?? null,
    receivedAgeIsEstimated: bill.receivedAgeIsEstimated === true
  };
}

export function resolveRubberBillReceiptForPrint(
  bill: RubberBill,
  snapshot: { revisionNo: number; receipt: RubberBillReceiptModel } | null,
  isOnline: boolean
) {
  if (bill.syncStatus !== "synced" || !bill.serverBillNo) {
    return buildRubberBillReceiptModel(bill);
  }
  if (snapshot?.revisionNo === bill.revisionNo) {
    if (bill.billNumbering) return { ...snapshot.receipt, referenceLabel: "เลขที่บิล" as const,
      referenceNo: getDisplayBillNo(bill), localReferenceNo: undefined };
    return snapshot.receipt.localReferenceNo === bill.localBillNo
      ? snapshot.receipt
      : { ...snapshot.receipt, localReferenceNo: bill.localBillNo };
  }
  if (!isOnline) {
    throw new Error("ไม่พบสำเนาใบพิมพ์ของบิลนี้ในเครื่อง กรุณาออนไลน์เพื่อโหลดใหม่");
  }
  return buildRubberBillReceiptModel(bill);
}

export function formatReceiptNumber(value: number) {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 }).format(value);
}

