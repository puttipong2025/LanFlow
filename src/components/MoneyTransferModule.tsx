"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  Trash2,
} from "lucide-react";
import type { Location, MoneyTransfer, Profile } from "@/types";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { runBlockingEdit } from "@/lib/run-blocking-edit";

import {
  getMoneyTransferReceiptSourceDetails,
  isMoneyTransferMissingError,
  loadMoneyTransferDetail,
  type MoneyTransferStatusFilter,
  type MoneyTransferKindFilter,
  useMoneyTransferList,
  useMoneyTransferMutations,
} from "@/hooks/useMoneyTransfers";
import { useBranchTransferReceipts } from "@/hooks/useBranchTransferReceipts";
import { useCustomers } from "@/hooks/useCustomers";
import {
  receiptPdfFilename,
} from "@/lib/rubber-bills/print-receipt";
import { ModalShell } from "@/components/shared/ModalShell";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { cn } from "@/lib/cn";
import { getMoneyTransferPaymentSummary } from "@/lib/money-transfers/state";

import { CustomerTransferForm } from "./money-transfer/CustomerTransferForm";
import { BranchTransferForm } from "./money-transfer/BranchTransferForm";
import { TransportTransferForm } from "./money-transfer/TransportTransferForm";
import { RubberExportWorkTransferForm } from "./money-transfer/RubberExportWorkTransferForm";
import { LegacyBranchTransferDetailsModal } from "./money-transfer/LegacyBranchTransferDetailsModal";
import { MoneyTransferSourceDetailsModal } from "./money-transfer/MoneyTransferSourceDetailsModal";
import { BranchTransferReceiptModal } from "./money-transfer/BranchTransferReceiptModal";
import { PaymentBundleDialog } from "./money-transfer/PaymentBundleDialog";
import { PurchaseSupplementSlipDialog } from "./money-transfer/PurchaseSupplementSlipDialog";
import { PurchaseAdvanceDialog } from "./money-transfer/PurchaseAdvanceDialog";
import { MoneyTransferReceiptPreview, type ReceiptPreview } from "./money-transfer/MoneyTransferReceiptPreview";
import { MoneyTransferHeaderActions } from "./money-transfer/MoneyTransferHeaderActions";
import {
  MONEY_TRANSFER_STATUS_FILTERS,
  MONEY_TRANSFER_STATUS_LABELS,
  MONEY_TRANSFER_STATUS_STYLES,
} from "./money-transfer/status-display";
import {
  getMoneyTransferReportLockedDeleteMessage,
  getMoneyTransferSaveFailureMessage,
} from "./money-transfer/error-messages";
import {
  buildMoneyTransferReceiptModel,
  getMoneyTransferPrintBlockReason,
  renderMoneyTransferReceiptHtml,
  shortTransferId,
} from "./money-transfer/money-transfer-print";

type Props = {
  locationId: string;
  locations: Location[];
  online: boolean;
  profile: Profile;
  initialEditTransferId?: string | null;
  onInitialEditTransferHandled?: () => void;
  onOpenRubberExport?: (exportId: string, locationId: string) => void;
};

type TransferStatusFilter = MoneyTransferStatusFilter;

