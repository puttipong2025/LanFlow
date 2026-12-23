import { IncomeExpenseOfflineHistory } from "./IncomeExpenseOfflineHistory";
import { persistIncomeExpenseSubmissions } from "@/lib/income-expense/persist-submissions";
import { ArrowRightLeft, ExternalLink, Eye, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { runBlockingEdit } from "@/lib/run-blocking-edit";
import { parseSaleDetailResponse } from "@/lib/income-expense/sale-detail-response";
import { useEffect, useRef, useState } from "react";
import { formatCurrency } from "@/lib/format";
import { formatPayrollCurrency } from "@/lib/time-tracking/format";
import { IncomeExpenseStockShortageError, useIncomeExpense } from "@/hooks/useIncomeExpense";
import { getIncomeExpenseApprovalReasons, useIncomeExpenseApprovals } from "@/hooks/useIncomeExpenseApprovals";
import { useCashBranchTransfers } from "@/hooks/useCashBranchTransfers";
import { useCashTransferPdfShare } from "@/hooks/useCashTransferPdfShare";
import { useBranchTransferReceipts } from "@/hooks/useBranchTransferReceipts";
import { useLocations } from "@/hooks/useLocations";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { bangkokDateString } from "@/lib/bangkok-date";
import { usePerRecordSyncRetry } from "@/hooks/usePerRecordSyncRetry";
import { getOfflineSyncedActionBlockReason, getIncomeExpenseSyncActionBlockReason, canDeleteUnsubmittedRecord } from "@/lib/record-action-locks";
import { canAccessSourceLocation, canManageSystemFeatures } from "@/lib/permissions";
import {
  buildSaleReceiptModel,
  getSaleReceiptShareBlockReason,
  renderSaleReceiptHtml,
} from "@/lib/income-expense/sale-receipt";
import { receiptPdfFilename } from "@/lib/rubber-bills/print-receipt";
import { authFetch } from "@/lib/auth-fetch";
import {
  cashTransferReference,
  renderCashTransferReceiptHtml,
} from "@/lib/cash-branch-transfer-receipt";
import { useSharePdf } from "@/hooks/useSharePdf";
import type { RequestBranchCreate } from "@/hooks/useBranchCreateGuard";
import { isDeviceOnline } from "@/lib/connectivity";
import type { CashBranchTransfer, IncomeExpense, Location, Profile } from "@/types";
import { IconButton } from "@/components/shared/IconButton";
import { SyncStatusBadge } from "@/components/shared/SyncStatusBadge";
import { TablePagination, TablePageSizeSelect } from "@/components/shared/TablePagination";
import { CashBranchTransferCreateModal, CashBranchTransferDetails, CashBranchTransferReceiveModal } from "./CashBranchTransferModal";
import { BranchTransferReceiptButton, BranchTransferReceiptQueue } from "./BranchTransferReceiptQueue";
import { CashTransferDetailFallback } from "./CashTransferDetailFallback";
import { getIncomeExpenseDisplayNo } from "./income-expense-display";
import { IncomeExpenseApprovalModal } from "./IncomeExpenseApprovalModal";
import { RubberExportPaymentQueue } from "./RubberExportPaymentQueue";
import { IncomeExpenseModal } from "./IncomeExpenseModal";
import { IncomeCurrencyActions, IncomeCurrencyAmount, IncomePaymentDialog } from "./IncomeCurrencyActions";
import { CurrencyExchangeModal } from "./CurrencyExchangeModal";
import { SharePdfWaitingModal } from "@/components/shared/SharePdfWaitingModal";
import { ModalShell } from "@/components/shared/ModalShell";
import { appSwal, runBlockingAction, swalButtonClasses } from "@/lib/swal";
import { IncomeExpenseBackgroundDelete, IncomeExpenseBackgroundNotices } from "./IncomeExpenseBackgroundStatus";
function getReportLockReason(reportLockNo?: string | null) {
  return reportLockNo
    ? `ล็อกโดยรายงาน ${reportLockNo} — ต้องลบรายงานล่าสุดตามลำดับก่อน`
    : null;
}

export function IncomeExpenseModule({
  selectedLocation,
  profile,
  requestBranchCreate,
  onOpenMoneyTransferSource,
  onOpenRubberBillSource,
  onOpenRubberExportSource,
  onOpenTimeTrackingSource,
}: {
  selectedLocation: Location;
  profile: Profile;
  requestBranchCreate: RequestBranchCreate;
  onOpenMoneyTransferSource?: (transferId: string, locationId: string) => void;
  onOpenRubberBillSource?: (locationId: string, billDate?: string, product?: "rubber" | "cassava" | "dried_cassava") => void;
  onOpenRubberExportSource?: (exportId: string, locationId: string, product?: "rubber" | "cassava" | "dried_cassava") => void;
  onOpenTimeTrackingSource?: (sourceId: string, sourceType: "time_tracking_withdrawal" | "time_tracking_withdrawal_adjustment" | "payroll_slip") => void;
}) {
  const pdfShare = useSharePdf();
  const cashPdfShare = useCashTransferPdfShare(profile.id, selectedLocation.id);
  const cashCreateContextRef = useRef({ ownerUserId: profile.id, locationId: selectedLocation.id });
  if (cashCreateContextRef.current.ownerUserId !== profile.id || cashCreateContextRef.current.locationId !== selectedLocation.id) {
    cashCreateContextRef.current = { ownerUserId: profile.id, locationId: selectedLocation.id };
  }
  const cashCreateContext = cashCreateContextRef.current;
  const [mode, setMode] = useState<"latest" | "pending_approval" | "sync_problems">("latest");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search), 400);
    return () => window.clearTimeout(timeout);
  }, [search]);
  const {
    transactions,
    addTransaction,
    updateTransaction,
    syncTransaction,
    deleteTransaction,
    discardFailedTransaction,
    hasMore,
    isLoadingMore,
    loadMore,
    isLoading,
    isError,
    pendingApprovalCount, offlineHistory,
  } = useIncomeExpense(selectedLocation.id, profile.id, { mode, search: debouncedSearch });
  const isOnline = useOnlineStatus();
  const branchTransferEligibilityRef = useRef({ locationId: selectedLocation.id, allowed: false });
  branchTransferEligibilityRef.current = {
    locationId: selectedLocation.id,
    allowed: isOnline && canAccessSourceLocation(profile, selectedLocation.id),
  };
  const canManageSystem = canManageSystemFeatures(profile);
  const [cashReceiptId, setCashReceiptId] = useState<string | null>(null);
  const [rexPayment, setRexPayment] = useState<{ id: string; cancelOnly?: boolean } | null>(null);
  const [branchReceiptId, setBranchReceiptId] = useState<string | null>(null);
  const [cashDetailsId, setCashDetailsId] = useState<string | null>(null);
  const [cashEditingId, setCashEditingId] = useState<string | null>(null);
  const {
    keywords: approvalKeywords,
    settings: approvalSettings,
    submitForApprovalIfNeeded,
    validateLocalCreate,
  } = useIncomeExpenseApprovals();
  const activeCashDetailId = cashReceiptId ?? cashDetailsId ?? cashEditingId;
  const cashTransfers = useCashBranchTransfers(profile.id, selectedLocation.id, activeCashDetailId);
  const branchReceipts = useBranchTransferReceipts(profile.id, selectedLocation.id, branchReceiptId);
  const { locations } = useLocations();
  const pendingCashReceipts = cashTransfers.pendingTransfers;
  const pendingBranchReceipts = branchReceipts.pendingTransfers;
  const { retrySyncEvent, isRetrying } = usePerRecordSyncRetry(selectedLocation.id, profile.id);
  const ledgerTransactions = transactions;
  const nextNumber = String(transactions.length + 1);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalType, setModalType] = useState<"income" | "expense">("income");
  const [editingTransaction, setEditingTransaction] = useState<IncomeExpense | null>(null);
  const [viewingSaleBill, setViewingSaleBill] = useState<IncomeExpense | null>(null);
  const [salePayment, setSalePayment] = useState<IncomeExpense | null>(null);
  const [exchange, setExchange] = useState<IncomeExpense | "new" | null>(null);
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalRequestId, setApprovalRequestId] = useState<string | undefined>();
  const [deletingTransactionId, setDeletingTransactionId] = useState<string | null>(null);
  const [backgroundDelete, setBackgroundDelete] = useState<IncomeExpense | null>(null);
  const [discardTransaction, setDiscardTransaction] = useState<IncomeExpense | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deletingCashTransferId, setDeletingCashTransferId] = useState<string | null>(null);
  const [branchTransferModalOpen, setBranchTransferModalOpen] = useState(false);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
    setModalOpen(false); setSalePayment(null); setExchange(null); setEditingTransaction(null); setViewingSaleBill(null); setSaveError(null);
  }, [profile.id, selectedLocation.id]);
  const filteredTransactions = ledgerTransactions;
  const totalPages = Math.max(Math.ceil(filteredTransactions.length / pageSize), 1);
  const currentPage = Math.min(page, totalPages);
  const visibleTransactions = filteredTransactions.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  useEffect(() => {
    if (filteredTransactions.length < page * pageSize && hasMore && !isLoadingMore) {
      void loadMore();
    }
  }, [filteredTransactions.length, hasMore, isLoadingMore, loadMore, page, pageSize]);

  async function openAdd(type: "income" | "expense") {
    const approval = await requestBranchCreate();
    if (cashCreateContextRef.current !== cashCreateContext || approval?.locationId !== selectedLocation.id) return;
    setModalType(type);
    setEditingTransaction(null);
    setModalOpen(true);
  }

  async function loadSaleBillDetails(transaction: IncomeExpense, signal?: AbortSignal) {
    if (transaction.billOption !== "บิลขาย" || transaction.saleLines) return transaction;
    const response = await authFetch(`/api/lanflow/income-expense/${transaction.id}`, { signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof data?.error === "string" ? data.error : "โหลดรายการบิลขายไม่สำเร็จ");
    }
    const detail = parseSaleDetailResponse(data, transaction);
    if (!detail) throw new Error("รูปแบบรายละเอียดบิลขายไม่ถูกต้อง กรุณาลองใหม่");
    return {
      ...transaction,
      ...detail,
      number: detail.serverBillNo,
      currencyPayment: detail.currencyPayment ?? transaction.currencyPayment,
    } satisfies IncomeExpense;
  }

  async function openSaleDetails(transaction: IncomeExpense) {
    try {
      const detail = await loadSaleBillDetails(transaction);
      if (cashCreateContextRef.current === cashCreateContext) setViewingSaleBill(detail);
    } catch (error) {
      if (cashCreateContextRef.current === cashCreateContext) toast.error(error instanceof Error ? error.message : "โหลดรายการบิลขายไม่สำเร็จ");
    }
  }

  async function openEdit(transaction: IncomeExpense) {
    const blockReason = getActionBlockReason(transaction);
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    try {
      if (transaction.currencyPayment?.kind === "exchange") { setEditingTransaction(transaction); setExchange(transaction); return; }
      const detailedTransaction = transaction.billOption === "บิลขาย" && !transaction.saleLines
        ? await runBlockingEdit(signal => loadSaleBillDetails(transaction, signal)) : transaction;
      if (cashCreateContextRef.current !== cashCreateContext) return;
      setSaveError(null);
      setModalType(detailedTransaction.type);
      setEditingTransaction(detailedTransaction);
      setModalOpen(true);
    } catch (error) {
      if (cashCreateContextRef.current === cashCreateContext) toast.error(error instanceof Error ? error.message : "โหลดรายการบิลขายไม่สำเร็จ");
    }
  }

  function getActionBlockReason(transaction: IncomeExpense, action: "edit" | "delete" = "edit") {
    if (transaction.approvalPending) return "รายการนี้กำลังรออนุมัติการเปลี่ยนแปลง";
    const reportLockReason = getReportLockReason(transaction.reportLockNo);
    if (reportLockReason) return reportLockReason;
    if (transaction.relationLockReason) return transaction.relationLockReason;
    return getIncomeExpenseSyncActionBlockReason(transaction, action) ?? getOfflineSyncedActionBlockReason(transaction, isOnline);
  }

  async function openBranchTransfer() {
    if (!isOnline) {
      toast.error("การโยกเงินไปสาขาอื่นต้องออนไลน์ก่อน");
      return;
    }
    const approval = await requestBranchCreate({ requiresOnline: true });
    const currentEligibility = branchTransferEligibilityRef.current;
    if (
      approval?.locationId !== currentEligibility.locationId
      || !isDeviceOnline()
      || !currentEligibility.allowed
    ) return;
    setBranchTransferModalOpen(true);
  }

  async function confirmDelete(transaction: IncomeExpense) {
    if (deletingTransactionId) return;
    const blockReason = getActionBlockReason(transaction, "delete");
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    if (transaction.billOption !== "บิลขาย") {
      setBackgroundDelete(transaction);
      return;
    }
    const dateApprovalNotice = approvalSettings?.nonCurrentDateRequiresApproval
      && transaction.txDate !== bangkokDateString()
      ? "\nรายการต่างวันจะถูกส่งขออนุมัติก่อนลบ"
      : "";
    if (window.confirm(`ลบรายการ ${transaction.number} ใช่ไหม?${dateApprovalNotice}`)) {
      const likelyNeedsApproval = getIncomeExpenseApprovalReasons(
        approvalKeywords,
        approvalSettings,
        transaction,
      ).length > 0;
      setDeletingTransactionId(transaction.clientTempId);
      try {
        await runBlockingAction(
          likelyNeedsApproval ? "กำลังส่งคำขอลบ..." : "กำลังลบรายการ...",
          async () => {
            const approvalResult = await submitForApprovalIfNeeded(transaction, "delete");
            if (approvalResult.requiresApproval) {
              toast.info("ส่งคำขอลบบิลเพื่อรออนุมัติแล้ว");
              return;
            }
            await deleteTransaction({
              clientTempId: transaction.clientTempId,
              deletedByName: profile.name,
              deletedByPhone: profile.phone,
            });
          },
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "ลบรายการไม่สำเร็จ");
      } finally {
        setDeletingTransactionId(null);
      }
    }
  }

  async function retryFailedSync(transaction: IncomeExpense) {
    try {
      const result = await retrySyncEvent({ entity: "income_expense", id: transaction.clientTempId });
      if (result !== "silent") toast.success("ซิงก์รายการสำเร็จ");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ซิงก์รายการไม่สำเร็จ");
    }
  }

  async function confirmDiscardFailed(transaction: IncomeExpense) {
    if (deletingTransactionId) return;
    if (!isOnline) {
      toast.error("ทิ้งรายการค้างได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    setDiscardTransaction(transaction);
  }

  function saleReceiptDocument(transaction: IncomeExpense) {
    const referenceNo = transaction.serverBillNo;
    if (!referenceNo) throw new Error("บิลขายยังไม่มีเลขบิลส่วนกลาง");
    return {
      html: renderSaleReceiptHtml(buildSaleReceiptModel(transaction, selectedLocation)),
      filename: receiptPdfFilename("LanFlow-sale-bill", referenceNo),
    };
  }

  function showSaleReceiptDelivery(delivery: "shared" | "downloaded" | "cancelled") {
    if (delivery === "shared") toast.success("แชร์ PDF บิลขายแล้ว");
    if (delivery === "downloaded") {
      toast.success("แชร์บนอุปกรณ์นี้ไม่ได้ จึงดาวน์โหลด PDF แทน");
    }
  }

  function persistSubmittedTransactions(submittedTransactions: IncomeExpense[]) {
    return persistIncomeExpenseSubmissions(submittedTransactions, {
      editing: editingTransaction,
      approve: submitForApprovalIfNeeded, update: updateTransaction, create: addTransaction, validateLocalCreate,
    });
  }

  function showPersistSummary(
    pendingApprovalCount: number,
    persistedCount: number
  ) {
    if (pendingApprovalCount > 0) {
      toast.info(`ส่งคำขออนุมัติ ${pendingApprovalCount} รายการแล้ว`);
    }
    if (persistedCount > 0 && pendingApprovalCount > 0) {
      toast.success(`บันทึกรายการที่ไม่ต้องอนุมัติ ${persistedCount} รายการแล้ว`);
    }
  }

  async function shareSaleReceipt(transaction: IncomeExpense) {
    try {
      const detailedTransaction = await loadSaleBillDetails(transaction);
      if (cashCreateContextRef.current !== cashCreateContext) return;
      const blockReason = getSaleReceiptShareBlockReason(detailedTransaction, isOnline)
        ?? (pdfShare.busy ? "กำลังสร้าง PDF" : null);
      if (blockReason) {
        toast.error(blockReason);
        return;
      }
      const delivery = await pdfShare.sharePdf(() => saleReceiptDocument(detailedTransaction), () => cashCreateContextRef.current === cashCreateContext);
      if (cashCreateContextRef.current === cashCreateContext) showSaleReceiptDelivery(delivery);
    } catch (error) {
      if (cashCreateContextRef.current === cashCreateContext) toast.error(error instanceof Error ? error.message : "สร้าง PDF บิลขายไม่สำเร็จ");
    }
  }

  async function submitSaleBill(
    submittedTransactions: IncomeExpense[]
  ) {
    try {
      const { pendingApprovalCount, persistedTransactions, persistError } =
        await persistSubmittedTransactions(submittedTransactions);
      if (cashCreateContextRef.current !== cashCreateContext) return !persistError;
      showPersistSummary(pendingApprovalCount, persistedTransactions.length);
      if (persistError) throw persistError;
      if (pendingApprovalCount > 0) {
        setModalOpen(false);
        return true;
      }

      const syncResult = persistedTransactions[0]
        ? await syncTransaction(persistedTransactions[0])
        : undefined;
      if (cashCreateContextRef.current !== cashCreateContext) return true;
      if (syncResult?.status === "pending_approval") {
        toast.info("ส่งคำขออนุมัติ 1 รายการแล้ว");
        setModalOpen(false);
        return true;
      }
      if (syncResult?.status !== "synced") throw new Error("ไม่พบบิลขายหลังซิงก์");
      setModalOpen(false);
      toast.success("บันทึกบิลขายแล้ว");
      if (selectedLocation.kipSettings?.visible && submittedTransactions[0].cost > 0 && !editingTransaction && syncResult.receipt) setSalePayment({ ...submittedTransactions[0], ...syncResult.receipt, syncStatus: "synced" });
      return true;
    } catch (error) {
      if (cashCreateContextRef.current !== cashCreateContext) return false;
      if (error instanceof IncomeExpenseStockShortageError) {
        await appSwal.fire({
          title: "สินค้าในสต็อกไม่พอ",
          text: error.shortages.length > 0
            ? error.shortages.map((item) => (
                `${item.productName}: ขอ ${item.requestedQuantity} · คงเหลือ ${item.availableQuantity}`
              )).join("\n")
            : "สินค้าอย่างน้อยหนึ่งรายการมีจำนวนไม่พอ",
          icon: "warning",
          confirmButtonText: "ตกลง",
          customClass: { ...swalButtonClasses, htmlContainer: "whitespace-pre-line text-left text-pretty" },
        });
      } else {
        toast.error(error instanceof Error ? error.message : "บันทึกหรือซิงก์บิลขายไม่สำเร็จ");
      }
      return false;
    }
  }

  async function shareCashTransferById(transferId: string) {
    if (!isOnline) {
      toast.error("แชร์ PDF รายละเอียดเงินสดได้เมื่อออนไลน์");
      return;
    }
    await cashPdfShare.share(async (signal) => {
      const transfer = await cashTransfers.loadDetail(transferId, signal);
      const sourceLocationName = locations.find((location) => location.id === transfer.locationId)?.name
        ?? (transfer.locationId === selectedLocation.id ? selectedLocation.name : "ไม่ทราบสาขา");
      return {
        html: renderCashTransferReceiptHtml(transfer, sourceLocationName),
        filename: receiptPdfFilename("LanFlow-cash-transfer", cashTransferReference(transfer.id)),
      };
    });
  }

  function getCashDeletePermissionReason(sourceLocationId: string) {
    const isSourceAdmin = profile.role === "admin" && profile.locationIds.includes(sourceLocationId);
    return !canManageSystem && !isSourceAdmin
      ? "เฉพาะผู้ดูแลสาขาต้นทางหรือผู้จัดการระบบเท่านั้น"
      : null;
  }

  function cashDeleteBlockReason(transfer: CashBranchTransfer) {
    const reportLockReason = getReportLockReason(transfer.reportLockNo);
    if (reportLockReason) return reportLockReason;
    if (!isOnline) return "การลบรายการโยกเงินต้องออนไลน์";
    return getCashDeletePermissionReason(transfer.locationId);
  }

  async function confirmCashDelete(transfer: CashBranchTransfer) {
    if (deletingCashTransferId) return;
    const blockReason = cashDeleteBlockReason(transfer);
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    const warning = transfer.status === "received"
      ? "ปลายทางยืนยันยอดแล้ว ระบบอาจส่งคำขอลบให้ผู้จัดการอนุมัติ ดำเนินการต่อใช่ไหม?"
      : "ลบรายการโยกเงินนี้ถาวรใช่ไหม?";
    if (!window.confirm(warning)) return;

    setDeletingCashTransferId(transfer.id);
    try {
      const result = await runBlockingAction(
        transfer.status === "received" && approvalSettings?.cashTransferDeleteRequiresApproval
          ? "กำลังส่งคำขอลบ..."
          : "กำลังลบรายการ...",
        () => cashTransfers.remove.mutateAsync(transfer.id),
      );
      if (result.status === "pending_approval") {
        toast.info("ส่งคำขอลบไปที่ ตั้งค่าและอนุมัติรับ-จ่าย แล้ว");
      } else {
        toast.success("ลบรายการโยกเงินแล้ว");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ลบรายการโยกเงินไม่สำเร็จ");
    } finally {
      setDeletingCashTransferId(null);
    }
  }

  async function confirmCashDeleteById(transferId: string) {
    try {
      await confirmCashDelete(await cashTransfers.loadDetail(transferId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "โหลดรายละเอียดเงินสดไม่สำเร็จ");
    }
  }

  return (
    <section className="space-y-4">
      <IncomeExpenseBackgroundNotices key={`${profile.id}:${selectedLocation.id}`} ownerUserId={profile.id} locationId={selectedLocation.id} />
      {discardTransaction && <IncomeExpenseBackgroundDelete discard number={discardTransaction.localBillNo}
        onClose={() => setDiscardTransaction(null)} onConfirm={() => discardFailedTransaction(discardTransaction.clientTempId)} />}
      {backgroundDelete && <IncomeExpenseBackgroundDelete number={backgroundDelete.number} localOnly={canDeleteUnsubmittedRecord(backgroundDelete)}
        onClose={() => setBackgroundDelete(null)} onConfirm={() => deleteTransaction({
          clientTempId: backgroundDelete.clientTempId, deletedByName: profile.name, deletedByPhone: profile.phone,
        })} />}
      <div className="flex flex-col items-start gap-3 rounded-md border border-black/10 bg-white p-3 shadow-panel sm:p-4">
        <div>
          <h2 className="text-balance text-lg font-bold text-ink">CRUD รายรับ-รายจ่าย · {selectedLocation.name}</h2>
          <p className="text-pretty text-sm text-ink/60">เพิ่มผ่าน modal และจัดการรายการจากตาราง</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {selectedLocation.kipSettings?.visible && <button type="button" disabled={!isOnline} onClick={async () => { const approval = await requestBranchCreate(); if (cashCreateContextRef.current === cashCreateContext && approval?.locationId === selectedLocation.id) { setEditingTransaction(null); setExchange("new"); } }} className="focus-ring min-h-10 rounded-md bg-river px-3 text-sm font-semibold text-white disabled:opacity-40">แลกเงิน</button>}
          <button
            type="button"
            onClick={() => void openAdd("income")}
            className="focus-ring flex h-10 w-full items-center justify-center gap-2 rounded-md bg-leaf px-4 text-sm font-semibold text-white sm:w-auto"
          >
            <Plus size={18} />
            เพิ่มรายรับ
          </button>
          <button
            type="button"
            onClick={() => void openAdd("expense")}
            className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-clay px-3 text-sm font-semibold text-white hover:bg-clay/90"
          >
            <Plus size={18} />
            เพิ่มรายจ่าย
          </button>
          {canAccessSourceLocation(profile, selectedLocation.id) && (
            <button
              type="button"
              onClick={() => void openBranchTransfer()}
              disabled={!isOnline}
              title={isOnline ? "โยกเงินไปสาขาอื่น" : "โยกเงินต้องออนไลน์ก่อน"}
              className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-river px-3 text-sm font-semibold text-white hover:bg-river/90 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <ArrowRightLeft size={18} />
              {isOnline ? "โยกเงินไปสาขาอื่น" : "โยกเงินใช้ได้เมื่อออนไลน์"}
            </button>
          )}
          {pendingCashReceipts.length > 0 && (
            <button type="button" disabled={!isOnline} onClick={() => setCashReceiptId(pendingCashReceipts[0]?.id ?? null)} className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-amber px-3 text-sm font-semibold text-white hover:bg-amber/90 disabled:cursor-not-allowed disabled:bg-slate-300">
              <ArrowRightLeft size={18} /> รอรับเงิน ({cashTransfers.pendingTotal})
            </button>
          )}
          <BranchTransferReceiptButton online={isOnline} total={branchReceipts.pendingTotal} firstId={pendingBranchReceipts[0]?.id} onOpen={setBranchReceiptId} />
        </div>
      </div>

      {cashTransfers.pendingError && (
        <section role="alert" aria-label={cashTransfers.pendingError} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-clay/30 bg-clay/10 p-3">
          <p className="font-semibold text-clay">{cashTransfers.pendingError}</p>
          <button type="button" onClick={() => void cashTransfers.retryPending()} disabled={!isOnline}
            aria-label="ลองใหม่สำหรับคิวรอรับเงินสด" className="focus-ring rounded-md bg-river px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
            ลองใหม่
          </button>
        </section>
      )}
      {pendingCashReceipts.length > 0 && (
        <section className="rounded-md border border-amber/40 bg-amber/10 p-3">
          <h3 className="font-bold text-ink">คิวรอตรวจรับเงินสด</h3>
          <div className="mt-2 space-y-2">
            {pendingCashReceipts.map((transfer) => <button key={transfer.id} type="button" data-transfer-id={transfer.id} disabled={!isOnline} onClick={() => setCashReceiptId(transfer.id)} className="flex w-full items-center justify-between rounded bg-amber px-3 py-2 text-left text-sm text-white hover:bg-amber/90 disabled:opacity-60"><span>จาก {transfer.createdByName} · {formatCurrency(transfer.sentTotal)}</span><span className="font-semibold">ตรวจรับ</span></button>)}
          </div>
          {cashTransfers.pendingTotal > pendingCashReceipts.length && <p className="mt-2 text-xs text-ink/60">แสดง 20 รายการที่เก่าที่สุดจาก {cashTransfers.pendingTotal} รายการค้าง</p>}
        </section>
      )}
      <RubberExportPaymentQueue key={selectedLocation.id} ownerUserId={profile.id} locationId={selectedLocation.id}
        online={isOnline} selectedId={rexPayment?.id ?? null} cancelOnly={rexPayment?.cancelOnly} onSelect={id => setRexPayment(id ? { id } : null)} />
      <BranchTransferReceiptQueue
        online={isOnline} transfers={pendingBranchReceipts} total={branchReceipts.pendingTotal}
        pendingError={branchReceipts.pendingError} retryPending={branchReceipts.retryPending}
        selectedId={branchReceiptId} detail={branchReceipts.detail} detailError={branchReceipts.detailError}
        retryDetail={branchReceipts.retryDetail} onOpen={setBranchReceiptId} onClose={() => setBranchReceiptId(null)}
        onReceive={(revisionNo) => branchReceipts.receive.mutateAsync({ id: branchReceiptId!, revisionNo })}
      />

      <section className="rounded-md border border-black/10 bg-white p-4 shadow-panel">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-wrap gap-2" role="group" aria-label="มุมมองรายการรับ-จ่าย">
            {([
              ["latest", "รายการล่าสุด"],
              ["pending_approval", "รออนุมัติ"],
              ["sync_problems", "ซิงก์มีปัญหา"],
            ] as const).filter(([value]) => value !== "pending_approval" || canManageSystem).map(([value, label]) => (
              <button key={value} type="button" onClick={() => { setMode(value); setPage(1); }} aria-pressed={mode === value}
                className={`focus-ring rounded-md px-3 py-2 text-sm font-semibold ${mode === value ? "bg-river text-white" : "bg-field text-ink hover:bg-river/10"}`}>
                {label}{value === "pending_approval" && pendingApprovalCount > 0 ? ` (${pendingApprovalCount})` : ""}
              </button>
            ))}
          </div>
          <TablePageSizeSelect
            pageSize={pageSize}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
          <label className="flex items-center gap-2 text-sm font-semibold text-ink">
            ค้นหา:
            <input
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="เลขที่ วันที่ รายการ หมวด หรือผู้สร้างรายการ"
              aria-describedby="income-expense-search-help"
              className="focus-ring h-10 w-full rounded-md border border-black/20 bg-white px-3 sm:w-64"
            />
          </label>
        </div>
        <p id="income-expense-search-help" className="-mt-2 mb-3 text-xs text-ink/55">{isOnline ? "ค้นหาทั้งประวัติเมื่อออนไลน์" : "ค้นหาเฉพาะสำเนาและงานค้างในเครื่อง"} · ไม่ค้นตามจำนวนเงิน</p>
        {!isOnline && mode === "latest" && <IncomeExpenseOfflineHistory history={offlineHistory} />}
        {isLoading && <p role="status" aria-live="polite" className="mb-3 text-sm text-ink/60">กำลังโหลดรายการ…</p>}
        {isError && <p role="alert" className="mb-3 text-sm font-semibold text-clay">โหลดรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-black/10 text-left text-ink/60">
                <th className="py-2">จัดการ</th>
                <th>Sync</th>
                <th className="py-2">เลขที่</th>
                <th className="text-right">จำนวนเงิน</th>
                <th>รายการ</th>
                <th>วันที่</th>
                <th>ประเภท</th>
                <th>หมวด</th>
                <th>ผู้สร้างรายการ</th>
              </tr>
            </thead>
            <tbody>
              {visibleTransactions.map((transaction) => {
                const actionBlockReason = getActionBlockReason(transaction);
                const deleting = deletingTransactionId === transaction.clientTempId;
                const actionsDisabled = Boolean(actionBlockReason) || deleting;
                const deleteBlockReason = getActionBlockReason(transaction, "delete");
                const actionTitle = deleting ? "กำลังลบรายการ..." : actionBlockReason;
                const isSaleBill = transaction.billOption === "บิลขาย";
                const canDiscardFailed = (transaction.syncStatus === "failed" || transaction.syncStatus === "conflict") && !transaction.serverSubmissionAttempted && isOnline;
                const saleShareBlockReason = isSaleBill
                  ? !isOnline
                    ? "แชร์ PDF บิลขายได้เมื่อออนไลน์"
                    : transaction.approvalPending
                      ? "บิลนี้ยังรออนุมัติ จึงยังพิมพ์ไม่ได้"
                    : transaction.syncStatus !== "synced" || !transaction.serverBillNo
                      ? "กำลังรอให้บิลขายซิงก์สำเร็จ"
                      : pdfShare.busy
                        ? "กำลังสร้าง PDF"
                        : null
                  : null;
                const sourceLocationId = transaction.relationSourceLocationId ?? transaction.locationId;
                const cashTransferId = transaction.relationSourceId?.startsWith("cash:") ? transaction.relationSourceId.slice(5) : null;
                const cashDeleteReason = cashTransferId
                  ? getReportLockReason(transaction.reportLockNo)
                    ?? (!isOnline
                      ? "การลบรายการโยกเงินต้องออนไลน์"
                      : getCashDeletePermissionReason(sourceLocationId))
                  : null;
                const canOpenMoneyTransferSource = Boolean(
                  transaction.relationSourceType === "money_transfer" &&
                  transaction.relationSourceId &&
                  onOpenMoneyTransferSource &&
                  canAccessSourceLocation(profile, sourceLocationId)
                );
                const canOpenRubberBillSource = Boolean(
                  transaction.relationSourceType === "rubber_bill_daily" &&
                  onOpenRubberBillSource &&
                  canAccessSourceLocation(profile, sourceLocationId)
                );
                const canOpenRubberExportSource = Boolean(
                  transaction.relationSourceType === "rubber_export" &&
                  transaction.relationSourceId &&
                  onOpenRubberExportSource &&
                  canAccessSourceLocation(profile, sourceLocationId)
                );
                const canOpenTimeTrackingSource = Boolean(
                  (transaction.relationSourceType === "time_tracking_withdrawal" || transaction.relationSourceType === "time_tracking_withdrawal_adjustment" || transaction.relationSourceType === "payroll_slip") &&
                  transaction.relationSourceId &&
                  onOpenTimeTrackingSource &&
                  (profile.role === "admin" || profile.role === "super_admin")
                );
                const canOpenSource = Boolean(cashTransferId) || canOpenMoneyTransferSource || canOpenRubberBillSource || canOpenRubberExportSource || canOpenTimeTrackingSource;
                const openSourceLabel = transaction.relationSourceType === "rubber_export"
                  ? "ดูรายการส่งออกยาง"
                  : "เปิดรายการต้นทาง";

                function openRelationSource() {
                  if (cashTransferId) { setCashDetailsId(cashTransferId); return; }
                  if (canOpenMoneyTransferSource) {
                    onOpenMoneyTransferSource?.(transaction.relationSourceId!, sourceLocationId);
                    return;
                  }
                  if (canOpenRubberBillSource) {
                    onOpenRubberBillSource?.(sourceLocationId, transaction.relationSourceDate, transaction.productType);
                    return;
                  }
                  if (canOpenRubberExportSource) {
                    onOpenRubberExportSource?.(transaction.relationSourceId!, sourceLocationId, transaction.productType);
                    return;
                  }
                  if (canOpenTimeTrackingSource) {
                    onOpenTimeTrackingSource?.(
                      transaction.relationSourceId!,
                      transaction.relationSourceType as "time_tracking_withdrawal" | "time_tracking_withdrawal_adjustment" | "payroll_slip",
                    );
                  }
                }

                return (
                <tr key={transaction.id} className="border-b border-black/5 hover:bg-field/50">
                  <td className="py-3 pr-3">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <IncomeCurrencyActions transaction={transaction} location={selectedLocation} blockReason={actionBlockReason} loadDetails={loadSaleBillDetails} onSave={async changed => { const row = await updateTransaction(changed); if (changed.billOption === "บิลขาย") await syncTransaction(row); }} />
                      {canOpenSource && (
                        <button type="button" title={openSourceLabel} aria-label={openSourceLabel} onClick={openRelationSource}
                          className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-river text-white hover:bg-river/90">
                          <ExternalLink size={17} />
                        </button>
                      )}
                      {transaction.relationSourceType === "rubber_export" && transaction.relationSourceId && (
                        <button type="button" disabled={!isOnline} onClick={() => setRexPayment({ id: transaction.relationSourceId! })}
                          className="focus-ring rounded-md bg-actionSecondary/90 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">ดูค่าทำงาน/การจ่าย</button>
                      )}
                      {isSaleBill && !cashTransferId && (
                        <IconButton label="ดูรายละเอียดบิลขาย" onClick={() => void openSaleDetails(transaction)} tone="actionSecondary">
                          <Eye size={17} />
                        </IconButton>
                      )}
                      {cashTransferId && (
                        <IconButton label={cashPdfShare.busy ? "กำลังสร้าง PDF" : "แชร์ PDF รายละเอียดเงินสด 80 มม."}
                          visibleLabel="PDF" onClick={() => void shareCashTransferById(cashTransferId)}
                          tone="actionSecondary" disabled={!isOnline || cashPdfShare.busy}>
                          {null}
                        </IconButton>
                      )}
                      {transaction.relationSourceType === "rubber_export" && transaction.relationSourceId && (
                        <button type="button" disabled={!isOnline || Boolean(transaction.reportLockNo)} title={getReportLockReason(transaction.reportLockNo) ?? undefined} onClick={() => setRexPayment({ id: transaction.relationSourceId!, cancelOnly: true })}
                          className="focus-ring min-h-10 rounded-md bg-danger px-3 py-2 text-sm font-semibold text-white hover:bg-danger/90 disabled:opacity-50">ยกเลิกการจ่าย</button>
                      )}
                      {isSaleBill && !cashTransferId && (
                        <button type="button" onClick={() => void shareSaleReceipt(transaction)} disabled={Boolean(saleShareBlockReason)}
                          title={saleShareBlockReason ?? "แชร์ PDF บิลขาย 80 มม."}
                          aria-label={`แชร์ PDF บิลขาย ${transaction.serverBillNo ?? transaction.localBillNo}`}
                          className="focus-ring inline-flex h-10 items-center gap-1.5 rounded-md bg-actionSecondary px-3 text-sm font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-40">
                          PDF
                        </button>
                      )}
                      {!cashTransferId && (
                        <IconButton label={actionTitle ?? "แก้ไข"} visibleLabel="แก้" onClick={() => void openEdit(transaction)} tone="amber" disabled={actionsDisabled}>{null}</IconButton>
                      )}
                      {cashTransferId ? (
                        <IconButton label={cashDeleteReason ?? "ลบรายการโยกเงิน"}
                          onClick={() => void confirmCashDeleteById(cashTransferId)} tone="danger"
                          disabled={Boolean(cashDeleteReason) || deletingCashTransferId === cashTransferId}>
                          <Trash2 size={16} />
                        </IconButton>
                      ) : canDiscardFailed ? (
                        <IconButton
                          label={deleting ? "กำลังลบรายการ..." : "ลบรายการค้าง"}
                          onClick={() => void confirmDiscardFailed(transaction)}
                          tone="danger"
                          disabled={deleting}
                        >
                          <Trash2 size={16} />
                        </IconButton>
                      ) : (
                        <IconButton label={deleting ? "กำลังลบรายการ..." : deleteBlockReason ?? "ลบ"} onClick={() => void confirmDelete(transaction)} tone="danger" disabled={Boolean(deleteBlockReason) || deleting}>
                          <Trash2 size={16} />
                        </IconButton>
                      )}
                      {mode === "pending_approval" && transaction.approvalRequestId && (
                        <button type="button" onClick={() => { setApprovalRequestId(transaction.approvalRequestId); setApprovalModalOpen(true); }} className="focus-ring rounded-md bg-settings px-3 py-2 text-sm font-semibold text-white hover:bg-settings/90">
                          ตรวจคำขอ
                        </button>
                      )}
                      {(transaction.syncStatus === "failed" || transaction.syncStatus === "conflict") && (
                        <button type="button" onClick={() => void retryFailedSync(transaction)} disabled={!isOnline || isRetrying}
                          title="ลองซิงก์อีกครั้ง" aria-label="ลองซิงก์อีกครั้ง"
                          className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-md bg-river text-white disabled:cursor-not-allowed disabled:bg-slate-300">
                          <RefreshCw size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    {transaction.approvalPending ? (
                      <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">รออนุมัติ</span>
                    ) : (
                      <SyncStatusBadge status={transaction.syncStatus} errorMessage={transaction.syncErrorMessage} />
                    )}
                  </td>
                  <td className="py-3 font-semibold">
                    <div className="flex flex-col gap-1">
                      <span>{getIncomeExpenseDisplayNo(transaction)}</span>
                      {transaction.approvalPending && (
                        <span
                          className="w-fit rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800"
                          title={transaction.approvalReasons?.map((reason) => {
                            if (reason === "keyword") return "ตรงคำที่กำหนด";
                            if (reason === "amount_threshold") return "ยอดถึงเกณฑ์";
                            if (reason === "currency_correction") return "แก้สกุลเงินที่ยืนยันแล้ว";
                            return "วันที่ไม่ใช่วันปัจจุบัน";
                          }).join(", ")}
                        >
                          รออนุมัติ{transaction.approvalOperation === "create" ? "สร้าง" : transaction.approvalOperation === "update" ? "แก้ไข" : "ลบ"}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={transaction.type === "income" ? "text-right font-semibold text-leaf tabular-nums" : "text-right font-semibold text-clay tabular-nums"}>
                    {transaction.currencyPayment || transaction.cashEffects ? <IncomeCurrencyAmount transaction={transaction} /> : <>{transaction.type === "income" ? "+" : "-"}{transaction.relationSourceType === "payroll_slip"
                      ? formatPayrollCurrency(transaction.cost)
                      : formatCurrency(transaction.cost)}</>}
                  </td>
                  <td>
                    <div className="flex flex-col gap-1">
                      <span>{transaction.title}</span>
                      {transaction.relationLabel && (
                        <span className="w-fit rounded-full bg-river/10 px-2 py-0.5 text-[10px] font-bold text-river">
                          {transaction.relationLabel}
                        </span>
                      )}
                      {transaction.reportLockNo && (
                        <span
                          className="w-fit rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700"
                          title={getReportLockReason(transaction.reportLockNo) ?? undefined}
                        >
                          ล็อกโดย {transaction.reportLockNo}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="tabular-nums">{transaction.txDate}</td>
                  <td>{transaction.type === "income" ? "รายรับ" : "รายจ่าย"}</td>
                  <td>{transaction.billOption}</td>
                  <td>{transaction.createdByName} · {transaction.createdByPhone}</td>
                </tr>
                );
              })}
              {visibleTransactions.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-ink/50">
                    {search ? "ไม่พบรายการที่ค้นหา" : "ยังไม่มีรายการรับ-จ่ายในสาขานี้"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          totalItems={filteredTransactions.length}
          page={currentPage}
          pageSize={pageSize}
          onPageChange={setPage}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
        />
      </section>

      {modalOpen && (
        <IncomeExpenseModal
          saveError={editingTransaction ? saveError : null}
          selectedLocation={selectedLocation}
          profile={profile}
          type={modalType}
          transaction={editingTransaction}
          nextNumber={nextNumber}
          nextLocalSequence={transactions.length + 1}
          nonCurrentDateRequiresApproval={approvalSettings?.nonCurrentDateRequiresApproval}
          onClose={() => { setModalOpen(false); setSaveError(null); }}
          onSave={async (savedTransactions) => {
            const isCreating = !editingTransaction;
            const isSaleSubmission =
              savedTransactions.length > 0
              && savedTransactions.every(
                (transaction) => transaction.billOption === "บิลขาย"
              );
            if (isSaleSubmission) {
              const saved = await submitSaleBill(savedTransactions);
              if (saved && isCreating && cashCreateContextRef.current === cashCreateContext) setPage(1);
              return saved;
            }

            try {
              setSaveError(null);
              const { pendingApprovalCount, persistedTransactions, persistError } =
                await persistSubmittedTransactions(savedTransactions);
              if (cashCreateContextRef.current !== cashCreateContext) return !persistError;
              if (persistError && persistedTransactions.length + pendingApprovalCount > 0) toast.info(`รับไว้แล้ว ${persistedTransactions.length + pendingApprovalCount} รายการ รายการที่เหลือไม่ได้บันทึก`);
              if (persistError) throw persistError;
              setModalOpen(false);
              if (isCreating) setPage(1);
              showPersistSummary(pendingApprovalCount, persistedTransactions.length);
              return true;
            } catch (error) {
              const message = error instanceof Error ? error.message : "บันทึกรายการไม่สำเร็จ";
              if (editingTransaction) setSaveError(message); else toast.error(message);
              return false;
            }
          }}
        />
      )}
      {exchange && <CurrencyExchangeModal location={selectedLocation} profile={profile} transaction={exchange === "new" ? undefined : exchange} onClose={() => setExchange(null)} onSave={async rows => { const result = await persistSubmittedTransactions(rows); if (result.persistError) throw result.persistError; showPersistSummary(result.pendingApprovalCount, result.persistedTransactions.length); return true; }} />}
      {salePayment && <IncomePaymentDialog transaction={salePayment} location={selectedLocation} onClose={() => setSalePayment(null)} onSave={async changed => { await syncTransaction(await updateTransaction(changed)); }} />}

      {viewingSaleBill && (
        <ModalShell
          title={`รายละเอียด ${viewingSaleBill.serverBillNo ?? viewingSaleBill.localBillNo}`}
          subtitle={`${viewingSaleBill.title} · ${viewingSaleBill.txDate}`}
          onClose={() => setViewingSaleBill(null)}
          size="wide"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-black/10 text-left text-ink/60">
                  <th className="py-2">ลำดับ</th>
                  <th>สินค้า</th>
                  <th className="text-right">จำนวน</th>
                  <th className="text-right">ราคา/หน่วย</th>
                  <th className="text-right">รวม</th>
                </tr>
              </thead>
              <tbody>
                {(viewingSaleBill.saleLines ?? []).map((line) => (
                  <tr key={line.id ?? line.sequenceNo} className="border-b border-black/5">
                    <td className="py-3">{line.sequenceNo}</td>
                    <td className="font-semibold text-ink">{line.title}</td>
                    <td className="text-right">{line.quantity}</td>
                    <td className="text-right">{formatCurrency(line.unitPrice)}</td>
                    <td className="text-right font-semibold">{formatCurrency(line.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-bold text-ink">
                  <td colSpan={4} className="py-3 text-right">ยอดรวม</td>
                  <td className="text-right">{formatCurrency(viewingSaleBill.cost)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </ModalShell>
      )}

      {branchTransferModalOpen && (
        <CashBranchTransferCreateModal
          key={`${profile.id}:${selectedLocation.id}`}
          location={selectedLocation}
          online={isOnline}
          onSave={async (payload) => {
            const created = await cashTransfers.create.mutateAsync(payload);
            if (cashCreateContextRef.current !== cashCreateContext) return created;
            setPage(1);
            setBranchTransferModalOpen(false);
            void shareCashTransferById(created.id);
            return created;
          }}
          onClose={() => {
            if (cashCreateContextRef.current === cashCreateContext) setBranchTransferModalOpen(false);
          }}
        />
      )}
      {cashReceiptId && (cashTransfers.detail ? (
        <CashBranchTransferReceiveModal transfer={cashTransfers.detail} online={isOnline} onReceive={(received) => cashTransfers.receive.mutateAsync({ id: cashTransfers.detail!.id, received })} onClose={() => setCashReceiptId(null)} />
      ) : (
        <CashTransferDetailFallback title="ตรวจรับเงินสด" offlineMessage="ตรวจรับเงินสดได้เมื่อออนไลน์" detailError={cashTransfers.detailError} online={isOnline} onRetry={cashTransfers.retryDetail} onClose={() => setCashReceiptId(null)} />
      ))}
      {cashEditingId && (cashTransfers.detail ? (
        <CashBranchTransferCreateModal location={selectedLocation} transfer={cashTransfers.detail} online={isOnline} onSave={(payload) => cashTransfers.update.mutateAsync({ id: cashTransfers.detail!.id, payload })} onClose={() => setCashEditingId(null)} />
      ) : (
        <CashTransferDetailFallback title="แก้ไขการโยกเงินสด" offlineMessage="แก้ไขการโยกเงินสดได้เมื่อออนไลน์" detailError={cashTransfers.detailError} online={isOnline} onRetry={cashTransfers.retryDetail} onClose={() => setCashEditingId(null)} />
      ))}
      {cashDetailsId && (cashTransfers.detail ? (
        <CashBranchTransferDetails transfer={cashTransfers.detail} canEdit={profile.role === "super_admin" || cashTransfers.detail.createdByUserId === profile.id} online={isOnline} onEdit={() => { setCashDetailsId(null); setCashEditingId(cashTransfers.detail!.id); }} onClose={() => setCashDetailsId(null)} />
      ) : (
        <CashTransferDetailFallback title="รายละเอียดเงินสด" offlineMessage="รายละเอียดเงินสดเปิดได้เมื่อออนไลน์" detailError={cashTransfers.detailError} online={isOnline} onRetry={cashTransfers.retryDetail} onClose={() => setCashDetailsId(null)} />
      ))}
      <SharePdfWaitingModal open={pdfShare.waiting} onCancel={pdfShare.cancel} />
      <SharePdfWaitingModal open={cashPdfShare.waiting} onCancel={cashPdfShare.cancel} />
      {cashPdfShare.retryFile && (
        <ModalShell title="แชร์ PDF รายละเอียดเงินสด" size="compact" nativeModal closeOnEscape onClose={cashPdfShare.cancel}>
          <p role="status" className="text-pretty text-sm text-ink/70">{cashPdfShare.error}</p>
          <button type="button" onClick={() => void cashPdfShare.retry()} disabled={cashPdfShare.busy}
            className="focus-ring mt-4 min-h-11 w-full rounded-lg bg-actionSecondary px-4 py-3 font-semibold text-white disabled:opacity-40">
            แชร์ PDF
          </button>
        </ModalShell>
      )}

      {approvalModalOpen && (
        <IncomeExpenseApprovalModal
          canEditSettings={profile.role === "super_admin" && profile.isActive}
          initialLocationId={selectedLocation.id}
          initialRequestId={approvalRequestId}
          onClose={() => { setApprovalModalOpen(false); setApprovalRequestId(undefined); }}
        />
      )}
    </section>
  );
}
