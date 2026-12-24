import { usePurchaseCopy, usePurchaseProduct } from "@/lib/purchase-product-context";
import { showsPurchaseProduct } from "@/lib/lanflow/purchase-ui";
import { Check, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AlertDialog } from "@/components/shared/AlertDialog";
import { ModalShell } from "@/components/shared/ModalShell";
import { RubberApprovalPolicyPanel } from "@/components/rubber-bills/RubberApprovalPolicyPanel";
import { PurchaseCorrectionReview } from "@/components/rubber-bills/PurchaseCorrectionReview";
import { useLocations } from "@/hooks/useLocations";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useRubberBillApprovals } from "@/hooks/useRubberBillApprovals";
import { useRubberApprovalPriceAccess } from "@/hooks/useRubberApprovalPriceAccess";
import { useRubberApprovalQueue } from "@/hooks/useRubberApprovalQueue";
import type {
  RubberBillApprovalReason,
  Profile,
  RubberBill,
} from "@/types";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { canApproveRubberBills, canManageSystemFeatures } from "@/lib/permissions";
import { formatNumber } from "@/lib/format";
import { rubberOwnerWork } from "@/lib/rubber-bills/central-sync";
import { PurchaseApprovalHistory, PurchaseApprovalSummary } from "@/components/rubber-bills/PurchaseApprovalHistory";

const operationLabels = {
  create: "สร้างบิล",
  update: "แก้ไขบิล",
  delete: "ลบบิล",
};

const reasonLabels: Record<RubberBillApprovalReason, string> = {
  price: "ราคาเกินเพดาน",
  time: "พ้นเวลาที่กำหนด",
  non_current_date: "วันที่ไม่ใช่วันปัจจุบัน",
  currency_correction: "แก้สกุลเงินที่ยืนยันแล้ว",
  locked_correction: "แก้บิลที่ผูกเอกสาร",
};

function isLockedEdit(request: RubberBill) {
  return request.approvalOperation === "update" && request.approvalReasons?.includes("locked_correction");
}

function approvalSummary(request: RubberBill) {
  return request.approvalProposedSummary ?? {
    customerName: request.customerName,
    billDate: request.billDate,
    billType: request.billType,
    netWeight: request.netWeight,
    averagePrice: request.price,
    netRubberValue: request.rubberValue,
    deductionTotal: request.deductionTotal,
    netTotal: request.netTotal,
  };
}

function matchesReviewedRequest(current: RubberBill, reviewed: RubberBill) {
  if (current === reviewed) return true;
  if (current.approvalRequestId !== reviewed.approvalRequestId || current.locationId !== reviewed.locationId
    || current.id !== reviewed.id || current.revisionNo !== reviewed.revisionNo
    || current.approvalOperation !== reviewed.approvalOperation
    || current.approvalReasons?.join() !== reviewed.approvalReasons?.join()) return false;
  const a = approvalSummary(current);
  const b = approvalSummary(reviewed);
  return a.customerName === b.customerName && a.billDate === b.billDate && a.billType === b.billType
    && a.netWeight === b.netWeight && a.averagePrice === b.averagePrice && a.netRubberValue === b.netRubberValue
    && a.deductionTotal === b.deductionTotal && a.netTotal === b.netTotal;
}

