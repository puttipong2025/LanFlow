import { receiptSpacingForPrint } from "@/lib/rubber-bills/receipt-spacing-client";
import { usePurchaseCopy, usePurchaseProduct } from "@/lib/purchase-product-context";
import { Clock3, FileScan, Hash, PackagePlus, Plus, Ticket } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { RubberPaymentDialog } from "./RubberPaymentDialog";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useRubberBillMutations } from "@/hooks/useRubberBills";
import {
  useRubberBillList,
  matchesRubberBillSearch,
  useRubberBillWorkCounts,
  type RubberBillDocumentStatus,
  type RubberBillListMode,
} from "@/hooks/useRubberBillList";
import { useCustomers } from "@/hooks/useCustomers";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePerRecordSyncRetry } from "@/hooks/usePerRecordSyncRetry";
import { useRubberBillApprovals } from "@/hooks/useRubberBillApprovals";
import { useRubberBillPolicyGate } from "@/hooks/useRubberBillPolicyGate";
import { invalidateMoneyFlowLocation } from "@/lib/money-flow/invalidation";
import { canApproveRubberBills, canManageSystemFeatures } from "@/lib/permissions";
import {
  getOfflineSyncedActionBlockReason,
  canDeleteUnsubmittedRubberBill,
  getPendingServerActionBlockReason,
  getRubberBillSyncActionBlockReason,
  PENDING_SERVER_ACTION_MESSAGE,
  RUBBER_BILL_TRANSFER_LOCK_MESSAGE
} from "@/lib/record-action-locks";
import type { Location, Profile, RubberBill } from "@/types";
import { RubberBillsTable } from "./RubberBillsTable";
import { TablePageSizeSelect } from "@/components/shared/TablePagination";
import { RubberBillModal, type RubberBillCustomerOption } from "./RubberBillModal";
import type { useRubberBillOcrQueue, RubberBillOcrInitialDraft, RubberBillOcrQueueItem } from "@/hooks/useRubberBillOcrQueue";
import { WeighingAppointmentModal } from "./WeighingAppointmentModal";
import { WeighingQueueModal } from "./WeighingQueueModal";
import { CustomWeighingQueueModal } from "./CustomWeighingQueueModal";
import {
  getRubberBillPrintBlockReason,
  resolveRubberBillReceiptForPrint,
  renderRubberBillReceiptHtml
} from "./bill-display";
import { receiptPdfFilename } from "@/lib/rubber-bills/print-receipt";
import { purchaseReceiptLanguage } from "@/lib/receipt-language";
import { usePurchasePdfShare } from "@/hooks/usePurchasePdfShare";
import { SharePdfWaitingModal } from "@/components/shared/SharePdfWaitingModal";
import { tryGetDeviceId } from "@/lib/format";
import { openRubberBillOcrSourceImage } from "@/lib/rubber-bills/open-ocr-source-image";
import { getPendingEvents, getRubberBillReceiptSnapshot, type SyncEvent } from "@/lib/idb-queue";
import { ModalShell } from "@/components/shared/ModalShell";
import { loadCustomerCache, saveCustomerCache, type WeighingQueueCustomer } from "@/lib/rubber-bills/weighing-queue";
import { runBlockingAction } from "@/lib/swal";
import { runBlockingEdit } from "@/lib/run-blocking-edit";
import { cn } from "@/lib/cn";
import { BranchRubberReceiptDetailModal, BranchRubberReceiptModal } from "./BranchRubberReceiptModal";
import { ExportVehicleWeighBillsModal } from "./ExportVehicleWeighBillsModal";
import type { RequestBranchCreate } from "@/hooks/useBranchCreateGuard";
import { isDeviceOnline } from "@/lib/connectivity";
import { RubberBillOcrQueueModal } from "./RubberBillOcrQueueModal";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { RubberBillDeleteDialog } from "./RubberBillDeleteDialog";
import { PurchaseCancellationDialog } from "./PurchaseCancellationDialog";
import { RubberBillSyncDraftDialog } from "./RubberBillSyncDraftDialog";
import { restartRubberDelete } from "@/lib/rubber-bills/restart-delete";
import { registerRubberQueuePrinter, printAcceptedRubberReceipt } from "@/lib/rubber-bills/central-print";
import { RubberCentralQueueStatus } from "./RubberCentralQueueStatus";

