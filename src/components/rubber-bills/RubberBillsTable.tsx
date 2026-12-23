import { purchaseProductLabel } from "@/lib/purchase-product";
import { usePurchaseCopy } from "@/lib/purchase-product-context";
import { Eye, FileImage, Trash2 } from "lucide-react";
import { formatNumber } from "@/lib/format";
import type { RubberBill } from "@/types";
import { formatBillTimestamp, getDisplayBillNo } from "./bill-display";
import { SyncStatusBadge } from "@/components/shared/SyncStatusBadge";
import { TablePagination } from "@/components/shared/TablePagination";
import { cn } from "@/lib/cn";
import { getRubberBillSyncActionBlockReason } from "@/lib/record-action-locks";
import { formatRubberAge } from "@/lib/rubber-exports/rubber-export-presentation";

export type RubberBillsTableProps = {
  bills: RubberBill[];
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onView: (bill: RubberBill) => void;
  onEdit: (bill: RubberBill) => void;
  onDelete: (bill: RubberBill) => void;
  onRequestCancellation?: (bill: RubberBill) => void;
  onPrint: (bill: RubberBill) => void;
  onPayment?: (bill: RubberBill) => void;
  getPaymentBlockReason?: (bill: RubberBill) => string | null;
  onRetry: (bill: RubberBill) => void;
  onRestartDelete?: (bill: RubberBill) => void;
  onDiscardLocal: (bill: RubberBill) => void;
  onOpenOcrSourceImage: (bill: RubberBill) => void;
  retryDisabled: boolean;
  discardDisabled: boolean;
  deletingBillId?: string | null;
  getActionBlockReason?: (bill: RubberBill, action?: "edit" | "delete") => string | null;
  getPrintBlockReason?: (bill: RubberBill) => string | null;
  hasMore?: boolean;
  isLoadingMore?: boolean;
};