export function RubberBillApprovalModal({
  locationId,
  profile,
  onClose,
  visibleLocationIds,
  pendingLocationIds,
}: {
  locationId: string;
  profile: Profile;
  onClose: () => void;
  visibleLocationIds?: string[];
  pendingLocationIds?: ReadonlySet<string>;
}) {
  const copy = usePurchaseCopy();
  const product = usePurchaseProduct();

  const isOnline = useOnlineStatus();
  const canManageSettings = canManageSystemFeatures(profile);
  const [locationFilter, setLocationFilter] = useState("all");
  const allLocations = locationFilter === "all";
  const { locations, isLoading: locationsLoading, error: locationsError } = useLocations();
  const activeLocations = locations.filter((location) => location.active && profile.locationIds.includes(location.id)
    && (!visibleLocationIds || visibleLocationIds.includes(location.id)));
  const {
    settings,
    isLoading: settingsLoading,
    isFetching: settingsFetching,
    error: settingsError,
    saveGlobalDateRule,
    approveRequest,
    deleteRequest,
  } = useRubberBillApprovals({
    locationId: allLocations ? locationId : locationFilter,
    ownerUserId: profile.id,
  });
  const queue = useRubberApprovalQueue(profile.id, activeLocations, locationFilter, isOnline, pendingLocationIds);
  const [nonCurrentDateRequiresApproval, setNonCurrentDateRequiresApproval] = useState(false);
  const [page, setPage] = useState(1);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [actionErrors, setActionErrors] = useState<Record<string, string | undefined>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<{ kind: "approve" | "delete"; bill: RubberBill } | null>(null);
  const [cancellationReviewReady, setCancellationReviewReady] = useState(false);
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(null);
  const [tab, setTab] = useState<"pending" | "history">("pending");
  const settingsSaveRef = useRef(false);
  const requestLocksRef = useRef(new Set<string>());
  const serverDateRule = settings?.nonCurrentDateRequiresApproval;

  useEffect(() => {
    let active = true;
    let reading = false;
    const refresh = async () => {
      if (!active || reading) return;
      reading = true;
      try {
        const events = await rubberOwnerWork(profile.id);
        if (!active) return;
        const pending = new Set<string>(requestLocksRef.current);
        for (const event of events) {
          if ((allLocations || event.locationId === locationFilter) && event.payload.queueAction
              && event.status === "pending" && typeof event.payload.targetRequestId === "string") {
            pending.add(event.payload.targetRequestId.toLowerCase());
          }
        }
        setBusyIds(pending);
      } catch { /* Preserve pending controls until queue status can be read. */ }
      finally { reading = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [profile.id, locationFilter, allLocations]);

  useEffect(() => {
    if (serverDateRule === undefined) return;
    setNonCurrentDateRequiresApproval(serverDateRule);
  }, [serverDateRule]);

  useEffect(() => {
    setPage(1);
  }, [locationFilter]);

  const totalPages = Math.max(1, Math.ceil(queue.bills.length / 10));
  const currentPage = Math.min(page, totalPages);
  const visibleRequests = queue.bills.slice((currentPage - 1) * 10, currentPage * 10);
  const selectedRequestId = confirmation?.bill.approvalRequestId;
  function actionBlock(request: RubberBill) {
    if (!isOnline) return "เชื่อมต่ออินเทอร์เน็ตเพื่อทำรายการ";
    if (!profile.isActive || !canApproveRubberBills(profile) || !activeLocations.some(location => location.id === request.locationId)) return "ไม่มีสิทธิ์จัดการคำขอในสาขานี้";
    if (!request.approvalRequestId) return "ข้อมูลคำขอไม่พร้อม";
    if (!canManageSettings && request.approvalReasons?.includes("locked_correction")) return "คำขอที่ติดเอกสารต้องให้ Super Admin หรือ System Manager จัดการ";
    return null;
  }
  const selectedBlock = confirmation && actionBlock(confirmation.bill);
  const rejectingEdit = confirmation?.kind === "delete" && isLockedEdit(confirmation.bill);
  const requestChanged = confirmation && !selectedBlock && !queue.bills.some(bill => matchesReviewedRequest(bill, confirmation.bill));
  const canReview = confirmation?.kind === "approve" && !selectedBlock && !requestChanged;
  const needsPrice = canReview && !canManageSettings;
  const priceAccess = useRubberApprovalPriceAccess(profile.id, needsPrice && selectedRequestId ? [selectedRequestId] : [], isOnline);
  const access = priceAccess.data?.find(row => row.requestId === selectedRequestId);
  const missingPriceRequest = needsPrice && priceAccess.data !== undefined && !priceAccess.isFetching
    && !priceAccess.isError && !access;
  function priceBlock() {
    if (!needsPrice) return null;
    if (priceAccess.isError) return "ตรวจเพดานไม่สำเร็จ กรุณาลองใหม่";
    if (priceAccess.isFetching || priceAccess.data === undefined) return "กำลังตรวจเพดานอนุมัติ";
    if (!access) return "ไม่พบข้อมูลคำขอ กรุณาตรวจรายการล่าสุด";
    if (access.reason === "NOT_READY") return "ยังไม่ตั้งราคากลาง";
    if (access.reason === "MISSING_PRICE" || access.maxPrice === null) return "ข้อมูลราคารายการชั่งไม่ครบ";
    return access.allowed ? null : `ราคาสูงกว่าเพดาน ${access.priceCap.toFixed(2)} บาท/กก. ต้องให้ System Manager หรือ Super Admin อนุมัติ`;
  }
  const approvalBlock = selectedBlock ?? (requestChanged ? "คำขอเปลี่ยนแล้ว กรุณาตรวจรายการล่าสุด" : priceBlock());
  const needsReview = canReview && canManageSettings && confirmation.bill.approvalReasons?.includes("locked_correction");
  const needsCancellationReview = needsReview && confirmation.bill.approvalOperation === "delete";
  const confirmDisabled = !confirmation || Boolean(approvalBlock) || busyIds.has(selectedRequestId ?? "")
    || (needsCancellationReview && !cancellationReviewReady);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const locationNames = useMemo(
    () => new Map(locations.map((location) => [location.id, `${location.name}${canManageSettings && !showsPurchaseProduct(location, product) ? " · ซ่อนในสาขา" : ""}`])),
    [locations, canManageSettings, product]
  );
  const canEditDateRule = profile.role === "super_admin";
  const settingsReady = isOnline && settings != null
    && !settingsLoading
    && !settingsFetching
    && !settingsError;
  async function handleSaveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (!canEditDateRule || !settingsReady || settingsSaveRef.current
        || nonCurrentDateRequiresApproval === settings?.nonCurrentDateRequiresApproval) return;
    settingsSaveRef.current = true;
    setSettingsSaveError(null);
    try {
      setIsSaving(true);
      await saveGlobalDateRule(nonCurrentDateRequiresApproval);
      toast.success("บันทึกกฎวันที่แล้ว");
    } catch (error) {
      const message = error instanceof Error ? error.message : "บันทึกกฎวันที่ไม่สำเร็จ";
      setSettingsSaveError(message);
      toast.error(message);
    } finally {
      settingsSaveRef.current = false;
      setIsSaving(false);
    }
  }

  async function handleApprove(request: RubberBill) {
    if (!request.approvalRequestId || busyIds.has(request.approvalRequestId) || requestLocksRef.current.has(request.approvalRequestId)) return;
    requestLocksRef.current.add(request.approvalRequestId);
    const errorKey = `${profile.id}:${request.locationId}:${request.approvalRequestId}`;
    setActionErrors(previous => ({ ...previous, [errorKey]: undefined }));
    try {
      setBusyIds(previous => new Set(previous).add(request.approvalRequestId!));
      await approveRequest(request.approvalRequestId, request.locationId);
      toast.message("ส่งคำสั่งอนุมัติแล้ว รอยืนยันผล");
    } catch (error) {
      setBusyIds(previous => { const next = new Set(previous); next.delete(request.approvalRequestId!); return next; });
      const message = error instanceof Error ? error.message : "อนุมัติคำขอไม่สำเร็จ";
      setActionErrors(previous => ({ ...previous, [errorKey]: message }));
      toast.error(message);
    } finally {
      requestLocksRef.current.delete(request.approvalRequestId);
    }
  }

  async function handleDelete(request: RubberBill) {
    if (!request.approvalRequestId || busyIds.has(request.approvalRequestId) || requestLocksRef.current.has(request.approvalRequestId)) return;
    requestLocksRef.current.add(request.approvalRequestId);
    const errorKey = `${profile.id}:${request.locationId}:${request.approvalRequestId}`;
    setActionErrors(previous => ({ ...previous, [errorKey]: undefined }));
    try {
      setBusyIds(previous => new Set(previous).add(request.approvalRequestId!));
      await deleteRequest(request.approvalRequestId, request.locationId);
      toast.message(request.approvalOperation === "create" || isLockedEdit(request) ? "ส่งคำสั่งปฏิเสธคำขอแล้ว รอยืนยันผล" : "ส่งคำสั่งลบแล้ว รอยืนยันผล");
    } catch (error) {
      setBusyIds(previous => { const next = new Set(previous); next.delete(request.approvalRequestId!); return next; });
      const message = error instanceof Error ? error.message : "ลบคำขอไม่สำเร็จ";
      setActionErrors(previous => ({ ...previous, [errorKey]: message }));
      toast.error(message);
    } finally {
      requestLocksRef.current.delete(request.approvalRequestId);
    }
  }

  const dateRule = (
    <form onSubmit={handleSaveSettings} aria-busy={isSaving}>
      <h5 className="text-balance text-sm font-semibold text-ink">กฎวันที่บิล</h5>
      <p className="mt-1 text-pretty text-xs text-ink/60">ใช้กับทุกสาขา รวมสาขานอกกลุ่ม โดยอิงวันที่ประเทศไทย</p>
      {(settingsLoading || settingsFetching) && <p role="status" className="mt-2 text-pretty text-sm text-ink/60">กำลังโหลดกฎวันที่...</p>}
      {settingsError && <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-3 text-pretty text-sm text-rose-700">{settingsError instanceof Error ? settingsError.message : "โหลดกฎวันที่ไม่สำเร็จ"}</p>}
      {!isOnline && <p role="status" className="mt-2 text-pretty text-sm text-amber-800">เชื่อมต่ออินเทอร์เน็ตเพื่อแก้ไขกฎวันที่</p>}
      <label className="mt-3 flex items-start gap-3 rounded-lg bg-field/55 p-3 text-sm text-ink">
        <input
          type="checkbox"
          checked={nonCurrentDateRequiresApproval}
          disabled={!canEditDateRule || !settingsReady || isSaving}
          onChange={(event) => { setNonCurrentDateRequiresApproval(event.target.checked); setSettingsSaveError(null); }}
          className="focus-ring mt-0.5 size-5 shrink-0 accent-river disabled:cursor-not-allowed"
        />
        <span className="text-pretty font-semibold">ขออนุมัติเมื่อวันที่บิลไม่ใช่วันปัจจุบัน</span>
      </label>
      {settingsSaveError && <p role="alert" className="mt-2 text-pretty text-sm text-rose-700">{settingsSaveError}</p>}
      {canEditDateRule ? (
        <button type="submit" disabled={!settingsReady || isSaving || nonCurrentDateRequiresApproval === settings?.nonCurrentDateRequiresApproval} className="focus-ring mt-3 min-h-11 w-full rounded-lg bg-commit px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{isSaving ? "กำลังบันทึกกฎวันที่..." : "บันทึกกฎวันที่"}</button>
      ) : <p className="mt-2 text-pretty text-xs text-ink/60">เฉพาะ Super Admin เท่านั้นที่เปลี่ยนกฎวันที่บิลได้</p>}
    </form>
  );

  return (
    <ModalShell
      title={canManageSettings ? copy("ตั้งค่าและอนุมัติบิลยาง") : copy("อนุมัติบิลยาง")}
      subtitle={locationsLoading || locationsError || queue.isLoading || queue.error || queue.isRetrying
        ? `โหลดแล้ว ${queue.bills.length} รายการ` : `รออนุมัติ ${queue.bills.length} รายการ`}
      onClose={onClose}
      closeDisabled={isSaving}
      size="wide"
    >
      <div className="space-y-5">
        <div className="flex gap-2" role="group" aria-label="เลือกรายการอนุมัติ">
          <button type="button" className={`focus-ring min-h-11 rounded-lg border px-4 ${tab === "pending" ? "border-leaf bg-leaf/10 font-semibold text-leaf" : "border-black/15"}`} aria-pressed={tab === "pending"} onClick={() => setTab("pending")}>รออนุมัติ</button>
          <button type="button" className={`focus-ring min-h-11 rounded-lg border px-4 ${tab === "history" ? "border-leaf bg-leaf/10 font-semibold text-leaf" : "border-black/15"}`} aria-pressed={tab === "history"} onClick={() => setTab("history")}>ประวัติ</button>
        </div>
        <section className="rounded-xl border border-black/10 bg-white p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <h3 className="text-balance font-bold text-ink">{tab === "history" ? copy("ประวัติการพิจารณาบิลยาง") : copy("งานรออนุมัติบิลยาง")}</h3>
            <div className="flex flex-wrap gap-2">
              <label className="grid gap-1 text-sm font-semibold">
                สาขา
                <select
                  aria-label="สาขา"
                  value={locationFilter}
                  onChange={(event) => setLocationFilter(event.target.value)}
                  className="focus-ring h-11 max-w-full rounded-lg border border-black/15 bg-white px-3"
                >
                  <option value="all">ทุกสาขา</option>
                  {activeLocations.map((location) => (
                    <option key={location.id} value={location.id}>{locationNames.get(location.id)}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {tab === "history" ? !profile.isActive || !canApproveRubberBills(profile)
            ? <p role="alert">ไม่มีสิทธิ์ดูประวัติ</p>
            : locationsLoading ? <p role="status">กำลังโหลดสาขา...</p>
            : locationsError ? <p role="alert">โหลดสาขาไม่สำเร็จ กรุณาลองใหม่</p>
            : <PurchaseApprovalHistory key={`${profile.id}:${product}:${locationFilter}:${activeLocations.map(l => l.id).join(",")}`} owner={profile.id} locationId={locationFilter} scope={activeLocations.map(l => l.id)} online={isOnline} /> : <><div className="space-y-3">
            {isOnline && !locationsError && queue.isLoading && queue.totalBranches > 0 && (
              <p role="status" className="text-sm text-ink/70">
                กำลังโหลด {queue.settledBranches}/{queue.totalBranches} สาขา
                {queue.bills.length > 0 && " · ทำรายการที่พร้อมได้ระหว่างโหลดสาขาอื่น"}
              </p>
            )}
            {isOnline && (queue.error || queue.isRetrying) && (
              <div role={queue.isRetrying ? "status" : "alert"} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">
                <p>{queue.isRetrying ? "กำลังโหลดคิวของสาขาที่ขัดข้อง" : `โหลดคิวอนุมัติไม่ครบ · ${queue.error?.name === "TimeoutError" ? "สาขาตอบกลับช้า กรุณาลองใหม่" : queue.error?.message}`}</p>
                <button type="button" disabled={queue.isRetrying} onClick={() => void queue.retryFailed()}
                  className="focus-ring min-h-10 rounded-md border border-rose-200 bg-white px-3 font-semibold disabled:opacity-50">
                  {queue.isRetrying ? "กำลังลองใหม่" : "ลองใหม่"}
                </button>
              </div>
            )}
            {!isOnline ? (
              <p role="alert" className="rounded-md bg-amber-50 px-3 py-4 text-center text-pretty text-sm text-amber-800">
                {copy("งานอนุมัติบิลยางใช้ได้เมื่อออนไลน์เท่านั้น")}</p>
            ) : locationsError ? (
              <p role="alert" className="rounded-md bg-rose-50 px-3 py-4 text-center text-pretty text-sm text-rose-800">
                {locationsError.message}
              </p>
            ) : locationsLoading || (queue.isLoading && visibleRequests.length === 0) ? (
              <div className="space-y-2" role="status" aria-label="กำลังโหลดงานรออนุมัติ">
                {[0, 1, 2].map((item) => <div key={item} className="h-24 animate-pulse rounded-md bg-field" />)}
              </div>
            ) : visibleRequests.length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-pretty text-sm text-ink/50">
                  {queue.error || queue.isRetrying ? "ไม่มีรายการจากสาขาที่โหลดสำเร็จ" : allLocations ? "ไม่มีงานรออนุมัติ" : "ไม่มีงานรออนุมัติในสาขานี้"}
                </p>
                {!allLocations && activeLocations.length > 1 && <p className="mt-1 text-pretty text-xs text-ink/45">เลือกสาขาอื่นเพื่อตรวจคิวถัดไป</p>}
              </div>
            ) : visibleRequests.map((request) => {
              const summary = approvalSummary(request);
              const blocked = actionBlock(request);
              const rejectLabel = request.approvalOperation === "create" ? "ปฏิเสธ" : isLockedEdit(request) ? "ปฏิเสธคำขอแก้ไข" : "ลบคำขอถาวร";
              return (
                <article key={request.id} className="rounded-lg border border-black/10 bg-field/20 p-4 text-sm">
                  {actionErrors[`${profile.id}:${request.locationId}:${request.approvalRequestId}`] && (
                    <p role="alert" className="mb-2 text-pretty text-sm text-danger">
                      {actionErrors[`${profile.id}:${request.locationId}:${request.approvalRequestId}`]}
                    </p>
                  )}
                  {blocked && <p id={`price-block-${request.approvalRequestId}`} className="mb-3 text-pretty text-xs text-amber-800">{blocked}</p>}
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                    <div className="flex shrink-0 gap-2 whitespace-nowrap lg:order-last">
                      <button
                        type="button"
                        disabled={Boolean(blocked) || busyIds.has(request.approvalRequestId ?? "")}
                        aria-describedby={blocked ? `price-block-${request.approvalRequestId}` : undefined}
                        onClick={() => { setCancellationReviewReady(false); setConfirmation({ kind: "approve", bill: request }); }}
                        className="focus-ring inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-commit px-3 font-bold text-white disabled:opacity-50"
                        title="อนุมัติ"
                        aria-label={busyIds.has(request.approvalRequestId ?? "") ? "รอผลคำสั่ง" : "อนุมัติ"}
                        aria-busy={busyIds.has(request.approvalRequestId ?? "")}
                      >
                        {busyIds.has(request.approvalRequestId ?? "") ? "รอผล" : <><Check size={17} aria-hidden="true" /> อนุมัติ</>}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(blocked) || busyIds.has(request.approvalRequestId ?? "")}
                        onClick={() => setConfirmation({ kind: "delete", bill: request })}
                        className="focus-ring inline-flex h-11 items-center gap-1.5 rounded-lg bg-rose-600 px-3 font-bold text-white disabled:opacity-50"
                        title={rejectLabel}
                        aria-label={busyIds.has(request.approvalRequestId ?? "") ? "รอผลคำสั่ง" : rejectLabel}
                        aria-busy={busyIds.has(request.approvalRequestId ?? "")}
                      >
                        <Trash2 size={16} />
                        {busyIds.has(request.approvalRequestId ?? "") ? "รอผล" : request.approvalOperation === "create" || isLockedEdit(request) ? "ปฏิเสธ" : "ลบ"}
                      </button>
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          {request.approvalOperation === "delete" && request.approvalReasons?.includes("locked_correction")
                            ? "ขอยกเลิกบิล" : operationLabels[request.approvalOperation ?? "update"]}
                        </span>
                        {(request.approvalReasons ?? []).map((reason: RubberBillApprovalReason) => (
                          <span key={reason} className="rounded-full bg-clay/10 px-2 py-0.5 text-xs font-bold text-clay">
                            {reasonLabels[reason]}
                          </span>
                        ))}
                      </div>
                      <p className="font-semibold">
                        {locationNames.get(request.locationId) ?? "ไม่ทราบสาขา"} · {request.approvalRequestedByName ?? request.createdByName}
                      </p>
                      <p className="text-ink/55">{formatBangkokDateTime(request.operationalSortAt ?? request.clientCreatedAt)}</p>
                      <p className="text-pretty font-semibold text-ink">{summary.customerName || "ไม่ระบุลูกค้า"}</p>
                      <p className="text-pretty text-xs text-ink/60">{summary.billDate} · ประเภทบิล: {summary.billType || "ไม่ระบุ"}</p>
                      <PurchaseApprovalSummary value={{ ...summary }} />

                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {queue.bills.length > 0 && (
            <nav aria-label="แบ่งหน้างานรออนุมัติ" className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="focus-ring h-10 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-40">ก่อนหน้า</button>
              <span className="tabular-nums text-sm text-ink/60">หน้า {currentPage} / {totalPages}</span>
              <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)} className="focus-ring h-10 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-40">ถัดไป</button>
            </nav>
          )}</>}
        </section>

        {canManageSettings && (
          <RubberApprovalPolicyPanel profile={profile}
            locations={locations}
            locationsLoading={locationsLoading}
            locationsError={locationsError instanceof Error ? locationsError : null}
            dateRule={dateRule}
          />
        )}

      </div>
      <AlertDialog confirmClassName={confirmation?.kind === "delete" ? undefined : "bg-commit hover:bg-commit/90"}
        open={confirmation !== null}
        title={confirmation?.kind === "delete" && confirmation.bill.approvalOperation === "create" ? "ปฏิเสธคำขอสร้างบิล?" : rejectingEdit ? "ปฏิเสธคำขอแก้ไขบิล?" : confirmation?.kind === "delete" ? "ลบคำขอถาวร?" : "อนุมัติคำขอนี้?"}
        description={approvalBlock ?? (rejectingEdit
          ? "ระบบจะลบเฉพาะคำขอแก้ไข บิลเดิมและเอกสารที่เกี่ยวข้องจะคงเดิม"
          : confirmation?.kind === "delete" && confirmation.bill.approvalOperation === "create" ? "ระบบจะเก็บประวัติการปฏิเสธตามระยะเวลาที่ตั้งไว้ โดยไม่มีบิลจริงเกิดขึ้น"
          : confirmation?.kind === "delete" ? "คำขอจะถูกลบถาวรและกู้คืนไม่ได้ แต่บิลจริงจะไม่ถูกสร้างหรือแก้ไข"
          : "ระบบจะตรวจรุ่นบิลและเอกสารที่เกี่ยวข้องอีกครั้งก่อนบันทึก")}
        confirmLabel={rejectingEdit || (confirmation?.kind === "delete" && confirmation.bill.approvalOperation === "create") ? "ยืนยันปฏิเสธ" : confirmation?.kind === "delete" ? "ยืนยันลบคำขอ" : "ยืนยันอนุมัติ"}
        confirmDisabled={confirmDisabled}
        busy={false}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          if (!confirmation || confirmDisabled) return;
          const action = confirmation.kind === "delete" ? handleDelete : handleApprove;
          setConfirmation(null);
          void action(confirmation.bill);
        }}
      >
        {confirmation && <dl className="mt-3 space-y-1 break-words text-sm">
          <div><dt className="inline">สาขา </dt><dd className="inline">{locationNames.get(confirmation.bill.locationId) ?? confirmation.bill.locationId}</dd></div>
          <div><dt className="inline">ลูกค้า </dt><dd className="inline">{confirmation.bill.approvalProposedSummary?.customerName ?? confirmation.bill.customerName ?? "ไม่ระบุลูกค้า"}</dd></div>
          <div><dt className="inline">ประเภท </dt><dd className="inline">{operationLabels[confirmation.bill.approvalOperation ?? "create"]}</dd></div>
          <div><dt className="inline">ยอดสุทธิ </dt><dd className="inline tabular-nums">{formatNumber(confirmation.bill.approvalProposedSummary?.netTotal ?? confirmation.bill.netTotal)} บาท</dd></div>
        </dl>}
        {needsPrice && priceAccess.isError && <button type="button" className="focus-ring mt-3 min-h-11 rounded-lg border px-3" onClick={() => void priceAccess.refetch()}>ตรวจเพดานใหม่</button>}
        {confirmation && (missingPriceRequest || requestChanged) && <button type="button" className="focus-ring mt-3 min-h-11 rounded-lg border px-3" onClick={() => { void queue.refreshBranch(confirmation.bill.locationId); setConfirmation(null); }}>ตรวจรายการล่าสุด</button>}
        {needsReview && selectedRequestId
          && <PurchaseCorrectionReview key={selectedRequestId} requestId={selectedRequestId} onReady={needsCancellationReview ? setCancellationReviewReady : undefined} />}
      </AlertDialog>
    </ModalShell>
  );
}