export function RubberBillsModule({
  selectedLocation,
  profile,
  initialSearch,
  onInitialSearchHandled,
  ocrQueue,
  requestBranchCreate,
  onOpenExport,
}: {
  selectedLocation: Location;
  profile: Profile;
  initialSearch?: string | null;
  onInitialSearchHandled?: () => void;
  ocrQueue: ReturnType<typeof useRubberBillOcrQueue>;
  requestBranchCreate: RequestBranchCreate;
  onOpenExport?: (id: string, locationId: string, product: ReturnType<typeof usePurchaseProduct>) => void;
}) {
  const copy = usePurchaseCopy();
  const product = usePurchaseProduct();

  const queryClient = useQueryClient();
  const pdfShare = usePurchasePdfShare();
  const { cancel: cancelPdfShare } = pdfShare;
  const [paymentBill, setPaymentBill] = useState<RubberBill | null>(null);
  const [paymentEvent, setPaymentEvent] = useState<SyncEvent | undefined>(undefined);
  const queuePrintRef = useRef(handlePrint);
  queuePrintRef.current = handlePrint;
  useEffect(() => registerRubberQueuePrinter(profile.id, selectedLocation.id,
    (bill, current) => queuePrintRef.current(bill, current, true), pdfShare.isBusy, product), [profile.id, selectedLocation.id, pdfShare.isBusy, product]);
  const canManageApprovals = canApproveRubberBills(profile);
  const { settings: approvalSettings, refreshSettings: refreshApprovalSettings } = useRubberBillApprovals({
    locationId: selectedLocation.id,
    ownerUserId: profile.id,
  });
  const { addBill, updateBill, deleteBill, discardSyncProblem, pendingBillClientId } = useRubberBillMutations(
    selectedLocation.id,
    profile.id,
    approvalSettings
  );
  const { customers, isLoading: customersLoading, error: customersError } = useCustomers();
  const isOnline = useOnlineStatus();
  const { policyStatus, refreshPolicy, resetPolicy, refreshPolicyBeforeOpeningBill } = useRubberBillPolicyGate(`${profile.id}:${selectedLocation.id}:${product}`, isOnline, refreshApprovalSettings);
  const [billsView, setBillsView] = useState<"purchase" | "wex">("purchase");
  const [mode, setMode] = useState<RubberBillListMode>("latest");
  const [documentStatus, setDocumentStatus] = useState<RubberBillDocumentStatus>("any");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const list = useRubberBillList({
    ownerUserId: profile.id,
    locationId: selectedLocation.id,
    mode,
    documentStatus,
    search: debouncedSearch,
  });
  const workCounts = useRubberBillWorkCounts(profile.id, selectedLocation.id);
  const currentPaymentBill = paymentBill?.locationId === selectedLocation.id ? paymentBill : null;
  const pendingApprovalCount = workCounts.data?.pendingApproval ?? 0;

  const { retrySyncEvent, isRetrying } = usePerRecordSyncRetry(selectedLocation.id, profile.id);
  const [deviceId] = useState(tryGetDeviceId);
  const [cachedCustomers, setCachedCustomers] = useState<WeighingQueueCustomer[]>(() => (
    deviceId ? loadCustomerCache(deviceId) : []
  ));
  const [modalOpen, setModalOpen] = useState(false);
  const [ocrQueueModalOpen, setOcrQueueModalOpen] = useState(false);
  const [ocrReviewItem, setOcrReviewItem] = useState<RubberBillOcrQueueItem | null>(null);
  const ocrFileInputRef = useRef<HTMLInputElement>(null);
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [customQueueModalOpen, setCustomQueueModalOpen] = useState(false);
  const [appointmentModalOpen, setAppointmentModalOpen] = useState(false);
  const [branchReceiptModalOpen, setBranchReceiptModalOpen] = useState(false);
  const [viewingBranchReceipt, setViewingBranchReceipt] = useState<RubberBill | null>(null);
  const [editingBill, setEditingBill] = useState<RubberBill | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<RubberBill | null>(null);
  const [cancellationCandidate, setCancellationCandidate] = useState<{ bill: RubberBill; ownerId: string } | null>(null);
  const [draftCandidate, setDraftCandidate] = useState<RubberBill | null>(null);
  const [discardCandidate, setDiscardCandidate] = useState<RubberBill | null>(null);
  const [deletingBillId, setDeletingBillId] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pendingTargetPage, setPendingTargetPage] = useState<number | null>(null);
  const navigationInFlightRef = useRef<number | null>(null);
  const navigationScopeRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 400);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    navigationScopeRef.current += 1;
    navigationInFlightRef.current = null;
    setPendingTargetPage(null);
    setPage(1);
    setPaymentBill(null); setPaymentEvent(undefined); cancelPdfShare();
    setModalOpen(false); setEditingBill(null);
    setCancellationCandidate(null);
  }, [profile.id, selectedLocation.id, product, cancelPdfShare]);

  useEffect(() => {
    if (!initialSearch) return;
    setSearch(initialSearch);
    setPage(1);
    onInitialSearchHandled?.();
  }, [initialSearch, onInitialSearchHandled]);

  useEffect(() => {
    if (!deviceId || !isOnline || customersLoading || customersError) return;
    try {
      const snapshot = customers.map((customer) => ({
        id: customer.id,
        mainName: customer.mainName,
        legacyMemberId: customer.legacyMemberId ?? null,
        class: customer.class,
        farmAddress: customer.farms?.[0]?.address ?? null,
      }));
      saveCustomerCache(deviceId, snapshot);
      setCachedCustomers(snapshot);
    } catch {
      // Both forms still accept manually entered names when local storage is unavailable.
    }
  }, [customers, customersError, customersLoading, deviceId, isOnline]);

  const liveCustomerOptions: RubberBillCustomerOption[] = customers.map((customer) => ({
    id: customer.id,
    mainName: customer.mainName,
    legacyMemberId: customer.legacyMemberId ?? null,
    farmAddress: customer.farms?.[0]?.address ?? null,
  }));
  const cachedCustomerOptions: RubberBillCustomerOption[] = cachedCustomers.map((customer) => ({
    id: customer.id,
    mainName: customer.mainName,
    legacyMemberId: customer.legacyMemberId,
    farmAddress: customer.farmAddress ?? null,
  }));
  const customerOptions = !isOnline || customersLoading || customersError
    ? cachedCustomerOptions
    : liveCustomerOptions;

  const displayedBills = list.bills;

  const filteredBills = displayedBills.filter(bill => matchesRubberBillSearch(bill, search));
  function getActionBlockReason(bill: RubberBill, action: "edit" | "delete" | "payment" = "edit") {
    const canCorrectLockedBill = action === "edit" && canManageSystemFeatures(profile)
      && !bill.sourceRubberExportId;
    if (action === "edit" && bill.purchaseLocked && !canCorrectLockedBill) return "การขอแก้บิลที่ผูกเอกสารต้องใช้สิทธิ์ Super Admin หรือ System Manager";
    if (action === "payment" && (bill.syncStatus === "failed" || bill.syncStatus === "conflict")) return "แก้ไขรายการซิงก์ที่มีปัญหาก่อนเลือกวิธีจ่าย";
    return (bill.clientTempId === pendingBillClientId ? "กำลังดำเนินการ..." : null) ?? (bill.approvalPending ? "รายการนี้รออนุมัติ จึงยังแก้ไขหรือลบไม่ได้" : null) ?? (bill.reportLockNo && !canCorrectLockedBill ? `ล็อกโดยรายงาน ${bill.reportLockNo} — ต้องลบรายงานล่าสุดตามลำดับก่อน` : null)
      ?? getOfflineSyncedActionBlockReason(bill, isOnline)
      ?? (bill.transferLockId && !canCorrectLockedBill ? RUBBER_BILL_TRANSFER_LOCK_MESSAGE : null)
      ?? (action === "payment" && canDeleteUnsubmittedRubberBill(bill) ? null : getRubberBillSyncActionBlockReason(bill, action === "payment" ? "edit" : action));
  }

  async function openPayment(bill: RubberBill) {
    const navigation = navigationScopeRef.current;
    try {
      const reason = getActionBlockReason(bill, "payment");
      if (reason) throw new Error(reason);
      const events = (await getPendingEvents({ entity: "rubber_bills", ownerUserId: profile.id, locationId: selectedLocation.id })).filter(event => event.id === bill.clientTempId);
      if (bill.syncStatus === "pending" && (events.length !== 1 || events[0].operation !== "create" || events[0].status !== "pending"
        || events[0].serverSubmissionAttempted !== false || events[0].centralAccepted)) throw new Error(PENDING_SERVER_ACTION_MESSAGE);
      if (navigation !== navigationScopeRef.current) return;
      setPaymentEvent(events[0]); setPaymentBill(bill);
    } catch (error) { toast.error(error instanceof Error ? error.message : "เปิดการจ่ายไม่สำเร็จ"); }
  }

  function getPrintBlockReason(bill: RubberBill) {
    return pdfShare.isBusy() ? "กำลังสร้าง PDF" : getRubberBillPrintBlockReason(bill);
  }

  async function getPendingSubmissionBlockReason(bill: RubberBill) {
    const currentReason = getPendingServerActionBlockReason(bill);
    if (currentReason) return currentReason;
    if (bill.syncStatus !== "pending"
        || bill.serverBillNo
        || bill.id !== bill.clientTempId) return null;
    try {
      const events = await getPendingEvents({
        entity: "rubber_bills",
        ownerUserId: profile.id,
        locationId: selectedLocation.id,
      });
      return events.some((event) => (
        event.id === bill.clientTempId
        && event.operation === "create"
        && event.status === "pending"
        && event.serverSubmissionAttempted === true
      )) ? PENDING_SERVER_ACTION_MESSAGE : null;
    } catch {
      return "ตรวจสอบสถานะการซิงก์ไม่ได้ กรุณาลองใหม่";
    }
  }

  async function handlePrint(bill: RubberBill, current: () => boolean = () => true, acceptedLocal = false) {
    const navigation = navigationScopeRef.current;
    const canHandoff = () => current() && navigationScopeRef.current === navigation;
    if (!await canHandoff()) return;
    const blockReason = getPrintBlockReason(bill)
      ?? (acceptedLocal ? null : await getPendingSubmissionBlockReason(bill));
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    try {
      const delivery = await pdfShare.sharePdfOnly(async (signal) => {
        const language = purchaseReceiptLanguage(profile.id, selectedLocation);
        const [spacingMm, snapshot] = await Promise.all([receiptSpacingForPrint(profile.id, signal),
          bill.syncStatus === "synced" && bill.serverBillNo ? getRubberBillReceiptSnapshot(bill.id) : null]);
        if (signal.aborted) {
          const error = new Error("ยกเลิกการสร้าง PDF");
          error.name = "AbortError";
          throw error;
        }
        const receipt = resolveRubberBillReceiptForPrint(bill, snapshot, isOnline);
        return {
          html: renderRubberBillReceiptHtml(receipt, { spacingMm, language, fscCouponHtml: product !== "rubber" && selectedLocation.fscSettings?.enabled && !receipt.sourceExportNo && !receipt.hasZeroPrice ? (await import("@/lib/rubber-bills/fsc-coupon")).renderFscCoupon(receipt) : "" }),
          filename: receiptPdfFilename(`LanFlow-${product}-bill`, receipt.referenceNo),
        };
      }, canHandoff);
      if (!current()) return;
      if (delivery === "shared") {
        toast.success(copy("แชร์ PDF ใบรับซื้อยางแล้ว"));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "สร้าง PDF ไม่สำเร็จ");
    }
  }

  async function openAdd() {
    const approval = await requestBranchCreate();
    if (approval?.locationId !== selectedLocation.id) return;
    setOcrReviewItem(null);
    setEditingBill(null);
    void refreshPolicy();
    setModalOpen(true);
  }

  async function openOcrReview(item: RubberBillOcrQueueItem) {
    if (!item.uploadId || !item.draft) return;
    const approval = await requestBranchCreate();
    if (approval?.locationId !== selectedLocation.id) return;
    if (!(await refreshPolicyBeforeOpeningBill())) return;
    setOcrReviewItem(item);
    ocrQueue.setReviewing(item.id);
    setOcrQueueModalOpen(false);
    setEditingBill(null);
    setModalOpen(true);
  }

  function closeBillModal() {
    resetPolicy();
    if (ocrReviewItem) ocrQueue.restoreReady(ocrReviewItem.id);
    setOcrReviewItem(null);
    setModalOpen(false);
  }

  async function openEdit(bill: RubberBill) {
    const navigation = navigationScopeRef.current;
    await runBlockingEdit(async signal => {
      const blockReason = getActionBlockReason(bill) ?? await getPendingSubmissionBlockReason(bill);
      if (blockReason) { toast.error(blockReason); return; }
      if (signal.aborted || navigation !== navigationScopeRef.current) return;
      if (!(await refreshPolicyBeforeOpeningBill())) return;
      if (signal.aborted || navigation !== navigationScopeRef.current) return;
      setOcrReviewItem(null);
      setEditingBill(bill.id.startsWith("approval:") ? { ...bill, id: bill.clientTempId, serverBillNo: undefined, revisionNo: 0 } : bill);
      setModalOpen(true);
    }, "กำลังโหลดบิล...").catch(error => toast.error(error instanceof Error ? error.message : "โหลดข้อมูลเพื่อแก้บิลไม่สำเร็จ"));
  }

  function openView(bill: RubberBill) {
    if (bill.syncStatus === "failed" || bill.syncStatus === "conflict") { setDraftCandidate(bill); return; }
    if (bill.sourceRubberExportId) {
      setViewingBranchReceipt(bill);
      return;
    }
  }

  async function confirmDelete(bill: RubberBill) {
    if (deletingBillId) return;
    if (bill.id.startsWith("approval:")) { toast.error("บิลยังไม่ถูกสร้าง กรุณายกเลิกคำขอสร้างจากหน้าอนุมัติ"); return; }
    const blockReason = getActionBlockReason(bill, "delete")
      ?? await getPendingSubmissionBlockReason(bill);
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    setDeleteCandidate(bill);
  }

  async function retryFailedSync(bill: RubberBill) {
    try {
      const outcome = await retrySyncEvent({ entity: "rubber_bills", id: bill.clientTempId });
      if (outcome === "silent") return;
      toast.success(outcome === "pending_approval" ? "ส่งคำขออนุมัติแล้ว"
        : outcome === "discarded" ? "ทิ้งรายการค้างแล้ว" : "ซิงก์รายการสำเร็จ");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ซิงก์รายการไม่สำเร็จ");
    }
  }

  async function openOcrSourceImage(bill: RubberBill) {
    try {
      await openRubberBillOcrSourceImage(bill.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "เปิดรูปต้นฉบับจาก OCR ไม่สำเร็จ");
    }
  }

  function handleSearch(value: string) {
    navigationScopeRef.current += 1;
    setSearch(value);
    setPendingTargetPage(null);
    setPage(1);
  }

  function handlePageSize(value: string) {
    navigationScopeRef.current += 1;
    setPageSize(Number(value));
    setPendingTargetPage(null);
    setPage(1);
  }

  async function handlePageChange(nextPage: number) {
    if (navigationInFlightRef.current === navigationScopeRef.current || pendingTargetPage !== null || list.isFetchingNextPage) return;
    const needsMore = (nextPage - 1) * pageSize >= filteredBills.length;
    if (needsMore) {
      if (!list.hasMore) return;
      const requestScope = navigationScopeRef.current;
      navigationInFlightRef.current = requestScope;
      setPendingTargetPage(nextPage);
      try {
        const result = await list.fetchNextPage();
        if (result.isError || requestScope !== navigationScopeRef.current) return;
      } finally {
        if (navigationInFlightRef.current === requestScope) navigationInFlightRef.current = null;
        if (requestScope === navigationScopeRef.current) setPendingTargetPage(null);
      }
    }
    setPage(nextPage);
  }

  function selectMode(nextMode: RubberBillListMode) {
    navigationScopeRef.current += 1;
    setMode(nextMode);
    setDocumentStatus("any");
    setPendingTargetPage(null);
    setPage(1);
  }

  function selectDocumentStatus(nextStatus: RubberBillDocumentStatus) {
    navigationScopeRef.current += 1;
    setDocumentStatus(nextStatus);
    setMode("latest");
    setPendingTargetPage(null);
    setPage(1);
  }

  async function openBranchReceipt() {
    if (!isOnline) return;
    const approval = await requestBranchCreate({ requiresOnline: true });
    if (approval?.locationId !== selectedLocation.id || !isDeviceOnline()) return;
    setBranchReceiptModalOpen(true);
  }

  async function confirmDiscardSyncProblem(bill: RubberBill) {
    if (deletingBillId || !isOnline) return;
    setDeletingBillId(bill.id);
    try {
      await runBlockingAction(
        "กำลังทิ้งรายการค้าง...",
        () => discardSyncProblem(bill.clientTempId),
      );
      setPage(1);
      setDiscardCandidate(null);
      toast.success("ทิ้งรายการค้างในเครื่องแล้ว");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ทิ้งรายการค้างไม่สำเร็จ");
    } finally {
      setDeletingBillId(null);
    }
  }

  function selectBillsView(nextView: "purchase" | "wex") {
    setBillsView(nextView);
  }

  function moveBillsViewFocus(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextView = event.key === "Home" || event.key === "ArrowLeft"
      ? "purchase"
      : "wex";
    selectBillsView(nextView);
    window.requestAnimationFrame(() => document.getElementById(`rubber-bills-${nextView}-tab`)?.focus());
  }

  return (
    <section className="space-y-4">
      <div role="tablist" aria-label={copy("ประเภทเอกสารในโมดูลบิลยาง")} className="flex flex-wrap gap-2 rounded-md border border-black/10 bg-white p-2 shadow-panel">
        {([
          ["purchase", copy("บิลรับซื้อยาง")],
          ["wex", "บิลรถส่งออก (WEX)"],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            id={`rubber-bills-${value}-tab`}
            type="button"
            role="tab"
            aria-selected={billsView === value}
            aria-controls={`rubber-bills-${value}-panel`}
            onClick={() => selectBillsView(value)}
            onKeyDown={moveBillsViewFocus}
            className={cn(
              "focus-ring rounded-md px-4 py-2 text-sm font-semibold",
              billsView === value ? "bg-leaf text-white" : "bg-field text-ink hover:bg-mint/60",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {billsView === "wex" ? (
        <div id="rubber-bills-wex-panel" role="tabpanel" aria-labelledby="rubber-bills-wex-tab">
          <ExportVehicleWeighBillsModal selectedLocation={selectedLocation} online={isOnline} requestBranchCreate={requestBranchCreate} />
        </div>
      ) : (
        <div id="rubber-bills-purchase-panel" role="tabpanel" aria-labelledby="rubber-bills-purchase-tab" className="space-y-4">
      <div className="flex flex-col items-start gap-3 rounded-md border border-black/10 bg-white p-4 shadow-panel">
        <div className="flex w-full flex-wrap items-start gap-2">
          <div className="min-w-0">
            <h2 className="text-balance text-lg font-bold text-ink">{copy("รายการบิลยาง ·")}{selectedLocation.name}</h2>
            <p className="text-pretty text-sm text-ink/60">ค้นหาและจัดการบิลของสาขาที่เลือก</p>
          </div>
          <RubberCentralQueueStatus key={`${profile.id}:${selectedLocation.id}`} ownerUserId={profile.id} locationId={selectedLocation.id} locationName={selectedLocation.name}
            onCorrect={(bill) => { setEditingBill(bill); setModalOpen(true); void refreshPolicy(); }} />
        </div>
        {product === "rubber" && <>
        <input
          ref={ocrFileInputRef}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          className="sr-only"
          onChange={(event) => {
            const files = event.currentTarget.files;
            if (!files) return;
            const result = ocrQueue.addFiles(selectedLocation.id, files);
            event.currentTarget.value = "";
            if (result.rejected > 0) toast.error("รองรับเฉพาะรูป JPEG หรือ PNG");
            if (result.accepted > 0) setOcrQueueModalOpen(true);
          }}
        />
        <button
          type="button"
          disabled={!isOnline}
          title={isOnline ? copy("อ่านรูปใบชั่งเพื่อเพิ่มเป็นบิลยาง") : "อ่านใบชั่งใช้ได้เมื่อออนไลน์เท่านั้น"}
          onClick={() => ocrFileInputRef.current?.click()}
          className="focus-ring relative flex h-10 items-center justify-center gap-2 rounded-md bg-river px-3 text-sm font-semibold text-white hover:bg-river/90 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          <FileScan size={18} aria-hidden="true" />
          อ่านใบชั่ง (OCR)
          {((ocrQueue.countByLocation[selectedLocation.id] ?? 0) > 0) && (
            <span aria-label={`มี ${ocrQueue.countByLocation[selectedLocation.id]} รายการในคิว`} className="min-w-5 rounded-full bg-amber px-1.5 py-0.5 text-center text-[10px] font-extrabold leading-none text-white tabular-nums">
              {ocrQueue.countByLocation[selectedLocation.id] > 99 ? "99+" : ocrQueue.countByLocation[selectedLocation.id]}
            </span>
          )}
        </button>
        </>}
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {product === "rubber" && <>
           <button
            type="button"
            onClick={() => deviceId ? setQueueModalOpen(true) : toast.error("อุปกรณ์นี้ไม่อนุญาตให้เก็บคิวชั่ง จึงยังไม่สามารถเปิดบัตรคิวได้")}
            className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-river px-3 text-sm font-semibold text-white hover:bg-river/90"
          >
            <Ticket size={18} />
            บัตรคิว
          </button>
          <button
            type="button"
            onClick={() => setCustomQueueModalOpen(true)}
            className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-leaf px-3 text-sm font-semibold text-white hover:bg-leaf/90"
          >
            <Hash size={17} aria-hidden="true" />
            คิวกำหนดเอง
          </button>
          <button
            type="button"
            onClick={() => setAppointmentModalOpen(true)}
            className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-yellow-700 px-3 text-sm font-semibold text-white shadow-sm hover:bg-yellow-800"
          >
            <Clock3 size={17} />
            จับเวลา
          </button>
          </>}
          <button
            type="button"
            onClick={() => void openBranchReceipt()}
            disabled={!isOnline}
            title={isOnline ? copy("เลือกรายการส่งออกยางจากต่างสาขาหรือสาขาปัจจุบัน") : copy("รับยางจากสาขาใช้ได้เมื่อออนไลน์เท่านั้น")}
            className="focus-ring flex h-10 items-center justify-center gap-2 rounded-md bg-river px-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            <PackagePlus size={18} />
            {copy("รับยางจากสาขา")}</button>
          <button
            type="button"
            onClick={() => void openAdd()}
            className="focus-ring flex h-10 w-full items-center justify-center gap-2 rounded-md bg-leaf px-4 text-sm font-semibold text-white sm:w-auto"
          >
            <Plus size={18} />
            {copy("เพิ่มบิลยาง")}</button>
          {product === "rubber" && (ocrQueue.countByLocation[selectedLocation.id] ?? 0) > 0 && (
            <button type="button" onClick={() => setOcrQueueModalOpen(true)} className="focus-ring h-10 rounded-md border border-river/30 bg-white px-3 text-sm font-semibold text-river hover:bg-river/5">
              ดูคิว OCR
            </button>
          )}
        </div>
      </div>

      <section className="rounded-md border border-black/10 bg-white p-4 shadow-panel">
        <div className="mb-4 space-y-3">
          <div className="flex flex-wrap gap-2" aria-label={copy("ตัวกรองงานบิลยาง")}>
            {([
              ["latest", "รายการล่าสุด", 0],
              ["unpriced", "ยังไม่กำหนดราคา", workCounts.data?.unpriced ?? 0],
              ...(canManageApprovals
                ? [["pending_approval", "รออนุมัติ", pendingApprovalCount] as const]
                : []),
              ["sync_problem", "ซิงก์มีปัญหา", workCounts.data?.syncProblem ?? 0],
            ] as const).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => selectMode(value)}
                className={mode === value
                  ? "focus-ring inline-flex h-10 items-center gap-2 rounded-md bg-leaf px-3 text-sm font-semibold text-white"
                  : "focus-ring inline-flex h-10 items-center gap-2 rounded-md border border-black/15 bg-white px-3 text-sm font-semibold text-ink hover:bg-field"}
              >
                {label}
                {value !== "latest" && count > 0 && (
                  <span className="min-w-5 rounded-full bg-amber px-1.5 py-0.5 text-center text-[10px] font-extrabold leading-none text-white tabular-nums">
                    {count > 99 ? "99+" : count}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
            <TablePageSizeSelect
              pageSize={pageSize}
              onPageSizeChange={(size) => handlePageSize(String(size))}
            />
              <label className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink">
                สถานะเอกสาร
                <select
                  value={documentStatus}
                  onChange={(event) => selectDocumentStatus(event.target.value as RubberBillDocumentStatus)}
                  className="focus-ring h-10 min-w-0 flex-1 rounded-md border border-black/20 bg-white px-3"
                >
                  <option value="any">ไม่จำกัดสถานะ (ในข้อมูลที่โหลด)</option>
                  <option value="editable">แก้ไขได้</option>
                  <option value="report_locked">ล็อกโดยรายงาน</option>
                  <option value="in_transfer">อยู่ในรายการโอนเงิน</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold text-ink">
              ค้นหา:
              <input
                value={search}
                onChange={(event) => handleSearch(event.target.value)}
                className="focus-ring h-10 w-full rounded-md border border-black/20 bg-white px-3 sm:w-64"
              />
            </label>
          </div>
        </div>
        {list.error && (
          <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm font-semibold text-danger">
            {list.error instanceof Error ? list.error.message : copy("โหลดรายการบิลยางไม่สำเร็จ")}
          </p>
        )}
        {!isOnline && (
          <p role="status" className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
            ออฟไลน์: แสดงและค้นหาเฉพาะบิลล่าสุดที่เก็บไว้บนเครื่องกับรายการที่รอซิงก์
          </p>
        )}
        {list.isLoading && (
          <p role="status" className="mb-3 text-sm text-ink/60">{copy("กำลังโหลดรายการบิลยาง...")}</p>
        )}
        <RubberBillsTable
          bills={filteredBills}
          page={page}
          pageSize={pageSize}
          onPageChange={handlePageChange}
          onView={openView}
          onEdit={openEdit}
          onDelete={confirmDelete}
          onRequestCancellation={canManageSystemFeatures(profile) && isOnline ? bill => setCancellationCandidate({ bill, ownerId: profile.id }) : undefined}
          deletingBillId={deletingBillId}
          onPrint={handlePrint}
          onPayment={selectedLocation.kipSettings?.visible ? bill => void openPayment(bill) : undefined}
          getPaymentBlockReason={bill => getActionBlockReason(bill, "payment")}
          getActionBlockReason={getActionBlockReason}
          getPrintBlockReason={getPrintBlockReason}
          onRetry={retryFailedSync}
          onRestartDelete={setDeleteCandidate}
          onDiscardLocal={setDiscardCandidate}
          onOpenOcrSourceImage={(bill) => void openOcrSourceImage(bill)}
          retryDisabled={!isOnline || isRetrying}
          discardDisabled={!isOnline}
          hasMore={list.hasMore}
          isLoadingMore={list.isFetchingNextPage || pendingTargetPage !== null}
        />
      </section>

      {draftCandidate && <RubberBillSyncDraftDialog bill={draftCandidate} onClose={() => setDraftCandidate(null)} />}
      {cancellationCandidate && cancellationCandidate.ownerId === profile.id && cancellationCandidate.bill.locationId === selectedLocation.id && <PurchaseCancellationDialog
        key={`${profile.id}:${cancellationCandidate.bill.id}`} bill={cancellationCandidate.bill} ownerUserId={profile.id}
        onOpenExport={onOpenExport ? id => { setCancellationCandidate(null); onOpenExport(id, selectedLocation.id, product); } : undefined}
        onClose={() => setCancellationCandidate(current => current === cancellationCandidate ? null : current)} />}
      {deleteCandidate && <RubberBillDeleteDialog bill={deleteCandidate} onClose={() => setDeleteCandidate(null)}
        onConfirm={async () => {
          try {
            if (deleteCandidate.syncStatus === "failed" || deleteCandidate.syncStatus === "conflict") {
              await restartRubberDelete(profile.id, selectedLocation.id, deleteCandidate.clientTempId);
            } else {
              await deleteBill({ bill: deleteCandidate, deletedByName: profile.name, deletedByPhone: profile.phone });
            }
          } finally { void invalidateMoneyFlowLocation(queryClient, { ownerUserId: profile.id, locationId: selectedLocation.id }); }
        }} />}
      <AlertDialog open={discardCandidate !== null} title="ทิ้งรายการค้างในเครื่อง"
        description={`ทิ้งรายการ ${discardCandidate?.serverBillNo ?? discardCandidate?.localBillNo ?? ""} ใช่ไหม? ข้อมูลที่ยังไม่ซิงก์จะหาย บิลจริงบนเซิร์ฟเวอร์จะไม่ถูกลบ`}
        confirmLabel="ยืนยันทิ้งรายการค้าง" busy={deletingBillId !== null}
        onCancel={() => setDiscardCandidate(null)}
        onConfirm={() => { if (discardCandidate) void confirmDiscardSyncProblem(discardCandidate); }} />
      {modalOpen && (
        <RubberBillModal
          key={`${profile.id}:${selectedLocation.id}:${product}`}
          selectedLocation={selectedLocation}
          profile={profile}
          bill={editingBill}
          centralPrice={approvalSettings?.centralPrice}
          priceAllowance={approvalSettings?.priceAllowance}
          effectivePriceCap={approvalSettings?.effectivePriceCap}
          nonCurrentDateRequiresApproval={approvalSettings?.nonCurrentDateRequiresApproval}
          policyStatus={policyStatus} onRetryPolicy={() => void refreshPolicy()}
          customers={customerOptions}
          initialOcrDraft={ocrReviewItem ? {
            uploadId: ocrReviewItem.uploadId!,
            ...ocrReviewItem.draft!,
          } satisfies RubberBillOcrInitialDraft : null}
          onClose={closeBillModal}
          onSave={async (bill) => {
            if (policyStatus !== "ready") return false;
            try {
              const isCreating = !editingBill;
              const navigation = navigationScopeRef.current;
              const savedBill = await (editingBill ? updateBill(bill, editingBill) : addBill(bill));
              if (navigationScopeRef.current !== navigation) return true;
              if (ocrReviewItem) ocrQueue.remove(ocrReviewItem.id);
              setOcrReviewItem(null);
              setModalOpen(false);
              if (isCreating) setPage(1);
              if (savedBill.immediatePdfBill) printAcceptedRubberReceipt(profile.id, selectedLocation.id, savedBill.immediatePdfBill);
              else if (!selectedLocation.kipSettings?.visible && savedBill.netTotal > 0 && !savedBill.approvalPending && !savedBill.serverSubmissionAttempted && (isCreating || savedBill.syncStatus === "synced")) {
                void handlePrint(savedBill);
              }
              return true;
            } catch (error) {
              throw error;
            }
          }}
        />
      )}
      {currentPaymentBill && <RubberPaymentDialog key={`${currentPaymentBill.clientTempId}:${currentPaymentBill.revisionNo}`} bill={currentPaymentBill} location={selectedLocation} blockReason={getActionBlockReason(list.bills.find(row => row.clientTempId === currentPaymentBill.clientTempId) ?? currentPaymentBill, "payment")} onClose={() => setPaymentBill(current => current === currentPaymentBill ? null : current)} onSave={async changed => {
        const navigation = navigationScopeRef.current;
        const saved = await updateBill(changed, currentPaymentBill, paymentEvent);
        if (navigation === navigationScopeRef.current && saved.immediatePdfBill) printAcceptedRubberReceipt(profile.id, selectedLocation.id, saved.immediatePdfBill);
      }} />}
      {product === "rubber" && ocrQueueModalOpen && (
        <RubberBillOcrQueueModal
          locationId={selectedLocation.id}
          items={ocrQueue.items.filter((item) => item.locationId === selectedLocation.id)}
          online={isOnline}
          onClose={() => setOcrQueueModalOpen(false)}
          onRetry={(id) => void ocrQueue.retry(id)}
          onReview={openOcrReview}
          onRemove={ocrQueue.remove}
        />
      )}

      {product === "rubber" && appointmentModalOpen && (
        <WeighingAppointmentModal
          key={`${profile.id}:${selectedLocation.id}`} locationId={selectedLocation.id} getPdfLanguage={() => purchaseReceiptLanguage(profile.id, selectedLocation)}
          onClose={() => setAppointmentModalOpen(false)}
        />
      )}

      {product === "rubber" && customQueueModalOpen && (
        <CustomWeighingQueueModal key={`${profile.id}:${selectedLocation.id}`} getPdfLanguage={() => purchaseReceiptLanguage(profile.id, selectedLocation)} onClose={() => setCustomQueueModalOpen(false)} />
      )}

      {product === "rubber" && queueModalOpen && deviceId && (
        <WeighingQueueModal
          key={`${profile.id}:${selectedLocation.id}`} deviceId={deviceId} getPdfLanguage={() => purchaseReceiptLanguage(profile.id, selectedLocation)}
          locationId={selectedLocation.id}
          locationName={selectedLocation.name}
          liveCustomers={isOnline && !customersError ? liveCustomerOptions : []}
          liveCustomersLoaded={isOnline && !customersLoading && !customersError}
          onClose={() => setQueueModalOpen(false)}
        />
      )}

      {branchReceiptModalOpen && (
        <BranchRubberReceiptModal
          destinationLocationId={selectedLocation.id}
          destinationLocationName={selectedLocation.name}
          onClose={() => setBranchReceiptModalOpen(false)}
          onReceived={async (result) => {
            setPage(1);
            await invalidateMoneyFlowLocation(queryClient, {
              ownerUserId: profile.id,
              locationId: selectedLocation.id,
            }, { throwOnError: true });
            setBranchReceiptModalOpen(false);
            toast.success(copy(`รับยางเข้าสาขาแล้ว · บิล ${result.billNo}`));
          }}
        />
      )}
      {viewingBranchReceipt && (
        <BranchRubberReceiptDetailModal
          bill={viewingBranchReceipt}
          onClose={() => setViewingBranchReceipt(null)}
        />
      )}
      <SharePdfWaitingModal open={pdfShare.waiting} onCancel={pdfShare.cancel} />
      {pdfShare.canRetry && !pdfShare.retryError && <button type="button" disabled={pdfShare.busy} onClick={() => void pdfShare.retryShare()} className="focus-ring mt-4 min-h-11 rounded-md bg-actionSecondary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">แชร์ PDF อีกครั้ง</button>}
      {pdfShare.canRetry && pdfShare.retryError && <ModalShell nativeModal closeOnEscape title="แชร์ PDF บิลรับซื้อ" size="compact" onClose={pdfShare.cancel} closeDisabled={pdfShare.busy}>
        <p role="alert" className="text-pretty text-sm text-clay">{pdfShare.retryError}</p>
        <button type="button" disabled={pdfShare.busy} onClick={() => void pdfShare.retryShare()} className="focus-ring mt-4 min-h-11 rounded-md bg-commit px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">แชร์ PDF อีกครั้ง</button>
      </ModalShell>}
        </div>
      )}
    </section>
  );
}