export function RubberBillsTable({
  onPayment,
  getPaymentBlockReason,
  bills,
  page,
  pageSize,
  onPageChange,
  onView,
  onEdit,
  onDelete,
  onRequestCancellation,
  onPrint,
  onRetry,
  onRestartDelete,
  onDiscardLocal,
  onOpenOcrSourceImage,
  retryDisabled,
  discardDisabled,
  deletingBillId,
  getActionBlockReason,
  getPrintBlockReason,
  hasMore = false,
  isLoadingMore = false,
}: RubberBillsTableProps) {
  const copy = usePurchaseCopy();

  const totalPages = Math.max(Math.ceil(bills.length / pageSize), 1);
  const currentPage = Math.min(page, totalPages);
  const visibleBills = bills.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1480px] border-collapse text-sm">
          <thead>
            <tr className="whitespace-nowrap border-b border-black/20 text-left text-ink">
              <th className="py-2">จัดการ</th>
              <th>Sync</th>
              <th>ชื่อลูกค้า</th>
              <th>เลขที่บิล</th>
              <th>วันที่ออกบิล</th>
              <th>TimestampBill</th>
              <th>ผู้สร้างรายการ</th>
              <th>สินค้า</th>
              <th>น้ำหนักสุทธิ</th>
              <th>{copy("มูลค่ายาง (บาท)")}</th>
              <th>ราคาเฉลี่ย</th>
              <th>ยอดหักเงิน</th>
              <th>ยอดที่ต้องจ่ายลูกค้า</th>
            </tr>
          </thead>
          <tbody>
            {visibleBills.map((bill) => {
              const proposal = bill.approvalProposedSummary;
              const actionBlockReason = getRubberBillSyncActionBlockReason(bill) ?? getActionBlockReason?.(bill) ?? null;
              const deleting = deletingBillId === bill.id;
              const hasSyncProblem = bill.syncStatus === "failed" || bill.syncStatus === "conflict";
              const discardBlocked = discardDisabled || deleting || bill.canDiscardSyncFailure === false;
              const discardTitle = bill.canDiscardSyncFailure === false ? "กรุณาแก้ไขร่างจากคิวซิงก์กลาง"
                : discardDisabled ? "ทิ้งรายการค้างได้เมื่อออนไลน์เท่านั้น" : "ทิ้งรายการค้างในเครื่อง";
              const actionsDisabled = (hasSyncProblem && !bill.canCorrectSyncFailure) || Boolean(actionBlockReason) || deleting;
              const deleteBlockReason = getRubberBillSyncActionBlockReason(bill, "delete") ?? getActionBlockReason?.(bill, "delete") ?? null;
              const deleteDisabled = Boolean(deleteBlockReason) || deleting;
              const actionTitle = deleting
                ? "กำลังดำเนินการ..."
                : hasSyncProblem && !bill.canCorrectSyncFailure
                  ? "ทิ้งรายการค้างในเครื่องก่อนแก้ไขหรือลบ"
                  : actionBlockReason;
              const viewDisabled = deleting;
              const viewTitle = deleting
                ? "กำลังลบรายการ..."
                : hasSyncProblem
                  ? "ดูร่างที่ยังไม่ซิงก์"
                  : "ดูรายละเอียด";
              const printBlockReason = getPrintBlockReason?.(bill) ?? null;
              const paymentBlockReason = getPaymentBlockReason ? getPaymentBlockReason(bill) : actionBlockReason;
              const linkedPurchase = !bill.sourceRubberExportId && (bill.purchaseLocked || !!bill.reportLockNo || !!bill.transferLockId);

              return (
              <tr key={bill.id} className="whitespace-nowrap border-b border-black/10 hover:bg-field/50">
                <td className="py-3">
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    {(hasSyncProblem || bill.sourceRubberExportId) && <button
                      type="button"
                       title={viewTitle}
                       aria-label={viewTitle}
                      disabled={viewDisabled}
                       onClick={() => onView(bill)}
                        className={cn("focus-ring inline-flex size-10 items-center justify-center rounded-md bg-river text-white shadow-sm hover:bg-river/90", viewDisabled && "cursor-not-allowed opacity-45")}
                    >
                       <Eye size={17} />
                    </button>}
                    {bill.hasOcrSourceImage && !bill.id.startsWith("approval:") && (
                      <button type="button" title="เปิดรูปต้นฉบับจาก OCR" aria-label="เปิดรูปต้นฉบับจาก OCR" onClick={() => onOpenOcrSourceImage(bill)} className="focus-ring inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-river text-white shadow-sm hover:bg-river/90">
                        <FileImage size={16} aria-hidden="true" />
                      </button>
                    )}
                    <button type="button" title={printBlockReason ?? copy("แชร์ PDF ใบรับซื้อยาง")} aria-label={printBlockReason ?? copy("แชร์ PDF ใบรับซื้อยาง")}
                      disabled={Boolean(printBlockReason)} onClick={() => onPrint(bill)}
                      className={`inline-flex h-10 items-center gap-1.5 rounded-md bg-actionSecondary px-3 text-sm font-semibold text-white hover:bg-actionSecondary/90 ${printBlockReason ? "cursor-not-allowed opacity-45" : ""}`}>
                      PDF
                    </button>
                    {onPayment && bill.netTotal > 0 && !bill.sourceRubberExportId && <button type="button" disabled={deleting || Boolean(paymentBlockReason)} title={paymentBlockReason ?? "การจ่าย"} onClick={() => onPayment(bill)} className="focus-ring min-h-10 rounded-md bg-river px-3 text-sm font-semibold text-white disabled:opacity-40">การจ่าย</button>}
                    {linkedPurchase && <details name="purchase-bill-actions" className="rounded-md border border-black/15">
                      <summary aria-label="จัดการบิล" title="จัดการบิล" className="focus-ring flex min-h-10 cursor-pointer list-none items-center px-3">🛠️ ▾</summary>
                      <div className="flex flex-col gap-2 border-t border-black/10 p-2">
                        <button type="button" disabled={actionsDisabled} onClick={() => onEdit(bill)} className="focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-amber px-3 text-sm font-semibold text-white shadow-sm hover:bg-amber/90 disabled:opacity-45">ขอแก้ไข</button>
                        <button type="button" disabled={!onRequestCancellation || deleting || bill.approvalPending || bill.syncStatus !== "synced" || retryDisabled}
                          onClick={() => onRequestCancellation?.(bill)} className="focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-danger px-3 text-sm font-semibold text-white shadow-sm hover:bg-danger/90 disabled:opacity-45">ขอยกเลิกบิล</button>
                        {actionBlockReason && <p className="max-w-xs whitespace-normal text-pretty text-xs text-ink/70">{actionBlockReason}</p>}
                      </div>
                    </details>}
                    {!bill.sourceRubberExportId && !linkedPurchase && <button
                      type="button"
                       title={actionTitle ?? "แก้ไข"}
                       aria-label={actionTitle ?? "แก้ไข"}
                      disabled={actionsDisabled}
                      onClick={() => onEdit(bill)}
                       className={cn("focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-amber px-3 text-sm font-semibold text-white shadow-sm hover:bg-amber/90", actionsDisabled && "cursor-not-allowed opacity-45")}
                    >
                       แก้
                    </button>}
                    {hasSyncProblem ? (
                      <button
                        type="button"
                        title={discardTitle}
                        aria-label={bill.canDiscardSyncFailure === false ? discardTitle : "ทิ้งรายการค้างในเครื่อง"}
                        disabled={discardBlocked}
                        onClick={() => onDiscardLocal(bill)}
                        className={`focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-danger px-3 text-sm font-semibold text-white shadow-sm hover:bg-danger/90 ${discardBlocked ? "cursor-not-allowed opacity-45" : ""}`}
                      >
                        <Trash2 size={16} /> {bill.canDiscardSyncFailure === false ? "อยู่ในคิวกลาง" : "ทิ้งรายการค้าง"}
                      </button>
                    ) : !linkedPurchase ? (
                      <button type="button" title={deleting ? "กำลังดำเนินการ..." : deleteBlockReason ?? "ลบ"} aria-label={deleting ? "กำลังดำเนินการ..." : deleteBlockReason ?? "ลบ"}
                        disabled={deleteDisabled} onClick={() => onDelete(bill)}
                        className={`focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-danger px-3 text-sm font-semibold text-white shadow-sm hover:bg-danger/90 ${deleteDisabled ? "cursor-not-allowed opacity-45" : ""}`}>
                        <Trash2 size={16} />
                      </button>
                    ) : null}
                    {bill.syncStatus === "failed" && (
                      <button
                        type="button"
                        onClick={() => onRetry(bill)}
                        disabled={retryDisabled}
                        className="rounded-md bg-river px-2 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
                      >
                        ลองซิงก์อีกครั้ง
                      </button>
                    )}
                    {hasSyncProblem && bill.canRestartDelete && onRestartDelete && (
                      <button type="button" disabled={retryDisabled} onClick={() => onRestartDelete(bill)}
                        className="focus-ring rounded-md bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-45">ขอลบใหม่</button>
                    )}
                  </div>
                </td>
                <td>
                  {bill.approvalPending && bill.syncStatus === "synced" ? (
                    <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">รออนุมัติ</span>
                  ) : (
                    <SyncStatusBadge status={bill.syncStatus} errorMessage={bill.syncErrorMessage} pendingLabel={bill.syncErrorMessage} />
                  )}
                </td>
                <td>
                  <div className="flex flex-col items-start gap-1">
                    <span>{proposal?.customerName ?? bill.customerName}</span>
                    {bill.purchaseFsc?.kind === "fsc" && bill.purchaseFsc.contactPhone && <span className="text-xs text-ink/60 tabular-nums">เบอร์ติดต่อ FSC {bill.purchaseFsc.contactPhone}</span>}
                    {bill.sourceRubberExportId && (
                      <>
                        <span className="rounded-full bg-mint px-2 py-0.5 text-xs font-bold text-ink">รับจากสาขา</span>
                        <span className="text-xs text-ink/60 tabular-nums">
                          อายุตอนรับ {formatRubberAge(bill.receivedAgeHours ?? null)}
                          {bill.receivedAgeIsEstimated ? " · ประมาณการ" : ""}
                        </span>
                      </>
                    )}
                    {bill.inputMethod === "ocr" && (
                      <span className="w-fit rounded-full bg-river/10 px-2 py-0.5 text-xs font-bold text-river">เพิ่มด้วย OCR</span>
                    )}
                  </div>
                </td>
                <td className="font-semibold">
                  <div className="flex flex-col gap-1">
                    <span>{getDisplayBillNo(bill)}</span>
                    {!bill.serverBillNo && !bill.billNumbering && <span className="text-xs font-normal text-ink/55">{bill.localBillNo}</span>}
                    {bill.approvalPending && (
                      <span
                        className="w-fit rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800"
                        title={bill.approvalReasons?.map((reason) => {
                          if (reason === "locked_correction") return "บิลติดล็อกเอกสาร ต้องรอ System Manager หรือ Super Admin ตรวจสอบ";
                          if (reason === "currency_correction") return "แก้สกุลเงินที่ยืนยันแล้ว";
                          if (reason === "price") return "ราคาเกินเพดาน";
                          if (reason === "non_current_date") return "วันที่ไม่ใช่วันปัจจุบัน";
                          return "พ้นเวลาที่กำหนด";
                        }).join(", ")}
                      >
                        รออนุมัติ{bill.approvalOperation === "create" ? "สร้างบิล" : bill.approvalOperation === "delete"
                          ? bill.approvalReasons?.includes("locked_correction") ? "ยกเลิกบิล" : "ลบ" : "แก้ไข"}
                        {bill.approvalReasons?.length
                          ? ` · ${bill.approvalReasons.map((reason) => {
                            if (reason === "locked_correction") return "บิลติดล็อก";
                            if (reason === "currency_correction") return "สกุลเงิน";
                            if (reason === "price") return "ราคา";
                            if (reason === "non_current_date") return "วันที่";
                            return "เวลา";
                          }).join("+")}`
                          : ""}
                      </span>
                    )}
                    {bill.reportLockNo && (
                      <span className="w-fit rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700" title={`ล็อกโดยรายงาน ${bill.reportLockNo}`}>
                        รายงาน {bill.reportLockNo}
                      </span>
                    )}
                    {bill.transferLockId && (
                      <span className="w-fit rounded-full bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-700" title="อยู่ในรายการโอนเงิน">
                        อยู่ในรายการโอน
                      </span>
                    )}
                  </div>
                </td>
                <td>{proposal?.billDate ?? bill.billDate}</td>
                <td>{formatBillTimestamp(bill.clientCreatedAt)}</td>
                <td>{bill.createdByName?.trim() || "ไม่ระบุ"}</td>
                <td>{purchaseProductLabel(bill.productType)}</td>
                <td className="tabular-nums">{formatNumber(proposal?.netWeight ?? bill.netWeight)}</td>
                <td className="tabular-nums">{formatNumber(proposal?.netRubberValue ?? bill.rubberValue)}</td>
                <td className="tabular-nums">{formatNumber(proposal?.averagePrice ?? bill.price)}</td>
                <td className="tabular-nums">{formatNumber(proposal?.deductionTotal ?? bill.deductionTotal)}</td>
                <td className="tabular-nums">{formatNumber(proposal?.netTotal ?? bill.netTotal)}</td>
              </tr>
              );
            })}
            {visibleBills.length === 0 && (
              <tr>
                <td colSpan={13} className="py-8 text-center text-ink/50">
                  ยังไม่มีบิลในสาขานี้
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <TablePagination
        totalItems={bills.length}
        page={currentPage}
        pageSize={pageSize}
        onPageChange={onPageChange}
        hasMore={hasMore}
        isLoadingMore={isLoadingMore}
      />
    </>
  );
}