const PAGE_SIZE = 20;
const MONEY_TRANSFER_CURRENCY_FORMATTER = new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: "THB",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const MONEY_TRANSFER_AMOUNT_FORMATTER = new Intl.NumberFormat("th-TH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
function formatMoneyTransferCurrency(value: number) {
  return MONEY_TRANSFER_CURRENCY_FORMATTER.format(value);
}

export function MoneyTransferModule({
  locationId,
  locations,
  online,
  profile,
  initialEditTransferId,
  onInitialEditTransferHandled,
  onOpenRubberExport,
}: Props) {
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<TransferStatusFilter>("pending");
  const [kindFilter, setKindFilter] = useState<MoneyTransferKindFilter>("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const {
    transfers,
    statusCounts,
    hasMore,
    loadMore,
    isLoadingMore,
  } = useMoneyTransferList({ locationId, status: statusFilter, search: debouncedSearch, kind: kindFilter });
  const { addTransfer, updateTransfer, updateWorkTransferSlips, deleteTransfer } =
    useMoneyTransferMutations(
      locationId,
      profile.id,
      () => window.setTimeout(() => setToastMsg("บันทึกสำเร็จ แต่รีเฟรชข้อมูลไม่สำเร็จ กรุณาลองใหม่"), 0),
    );
  const { customers } = useCustomers();

  const [showTypeSelector, setShowTypeSelector] = useState(false);
  const [activeFormType, setActiveFormType] = useState<'customer' | 'transport' | 'branch' | 'rubber_export_work' | 'time_payroll' | null>(null);
  const [editTransfer, setEditTransfer] = useState<MoneyTransfer | null>(null);
  const [advanceTransfer, setAdvanceTransfer] = useState<{ transfer: MoneyTransfer; ownerId: string } | null>(null);
  const [supplementTransfer, setSupplementTransfer] = useState<{ transfer: MoneyTransfer; ownerUserId: string } | null>(null);
  const [legacyBranchTransfer, setLegacyBranchTransfer] = useState<MoneyTransfer | null>(null);
  const [deleteConfirmTransfer, setDeleteConfirmTransfer] = useState<MoneyTransfer | null>(null);
  const [deleteAlertDescription, setDeleteAlertDescription] = useState<string | null>(null);
  const [detailTransfer, setDetailTransfer] = useState<MoneyTransfer | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<ReceiptPreview | null>(null);
  const receiptPreviewRequest = useRef<AbortController | null>(null);
  const [bundleDialog, setBundleDialog] = useState<MoneyTransfer | "create" | null>(null);
  const [branchReceiptId, setBranchReceiptId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const deleteLockRef = useRef(false);
  const [page, setPage] = useState(1);
  const branchReceipts = useBranchTransferReceipts(profile.id, locationId, branchReceiptId, { includePending: false });
  const offlineMessage = "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น";
  const canManageSystem = profile.role === "super_admin" || profile.canAccessSystemManager === true;
  const branchRecipientLocations = useMemo(() => locations.filter((location) => (
    location.active
    && (canManageSystem || profile.locationIds.includes(location.id))
  )), [canManageSystem, locations, profile.locationIds]);
  const transferRows = useMemo(() => transfers.map((transfer) => ({
    transfer,
    summary: getMoneyTransferPaymentSummary(transfer),
  })), [transfers]);

  const totalPages = Math.max(1, Math.ceil(transferRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedRows = transferRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 400);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
    setReceiptPreview(null);
    setAdvanceTransfer(null);
    setSupplementTransfer(null);
    return () => receiptPreviewRequest.current?.abort();
  }, [locationId, profile.id]);

  const copyToClipboard = useCallback(async (value: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setToastMsg(successMessage);
    } catch {
      setToastMsg("คัดลอกไม่สำเร็จ กรุณาลองใหม่");
    }
  }, []);

  const handleSave = useCallback(
    async (transfer: MoneyTransfer) => {
      if (submitLockRef.current) return;
      if (!online) {
        setToastMsg(offlineMessage);
        return;
      }
      const isEditing = Boolean(editTransfer);
      submitLockRef.current = true;
      setIsSubmitting(true);
      try {
        if (transfer.transferType === "rubber_export_work" || transfer.transferType === "time_payroll") await updateWorkTransferSlips.mutateAsync(transfer);
        else if (isEditing) await updateTransfer.mutateAsync(transfer);
        else await addTransfer.mutateAsync(transfer);

        if (!isEditing && transfer.transferType === "branch") {
          setStatusFilter("branch_pending_receipt");
          setPage(1);
        }
        setActiveFormType(null);
        setEditTransfer(null);
        setToastMsg("บันทึกรายการโอนเงินสำเร็จ");
      } catch (error) {
        console.error("Failed to save transfer:", error);
        setToastMsg(getMoneyTransferSaveFailureMessage(error));
      } finally {
        submitLockRef.current = false;
        setIsSubmitting(false);
      }
    },
    [editTransfer, addTransfer, updateTransfer, updateWorkTransferSlips, online, offlineMessage]
  );

  const handleDeleteConfirm = useCallback(() => {
    if (deleteLockRef.current || !deleteConfirmTransfer) return;
    if (!online) {
      setToastMsg(offlineMessage);
      return;
    }
    deleteLockRef.current = true;
    deleteTransfer.mutate(deleteConfirmTransfer, {
      onSuccess: (result) => {
        setDeleteConfirmTransfer(null);
        setToastMsg(result.status === "pending_approval"
          ? "ส่งคำขอลบให้ผู้จัดการระบบแล้ว"
          : "ลบรายการโอนเงินสำเร็จ");
      },
      onError: (err) => {
        if (isMoneyTransferMissingError(err)) {
          setDeleteConfirmTransfer(null);
          setToastMsg("ไม่พบรายการโอนแล้ว ระบบกำลังโหลดรายการล่าสุด");
          return;
        }
        if (err.message.startsWith("MT_REVISION_CONFLICT:")) {
          setDeleteConfirmTransfer(null);
          setToastMsg("รายการโอนถูกเปลี่ยนแล้ว กรุณาตรวจสอบข้อมูลล่าสุดก่อนลบอีกครั้ง");
          return;
        }
        console.error("Failed to delete transfer:", err);
        const reportLockedMessage = getMoneyTransferReportLockedDeleteMessage(err);
        if (reportLockedMessage) {
          setDeleteConfirmTransfer(null);
          setDeleteAlertDescription(reportLockedMessage);
          return;
        }
        setToastMsg("เกิดข้อผิดพลาดในการลบ");
      },
      onSettled: () => {
        deleteLockRef.current = false;
      },
    });
  }, [deleteConfirmTransfer, deleteTransfer, online, offlineMessage]);

  const handleEdit = useCallback(async (t: Pick<MoneyTransfer, "id">) => {
    if (!online) {
      setToastMsg(offlineMessage);
      return;
    }
    try {
      const detail = await runBlockingEdit(signal => loadMoneyTransferDetail(t.id, signal));
      if (detail.transferType === 'rubber_export_work' || detail.transferType === 'time_payroll') {
        setEditTransfer(detail);
        setActiveFormType(detail.transferType);
        return;
      }
      if (detail.transferType === 'branch') {
        if (detail.receiptContractVersion !== 1) {
          setLegacyBranchTransfer(detail);
          return;
        }
        if (detail.branchReceiptStatus === "received") {
          setBranchReceiptId(detail.id);
          return;
        }
        setEditTransfer(detail);
        setActiveFormType('branch');
        return;
      }
      setEditTransfer(detail);
      setActiveFormType(detail.transferType === 'transport' ? 'transport' : 'customer');
    } catch (error) {
      setToastMsg(error instanceof Error ? error.message : "โหลดรายละเอียดรายการโอนไม่สำเร็จ");
    }
  }, [online, offlineMessage]);

  const openReceiptPreview = async (transfer: MoneyTransfer) => {
    if (!online) {
      setToastMsg(offlineMessage);
      return;
    }
    const blockReason = getMoneyTransferPrintBlockReason(transfer);
    if (blockReason) {
      setToastMsg(blockReason);
      return;
    }

    receiptPreviewRequest.current?.abort();
    const controller = new AbortController();
    receiptPreviewRequest.current = controller;
    const { signal } = controller;
    const request = { shortId: shortTransferId(transfer.id), locationId };
    setReceiptPreview(request);
    try {
      const detailTransfer = await loadMoneyTransferDetail(transfer.id, signal);
      signal.throwIfAborted();
      if (detailTransfer.locationId !== locationId) {
        throw new Error("รายการโอนถูกย้ายไปสาขาอื่น กรุณาโหลดรายการล่าสุด");
      }
      const detailBlockReason = getMoneyTransferPrintBlockReason(detailTransfer);
      if (detailBlockReason) throw new Error(detailBlockReason);
      const items = detailTransfer.items ?? [];
      const sourceDetails = items.length > 0
        ? await getMoneyTransferReceiptSourceDetails(transfer.id, signal)
        : [];
      signal.throwIfAborted();
      const sourceDetailsById = new Map(sourceDetails.map((item) => [item.id, item]));
      const enrichedTransfer: MoneyTransfer = {
        ...detailTransfer,
        items: items.map((item) => {
          const detail = sourceDetailsById.get(item.id);
          if (
            !detail
            || detail.sourceType !== item.sourceType
            || detail.sourceId !== item.sourceId
          ) {
            throw new Error("ไม่พบรายละเอียดต้นทางของรายการโอนเงิน");
          }
          return { ...item, ...detail, customerName: item.customerName, amount: item.amount };
        }),
      };
      const model = buildMoneyTransferReceiptModel(enrichedTransfer, locations);
      const document = {
        html: renderMoneyTransferReceiptHtml(model),
        filename: receiptPdfFilename("LanFlow-money-transfer", model.shortId),
      };
      setReceiptPreview((current) => current === request ? { ...request, document } : current);
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : "โหลดพรีวิวใบรายการโอนเงินไม่สำเร็จ";
      setReceiptPreview((current) => current === request ? { ...request, error: message } : current);
    } finally {
      if (receiptPreviewRequest.current === controller) receiptPreviewRequest.current = null;
    }
  };

  const activeReceiptPreview = receiptPreview?.locationId === locationId ? receiptPreview : null;
  const handleOpenDetail = useCallback(async (transferId: string) => {
    try {
      setDetailTransfer(await loadMoneyTransferDetail(transferId));
    } catch (error) {
      setToastMsg(error instanceof Error ? error.message : "โหลดรายละเอียดรายการโอนไม่สำเร็จ");
    }
  }, []);

  useEffect(() => {
    if (!initialEditTransferId) return;
    void handleEdit({ id: initialEditTransferId });
    onInitialEditTransferHandled?.();
  }, [initialEditTransferId, handleEdit, onInitialEditTransferHandled]);

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toastMsg && (
        <div role="status" className="fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-lg bg-leaf px-4 py-2 text-sm font-semibold text-white shadow-lg">
          {toastMsg}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col items-start gap-3 rounded-md border border-black/10 bg-white p-3 shadow-panel sm:p-4">
        <div>
          <h2 className="text-balance text-xl font-bold text-ink">
            <ArrowDownUp size={22} className="mr-2 inline-block text-river" />
            ระบบโอนเงิน
          </h2>
          <p className="mt-1 text-pretty text-sm text-ink/60">
            สร้างรายการโอนเงินจากบิลยางและใบชั่ง พร้อมอัปโหลดสลิป
          </p>
        </div>
        {!activeFormType && <MoneyTransferHeaderActions online={online} selectorOpen={showTypeSelector}
          onToggleSelector={() => setShowTypeSelector((current) => !current)} onOpenBundle={() => setBundleDialog("create")}
          onSelectType={(type) => { setActiveFormType(type); setShowTypeSelector(false); setEditTransfer(null); }} />}
      </div>

      {/* Forms */}
      {activeFormType === 'customer' && (
        <ModalShell
          title={editTransfer ? "แก้ไขรายการโอนเงิน" : "สร้างรายการโอนเงินใหม่"}
          subtitle="โอนให้ลูกค้าจากบิลยางหรือใบชั่ง"
          size="wide"
          closeOnEscape
          closeDisabled={isSubmitting}
          onClose={() => {
            setActiveFormType(null);
            setEditTransfer(null);
          }}
        >
          <CustomerTransferForm
            locationId={locationId}
            online={online}
            profile={profile}
            customers={customers}
            editTransfer={editTransfer}
            submitting={isSubmitting}
            onSave={handleSave}
            onCancel={() => {
              setActiveFormType(null);
              setEditTransfer(null);
            }}
          />
        </ModalShell>
      )}
      {activeFormType === 'transport' && (
        <ModalShell
          title={editTransfer ? "แก้ไขรายการโอนเงิน (รถขนส่ง)" : "สร้างรายการโอนเงินใหม่ (รถขนส่ง)"}
          subtitle="บันทึกค่าขนส่งและหลักฐานการโอน"
          size="wide"
          closeOnEscape
          closeDisabled={isSubmitting}
          onClose={() => {
            setActiveFormType(null);
            setEditTransfer(null);
          }}
        >
          <TransportTransferForm
            locationId={locationId}
            online={online}
            editTransfer={editTransfer}
            submitting={isSubmitting}
            onSave={handleSave}
            onCancel={() => {
              setActiveFormType(null);
              setEditTransfer(null);
            }}
          />
        </ModalShell>
      )}
      {activeFormType === 'branch' && (
        <ModalShell
          title={editTransfer ? "แก้ไขรายการโอนให้สาขา" : "สร้างรายการโอนให้สาขา"}
          subtitle="บันทึกยอดรับของสาขาผู้รับจากหลักฐานการโอน"
          size="wide"
          closeOnEscape
          closeDisabled={isSubmitting}
          onClose={() => {
            if (submitLockRef.current) return;
            setActiveFormType(null);
            setEditTransfer(null);
          }}
        >
          <BranchTransferForm
            locationId={locationId}
            online={online}
            profile={profile}
            locations={branchRecipientLocations}
            editTransfer={editTransfer}
            submitting={isSubmitting}
            onSave={handleSave}
            onCancel={() => {
              if (submitLockRef.current) return;
              setActiveFormType(null);
              setEditTransfer(null);
            }}
          />
        </ModalShell>
      )}
      {(activeFormType === 'rubber_export_work' || activeFormType === 'time_payroll') && editTransfer && (
        <ModalShell
          title={editTransfer.transferType === "time_payroll" ? `${editTransfer.timePayrollSourceLabel ?? "รายการเวลาและเงินเดือน"} — ${editTransfer.timePayrollEmployeeName ?? "พนักงาน"}` : `ค่าทำงานส่งออกยาง ${editTransfer.rubberExportNo ?? ""}`}
          subtitle={`สาขาต้นทาง: ${locations.find((location) => location.id === editTransfer.locationId)?.name ?? "ไม่ระบุสาขา"}`}
          size="wide"
          closeOnEscape
          closeDisabled={isSubmitting}
          onClose={() => { setActiveFormType(null); setEditTransfer(null); }}
        >
          <RubberExportWorkTransferForm
            transfer={editTransfer}
            sourceLocationName={locations.find((location) => location.id === editTransfer.locationId)?.name ?? "ไม่ระบุสาขา"}
            online={online}
            submitting={isSubmitting}
            onSave={handleSave}
            onCancel={() => { setActiveFormType(null); setEditTransfer(null); }}
            onOpenSource={onOpenRubberExport && editTransfer.rubberExportId
              ? () => onOpenRubberExport(editTransfer.rubberExportId!, editTransfer.locationId)
              : undefined}
          />
        </ModalShell>
      )}
      {bundleDialog && <PaymentBundleDialog locationId={locationId} profileId={profile.id} customers={customers}
        online={online} initialBundle={bundleDialog === "create" ? null : bundleDialog}
        onSaved={() => setToastMsg("บันทึกสำเร็จ")}
        onClose={() => setBundleDialog(null)} />}
      {advanceTransfer && advanceTransfer.ownerId === profile.id && advanceTransfer.transfer.locationId === locationId && <PurchaseAdvanceDialog
        key={`${profile.id}:${advanceTransfer.transfer.id}`} transfer={advanceTransfer.transfer} ownerUserId={profile.id}
        onClose={() => setAdvanceTransfer(current => current === advanceTransfer ? null : current)} />}
      {supplementTransfer && supplementTransfer.ownerUserId === profile.id && supplementTransfer.transfer.locationId === locationId
        && <PurchaseSupplementSlipDialog transfer={supplementTransfer.transfer} ownerUserId={profile.id}
          onClose={() => setSupplementTransfer(current => current === supplementTransfer ? null : current)} />}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {MONEY_TRANSFER_STATUS_FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setStatusFilter(value);
                setPage(1);
              }}
              aria-pressed={statusFilter === value}
              className={cn(
                "focus-ring inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-semibold text-white",
                statusFilter === value ? "bg-leaf" : "bg-actionSecondary hover:bg-actionSecondary/90",
              )}
            >
              {label}
              <span className="min-w-5 rounded-full bg-amber px-1.5 py-0.5 text-center text-[10px] font-extrabold leading-none text-white tabular-nums">
                {statusCounts[value] ?? 0}
              </span>
            </button>
          ))}
          <div className="flex rounded-md border border-black/10 bg-white p-1" role="group" aria-label="รูปแบบรายการ">
            {([['all', 'ทั้งหมด'], ['single', 'รายการเดี่ยว'], ['bundle', 'ชุดรวม']] as const).map(([value, label]) => <button
              key={value} type="button" aria-pressed={kindFilter === value}
              onClick={() => { setKindFilter(value); setPage(1); }}
              className={cn("focus-ring rounded px-2.5 py-1 text-xs font-semibold", kindFilter === value ? "bg-river text-white" : "text-ink/65 hover:bg-field")}>{label}</button>)}
          </div>
          <input
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            aria-label="ค้นหารายการโอนเงิน"
            placeholder="ค้นหาปลายทาง บัญชี หรือเลข REX"
            className="focus-ring h-10 w-full rounded-md border border-black/20 bg-white px-3 text-sm sm:w-72"
          />
        </div>
      </div>

      {/* Transfer List */}
      {transfers.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-panel">
          <div className="flex items-center justify-between border-b border-black/5 bg-field/60 px-5 py-3">
            <h3 className="font-bold text-ink">
              <CheckCircle2 size={16} className="mr-1.5 inline-block text-river" />
              รายการโอนเงิน ({transferRows.length} รายการ)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-black/5 bg-field/30 text-left text-xs font-bold uppercase tracking-wider text-ink/50">
                  <th className="px-3 py-3">จัดการ</th>
                  <th className="px-3 py-3">#</th>
                  <th className="px-3 py-3 text-center">รายการ</th>
                  <th className="px-3 py-3">ปลายทาง</th>
                  <th className="px-3 py-3">บัญชีธนาคาร</th>
                  <th className="px-3 py-3 text-right">ยอดที่ต้องจ่าย</th>
                  <th className="px-3 py-3 text-right">ยอดรวมสลิป</th>
                  <th className="px-3 py-3 text-center">สลิป</th>
                  <th className="px-3 py-3">ประเภท</th>
                  <th className="px-3 py-3">สถานะ</th>
                  <th className="px-3 py-3">ผู้สร้างรายการ</th>
                  <th className="px-3 py-3">วันที่สร้าง</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map(({ transfer: t, summary }, idx) => {
                  const canCopyAmount = summary.status === "pending" || summary.status === "partial";
                  const isLegacyBranchTransfer = t.transferType === "branch"
                    && t.receiptContractVersion !== 1;
                  const displayedStatus = t.virtualStatus ?? summary.status;
                  const isReceivedBranchTransfer = displayedStatus === "branch_received";
                  const amountToCopy = summary.status === "partial"
                    ? Math.max(summary.amountDue - summary.amountPaid - (t.branchPaidAmount ?? 0), 0)
                    : summary.amountDue;
                  const formattedAmountToCopy = MONEY_TRANSFER_AMOUNT_FORMATTER.format(amountToCopy);

                  return (
                  <tr key={t.id} data-transfer-id={t.id} className="border-b border-black/5 transition-colors hover:bg-mint/20">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void openReceiptPreview(t)}
                          disabled={!online || t.isPaymentBundle || Boolean(getMoneyTransferPrintBlockReason(t))}
                          aria-label={`ดูใบโอน ${shortTransferId(t.id)}`}
                          className="focus-ring inline-flex h-10 items-center gap-1.5 rounded-md bg-actionSecondary px-3 text-xs font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-40"
                          title={!online ? offlineMessage : getMoneyTransferPrintBlockReason(t) ?? "ดูใบโอน 80 มม."}
                        >
                          <Eye size={14} />
                          ดูใบโอน
                        </button>
                        {!isLegacyBranchTransfer && !isReceivedBranchTransfer && (
                          <button
                            type="button"
                            onClick={() => t.isPaymentBundle ? setBundleDialog(t) : void handleEdit(t)}
                            disabled={!online || Boolean(t.reportLockNo) || (!t.isPaymentBundle && !!t.hasPurchaseCancellation)}
                            className="focus-ring inline-flex h-10 items-center gap-1.5 rounded-md bg-amber px-3 text-xs font-semibold text-white shadow-sm hover:bg-amber/90 disabled:cursor-not-allowed disabled:opacity-40"
                            title={t.reportLockNo
                              ? `ล็อกโดยรายงาน ${t.reportLockNo} — ต้องลบรายงานล่าสุดตามลำดับก่อน`
                              : !t.isPaymentBundle && t.hasPurchaseCancellation
                                ? "เก็บหลักฐานเดิมไว้ กรุณาเลือกบิลใช้จ่ายล่วงหน้าหรือเพิ่มสลิปจ่ายส่วนต่าง"
                              : online
                                ? "แก้ไข"
                                : offlineMessage}
                          >
                            {t.isPaymentBundle ? <Eye size={16} /> : <Edit3 size={16} />}
                            {t.isPaymentBundle ? "ดูชุด" : "แก้"}
                          </button>
                        )}
                        {summary.status === "advance_payment" && t.transferType === "customer" && (
                          <button type="button" disabled={!online} onClick={() => setAdvanceTransfer({ transfer: t, ownerId: profile.id })}
                            className="focus-ring min-h-10 rounded-md border px-3 text-xs font-semibold disabled:opacity-40">เลือกบิลใช้จ่ายล่วงหน้า</button>
                        )}
                        {(t.reportLockNo || t.hasPurchaseCancellation || (t.purchaseCashReturned ?? 0) > 0) && summary.status === "partial" && t.transferType === "customer" && (
                          <button type="button" disabled={!online} onClick={() => setSupplementTransfer({ transfer: t, ownerUserId: profile.id })}
                            className="focus-ring inline-flex h-10 items-center rounded-md bg-commit px-3 text-xs font-semibold text-white disabled:opacity-40">
                            เพิ่มสลิปจ่ายส่วนต่าง
                          </button>
                        )}
                        {!t.isPaymentBundle && t.transferType !== "rubber_export_work" && t.transferType !== "time_payroll"
                          && (t.transferType !== "branch"
                            || t.createdByUserId === profile.id
                            || (Boolean(t.createdByUserId)
                              && t.receiptContractVersion === 1
                              && canManageSystem)) && <button
                          type="button"
                          onClick={() => setDeleteConfirmTransfer(t)}
                          disabled={!online || Boolean(t.reportLockNo) || isLegacyBranchTransfer || !!t.hasPurchaseCancellation}
                          className="focus-ring inline-flex h-10 items-center gap-1.5 rounded-md bg-clay px-3 text-xs font-semibold text-white hover:bg-clay/90 disabled:cursor-not-allowed disabled:opacity-40"
                          title={isLegacyBranchTransfer
                            ? "รายการโอนระหว่างสาขารุ่นเดิมเป็นข้อมูลอ่านอย่างเดียว"
                            : t.reportLockNo
                              ? `ล็อกโดยรายงาน ${t.reportLockNo} — ต้องลบรายงานล่าสุดตามลำดับก่อน`
                              : t.hasPurchaseCancellation
                                ? "เก็บหลักฐานการจ่ายจริงของบิลที่ยกเลิกไว้"
                              : online ? "ลบ" : offlineMessage}
                        >
                          <Trash2 size={14} />
                          ลบ
                        </button>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-ink/40">{(currentPage - 1) * PAGE_SIZE + idx + 1}</td>
                    <td className="px-3 py-2.5 text-center">
                      {t.isPaymentBundle ? <button type="button" onClick={() => setBundleDialog(t)}
                        className="focus-ring inline-flex h-10 items-center gap-1 rounded-md bg-actionSecondary px-3 text-xs font-semibold text-white">
                        <Eye size={15} /> {t.bundleSummary?.childCount ?? 0}
                      </button> : t.transferType === "rubber_export_work" ? (
                        onOpenRubberExport && t.rubberExportId ? (
                          <button type="button" onClick={() => onOpenRubberExport(t.rubberExportId!, t.locationId)}
                            className="focus-ring rounded text-xs font-semibold text-river underline" title="เปิดรายการส่งออกยาง">
                            {t.rubberExportNo ?? "REX"}
                          </button>
                        ) : <span className="text-xs font-semibold text-river">{t.rubberExportNo ?? "REX"}</span>
                      ) : t.transferType === "time_payroll" ? <span className="text-xs font-semibold text-river">{t.timePayrollSourceLabel ?? "เวลา/เงินเดือน"}</span> : t.transferType === "branch" ? <button
                        type="button"
                        onClick={() => isLegacyBranchTransfer
                          ? setLegacyBranchTransfer(t)
                          : setBranchReceiptId(t.id)}
                        disabled={!online}
                        aria-label={`เปิดรายละเอียดการโอนให้สาขา ${shortTransferId(t.id)}`}
                        className="focus-ring inline-flex h-10 items-center justify-center gap-1.5 rounded-md bg-actionSecondary px-3 text-xs font-semibold text-white hover:bg-actionSecondary/90 disabled:opacity-40"
                      >
                        <Eye size={15} /> ดู
                      </button> : <button
                        type="button"
                        onClick={() => void handleOpenDetail(t.id)}
                        disabled={(t.sourceCount ?? 0) === 0}
                        aria-label={`ดูรายละเอียดต้นทาง ${t.sourceCount ?? 0} รายการ รายการโอนเงิน ${shortTransferId(t.id)}`}
                        title={(t.sourceCount ?? 0) > 0 ? "ดูรายละเอียดบิลยาง" : "ไม่มีบิลยาง"}
                        className="focus-ring inline-flex h-10 items-center justify-center gap-1.5 rounded-md bg-actionSecondary px-3 text-xs font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Eye size={15} />
                        <span className="tabular-nums">{t.sourceCount ?? 0}</span>
                      </button>}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-ink">{t.transferType === "rubber_export_work"
                      ? <span>{t.isPaymentBundle ? "ชุดรวมค่าทำงาน" : `ค่าทำงาน ${t.rubberExportNo ?? "REX"}`}<span className="block text-xs font-normal text-ink/60">สาขาต้นทาง: {locations.find((location) => location.id === t.locationId)?.name ?? "ไม่ระบุสาขา"}</span></span>
                      : t.transferType === "time_payroll" ? <span>{t.timePayrollEmployeeName ?? "พนักงาน"}<span className="block text-xs font-normal text-ink/60">{t.timePayrollSourceLabel ?? "เวลาและเงินเดือน"}</span></span>
                      : t.customerName ?? t.transportStaffName ?? t.targetLocationName ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      {t.accountNumber ? (
                        <div className="max-w-[240px] rounded border border-sky-200/70 bg-sky-50/60 p-1.5 text-[11px]">
                          {t.bankName && <span className="block font-bold text-sky-800">{t.bankName}</span>}
                          <div className="mt-0.5 flex items-center gap-1">
                            <span className="font-mono tabular-nums text-ink/80">{t.accountNumber}</span>
                            <button
                              type="button"
                              onClick={() => void copyToClipboard(t.accountNumber!, "คัดลอกเลขบัญชีแล้ว")}
                              aria-label={`คัดลอกเลขบัญชี ${t.accountNumber}`}
                              title="คัดลอกเลขบัญชี"
                              className="focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded bg-actionSecondary px-2 text-xs font-semibold text-white hover:bg-actionSecondary/90"
                            >
                              <Copy size={12} />
                              คัดลอก
                            </button>
                          </div>
                          {t.accountName && <span className="block truncate text-[10px] text-ink/50">{t.accountName}</span>}
                        </div>
                      ) : (
                        <span className="text-xs text-ink/30">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex min-w-[168px] flex-col items-end gap-1.5">
                        <span className="font-mono font-bold tabular-nums text-river">
                          {formatMoneyTransferCurrency(summary.amountDue)}
                        </span>
                        {summary.status === "partial" && (
                          <span className="text-xs font-semibold tabular-nums text-amber">
                            คงเหลือ {formatMoneyTransferCurrency(amountToCopy)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(
                            amountToCopy.toFixed(2),
                            `คัดลอกยอด ${formattedAmountToCopy} บาทแล้ว`,
                          )}
                          disabled={!canCopyAmount}
                          aria-label={`คัดลอกยอด ${formattedAmountToCopy} บาท`}
                          title={canCopyAmount
                            ? `คัดลอกยอด ${formattedAmountToCopy} บาท`
                            : "คัดลอกยอดได้เฉพาะรายการรอโอนหรือค้างจ่าย"}
                          className="focus-ring inline-flex h-10 items-center justify-center gap-1 rounded bg-actionSecondary px-2 text-xs font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Copy size={12} />
                          คัดลอกยอด
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-leaf">{formatMoneyTransferCurrency(summary.amountPaid)}</td>
                    <td className="px-3 py-2.5 text-center"><span className="rounded-full bg-river/10 px-2 py-0.5 text-xs font-bold text-river">{t.slipCount ?? t.slips?.length ?? 0}</span></td>
                    <td className="px-3 py-2.5">
                      <span className={cn(
                        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold",
                        t.transferType === "customer" && "bg-blue-100 text-blue-700",
                        t.transferType === "transport" && "bg-orange-100 text-orange-700",
                        t.transferType === "branch" && "bg-purple-100 text-purple-700",
                        t.transferType === "rubber_export_work" && "bg-river/10 text-river", t.transferType === "time_payroll" && "bg-mint text-leaf",
                      )}>
                        {t.isPaymentBundle ? "ชุดรวม" : t.transferType === "customer" ? "ลูกค้า" : t.transferType === "transport" ? "รถขนส่ง" : t.transferType === "branch" ? "ให้สาขา" : t.transferType === "time_payroll" ? "เวลา/เงินเดือน" : "ค่าทำงาน REX"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", MONEY_TRANSFER_STATUS_STYLES[displayedStatus])}>
                        {MONEY_TRANSFER_STATUS_LABELS[displayedStatus]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-sm text-ink/60">{t.createdByName ?? "—"}</td>
                    <td className="px-3 py-2.5 text-sm text-ink/60">
                      {t.createdAt ? formatBangkokDateTime(t.createdAt) : "—"}
                    </td>
                  </tr>
                  );
                })}
                {transferRows.length === 0 && (
                  <tr><td colSpan={12} className="px-6 py-10 text-center text-sm text-ink/45">ไม่มีรายการในสถานะนี้</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-col gap-3 border-t border-black/5 px-4 pb-4 pt-3 lg:flex-row lg:items-center lg:justify-between">
            <p className="text-sm text-ink/60">
              แสดง {transferRows.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, transferRows.length)} จาก {transferRows.length} รายการ
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={currentPage === 1}
                className="focus-ring flex items-center gap-1.5 rounded-md bg-actionSecondary px-3 py-2 text-sm font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft size={16} /> ก่อนหน้า
              </button>
              <span className="min-w-20 text-center text-sm font-semibold tabular-nums text-ink">หน้า {currentPage}/{totalPages}</span>
              <button
                type="button"
                onClick={async () => {
                  if (currentPage === totalPages && hasMore) {
                    const result = await loadMore();
                    if (result.isError) return;
                  }
                  setPage((current) => current + 1);
                }}
                disabled={isLoadingMore || (currentPage === totalPages && !hasMore)}
                className="focus-ring flex items-center gap-1.5 rounded-md bg-actionSecondary px-3 py-2 text-sm font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isLoadingMore ? "กำลังโหลด..." : "ถัดไป"} <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {transfers.length === 0 && !activeFormType && (
        <div className="rounded-xl border border-dashed border-black/10 bg-white/60 px-8 py-12 text-center">
          <ArrowDownUp size={48} className="mx-auto mb-3 text-ink/20" />
          <p className="text-lg font-semibold text-ink/40">ยังไม่มีรายการโอนเงิน</p>
          <p className="mt-1 text-sm text-ink/30">กดปุ่ม &quot;สร้างรายการโอน&quot; เพื่อเริ่มต้น</p>
        </div>
      )}

      {detailTransfer && (
        <MoneyTransferSourceDetailsModal
          transfer={detailTransfer}
          onClose={() => setDetailTransfer(null)}
        />
      )}

      {branchReceiptId && (branchReceipts.detail ? (
        <BranchTransferReceiptModal
          transfer={branchReceipts.detail}
          online={online}
          onReceive={(revisionNo) => branchReceipts.receive.mutateAsync({ id: branchReceiptId, revisionNo })}
          onClose={() => setBranchReceiptId(null)}
        />
      ) : (
        <ModalShell title="รายละเอียดการโอนให้สาขา" onClose={() => setBranchReceiptId(null)} size="compact" nativeModal>
          <div className="space-y-3 text-center">
            <p className="text-sm text-ink/60">{branchReceipts.detailError ?? "กำลังโหลดรายละเอียด..."}</p>
            {branchReceipts.detailError && <button type="button" onClick={() => void branchReceipts.retryDetail()} className="focus-ring rounded-md bg-river px-3 py-2 text-sm font-semibold text-white">ลองใหม่</button>}
          </div>
        </ModalShell>
      ))}

      {legacyBranchTransfer && (
        <LegacyBranchTransferDetailsModal
          transfer={legacyBranchTransfer}
          locations={locations}
          onClose={() => setLegacyBranchTransfer(null)}
        />
      )}

      <AlertDialog
        open={Boolean(deleteConfirmTransfer)}
        title="ยืนยันการลบ"
        description={canManageSystem && deleteConfirmTransfer?.branchReceiptStatus === "received"
          ? "รายการนี้ยืนยันรับเงินแล้ว หากลบ ระบบจะตัดรายการออกจากยอดจ่ายของสาขาต้นทางและยอดรับของสาขาปลายทาง"
          : "คุณแน่ใจหรือไม่ว่าต้องการลบรายการโอนเงินนี้? บิลยาง/ใบชั่งที่เลือกไว้จะสามารถเลือกใช้ใหม่ได้"}
        confirmLabel="ลบ"
        busy={deleteTransfer.isPending}
        onCancel={() => setDeleteConfirmTransfer(null)}
        onConfirm={handleDeleteConfirm}
      />
      <AlertDialog confirmClassName="bg-commit hover:bg-commit/90"
        open={Boolean(deleteAlertDescription)}
        title="ลบรายการไม่ได้"
        description={deleteAlertDescription ?? ""}
        confirmLabel="รับทราบ"
        cancelLabel={null}
        onCancel={() => setDeleteAlertDescription(null)}
        onConfirm={() => setDeleteAlertDescription(null)}
      />
      {activeReceiptPreview && (
        <MoneyTransferReceiptPreview
          preview={activeReceiptPreview}
          online={online}
          offlineMessage={offlineMessage}
          onClose={() => {
            receiptPreviewRequest.current?.abort();
            setReceiptPreview(null);
          }}
        />
      )}
    </div>
  );
}
