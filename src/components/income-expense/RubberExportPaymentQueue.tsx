import { purchaseProductLabel } from "@/lib/purchase-product";
import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { toast } from "sonner";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { ModalShell } from "@/components/shared/ModalShell";
import { PurchaseProductProvider } from "@/lib/purchase-product-context";
import { RubberExportWorkDetails } from "@/components/rubber-exports/RubberExportWorkDetails";
import { useRubberExportPayments } from "@/hooks/useRubberExportPayments";

const MONEY = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" });
const button = "focus-ring min-h-10 rounded-md px-3 py-2 text-sm font-semibold text-white disabled:opacity-50";
type Confirmation = { id: string; operation: "pay" | "cancel" | "approved" | "rejected"; revision?: number; description: string };

export function RubberExportPaymentQueue({ ownerUserId, locationId, online, selectedId, cancelOnly = false, onSelect }: {
  ownerUserId: string; locationId: string; online: boolean; selectedId: string | null; cancelOnly?: boolean; onSelect: (id: string | null) => void;
}) {
  const [page, setPage] = useState(1);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const { workspace, detail, action } = useRubberExportPayments(ownerUserId, locationId, online, page, selectedId);
  const data = workspace.data;
  const current = detail.data;
  async function confirm() {
    if (!confirmation || saving.current) return;
    saving.current = true; setError(null);
    try {
      await action.mutateAsync(confirmation);
      setConfirmation(null); onSelect(null);
      toast.success(confirmation.operation === "pay" ? "ยืนยันจ่ายแล้ว" : "บันทึกคำสั่งแล้ว");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "ดำเนินการไม่สำเร็จ"); }
    finally { saving.current = false; }
  }
  const ask = (value: Confirmation) => { setError(null); setConfirmation(value); };
  return <>
    {online && workspace.isPending && <p role="status" className="text-pretty text-sm text-ink/65">กำลังโหลดคิวค่าทำงาน REX…</p>}
    {data && data.total === 0 && data.requests.length === 0 && <p role="status" className="text-pretty text-sm text-ink/65">ไม่มีค่าทำงาน REX รอยืนยันจ่าย</p>}
    {workspace.isError && <section role="alert" className="rounded-md border border-clay/30 bg-field p-3">
      <p className="text-pretty text-sm text-danger">โหลดคิวค่าทำงาน REX ไม่สำเร็จ</p>
      <button type="button" disabled={!online} className={cn(button, "mt-2 bg-actionSecondary/90")} onClick={() => void workspace.refetch()}>ลองใหม่</button>
    </section>}
    {data && (data.total > 0 || data.requests.length > 0) && <section aria-label="ค่าทำงาน REX รอยืนยันจ่าย" className="space-y-3 rounded-md border border-black/10 bg-field p-4">
      <h3 className="text-balance font-bold">ค่าทำงาน REX รอยืนยันจ่าย <span className="tabular-nums">({data.total})</span></h3>
      <p className="text-pretty text-sm text-ink/65">ยังไม่หักยอดเงินจนกดยืนยันจ่าย เปิดดูรายละเอียด REX ก่อนทำรายการ</p>
      {data.rows.map(row => <div key={row.export_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white p-3">
        <span className="min-w-0 truncate text-sm font-semibold">{purchaseProductLabel(row.product_type)} · {row.export_no} · <span className="tabular-nums">{MONEY.format(row.work_total)}</span></span>
        <button type="button" disabled={!online} className={cn(button, "bg-actionSecondary/90")} onClick={() => onSelect(row.export_id)}>ดูรายละเอียด REX</button>
      </div>)}
      {page > 1 && data.rows.length === 0 && <button type="button" disabled={!online} className={cn(button, "bg-actionSecondary/90")} onClick={() => setPage(1)}>กลับหน้าแรก</button>}
      {data.total > 20 && data.rows.length > 0 && <div className="flex items-center justify-end gap-2 text-sm">
        <button type="button" disabled={!online || page === 1} className={cn(button, "bg-actionSecondary/90")} onClick={() => setPage(value => value - 1)}>ก่อนหน้า</button>
        <span className="tabular-nums">หน้า {page} / {Math.ceil(data.total / 20)}</span>
        <button type="button" disabled={!online || page * 20 >= data.total} className={cn(button, "bg-actionSecondary/90")} onClick={() => setPage(value => value + 1)}>ถัดไป</button>
      </div>}
      {data.requests.map(request => <div key={request.id} className="space-y-2 rounded-md border border-black/10 bg-white p-3 text-sm">
        <p className="text-pretty"><strong>{request.export_no}</strong> · รออนุมัติยกเลิกจ่าย · <span className="tabular-nums">{MONEY.format(request.amount)}</span> · ผู้ขอ {request.requested_by_name}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!online} className={cn(button, "bg-actionSecondary/90")} onClick={() => onSelect(request.export_id)}>ดูรายละเอียด REX</button>
          {data.canApprove && <>
            <button type="button" disabled={!online || action.isPending} className={cn(button, "bg-commit")} onClick={() => ask({ id: request.id, operation: "approved", description: `อนุมัติยกเลิกจ่าย ${request.export_no} ยอด ${MONEY.format(request.amount)} แล้วกลับไปรอยืนยันจ่าย` })}>อนุมัติ</button>
            <button type="button" disabled={!online || action.isPending} className={cn(button, "bg-commit")} onClick={() => ask({ id: request.id, operation: "rejected", description: `ปฏิเสธคำขอยกเลิกจ่าย ${request.export_no} โดยคงผลการจ่ายเดิม` })}>ปฏิเสธ</button>
          </>}
        </div>
      </div>)}
    </section>}
    {selectedId && <ModalShell title={cancelOnly ? "ยกเลิกการจ่ายค่าทำงาน REX" : "รายละเอียดค่าทำงาน REX"} size="wide" nativeModal closeOnEscape
      closeDisabled={action.isPending || Boolean(confirmation)} onClose={() => onSelect(null)}>
      {detail.isPending ? <p role="status" className="text-pretty text-sm">กำลังโหลดรายละเอียด…</p>
        : detail.isError ? <div role="alert"><p className="text-pretty text-sm text-danger">{detail.error.message}</p>
          <button type="button" className={cn(button, "mt-2 bg-actionSecondary/90")} onClick={() => void detail.refetch()}>ลองใหม่</button></div>
        : current && <div className="space-y-4">
          <PurchaseProductProvider product={current.productType ?? "rubber"}><RubberExportWorkDetails details={current} /></PurchaseProductProvider>
          <p className="text-pretty text-sm">{current.paymentStatus === "paid"
            ? `ยืนยันจ่ายแล้ว · ${current.paidByName} · ${new Date(current.paidAt!).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}` : current.paymentStatus === "legacy" ? "รายการเดิม · คงผลบัญชีเดิม ไม่ต้องยืนยันจ่ายซ้ำ" : "รอยืนยันจ่าย"}</p>
          {current.reportLockNo && <p className="text-pretty text-sm text-danger">ล็อกโดยรายงาน {current.reportLockNo} ต้องลบรายงานตามลำดับก่อน</p>}
          {current.cancelRequestId && <p className="text-pretty text-sm">คำขอยกเลิกจ่ายรออนุมัติ ผลการจ่ายเดิมยังคงอยู่</p>}
          {cancelOnly && current.paymentStatus !== "paid" && <p role="status" className="text-pretty text-sm">{current.paymentStatus === "legacy" ? "รายการเดิมไม่รองรับการยกเลิกการจ่าย" : "รายการนี้ยังไม่ได้ยืนยันจ่าย"}</p>}
          {current.paymentStatus !== "legacy" && (!cancelOnly || current.paymentStatus === "paid") && <div className="flex justify-end gap-2">
            <button type="button" className={cn(button, current.paymentStatus === "paid" ? "bg-danger hover:bg-danger/90" : "bg-commit")} disabled={!online || action.isPending || Boolean(current.reportLockNo || current.cancelRequestId)}
              onClick={() => ask({ id: current.id, operation: current.paymentStatus === "pending" ? "pay" : "cancel", revision: current.revision,
                description: current.paymentStatus === "pending" ? `ยืนยันจ่ายค่าทำงาน ${current.exportNo} เต็มยอด ${MONEY.format(current.workTotal)} โดยจะหักยอดเงินสาขาวันนี้`
                  : `ยกเลิกการจ่าย ${current.exportNo} ตามการตั้งค่าอนุมัติโยกเงินสด เมื่อยกเลิกสำเร็จจะกลับไปรอยืนยันจ่าย` })}>
              {current.paymentStatus === "pending" ? "ยืนยันจ่าย" : "ยกเลิกการจ่าย"}
            </button>
          </div>}
        </div>}
    </ModalShell>}
    <AlertDialog open={Boolean(confirmation)} title="ยืนยันรายการ" description={confirmation?.description ?? ""}
      confirmLabel="ยืนยัน" cancelLabel="ยกเลิก" busy={action.isPending} confirmDisabled={!online}
      confirmClassName={confirmation?.operation === "cancel" ? "bg-danger hover:bg-danger/90" : "bg-commit hover:bg-commit/90"} cancelClassName="bg-actionSecondary/90 text-white"
      onCancel={() => { setConfirmation(null); setError(null); }} onConfirm={() => void confirm()}>
      {error && <p role="alert" className="mt-3 text-pretty text-sm text-danger">{error}</p>}
    </AlertDialog>
  </>;
}
