import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { ModalShell } from "@/components/shared/ModalShell";
import { authFetch } from "@/lib/auth-fetch";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { formatPayrollCurrency } from "@/lib/time-tracking/format";
import { parseTimePayrollPayment } from "@/lib/time-tracking/payment-allocation";
import { isCreatedPayrollSlipReceipt, isDeletedTimePayrollSourceReceipt, isPayrollSlipPreview, slipDeletionSnapshot } from "@/lib/time-tracking/slip-receipts";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import type { Location } from "@/types";
import { LazyPaymentAllocationModal as PaymentAllocationModal } from "../LazyPaymentAllocationModal";
import type { PaymentAllocationInput } from "../contracts";
import { SlipPreviewModal } from "../SlipPreviewModal";
import { usePayrollRefresh } from "../PayrollRefresh";
import { monthLabel } from "../display";
import { bangkokToday, paymentScopeReason, paymentSourceLabel, reportLockReason, TIME_TRACKING_OFFLINE_MESSAGE } from "../policy";
import { invalidatePaymentLocations } from "../invalidate-payment";
import { PaymentChangeDialog, type PaymentSource } from "../PaymentChangeDialog";

export function PayrollModal({ user, ownerUserId, online, canDecide, expenseLocations, globalManager, onApprove, onReject, canManage, paymentReadError, onClose }: { user: any, ownerUserId: string, online: boolean, canDecide: boolean, expenseLocations: Location[], globalManager: boolean, onApprove?: (slip: any) => Promise<boolean>, onReject?: (slip: any) => Promise<boolean>, canManage: boolean, paymentReadError: string | null, onClose: () => void }) {
  const queryClient = useQueryClient();
  const missingPayrollMonths = Array.isArray(user.missing_payroll_months) ? user.missing_payroll_months : [];
  const [pendingCreatePayment, setPendingCreatePayment] = useState<{ month: string; netPay: number } | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [slips, setSlips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deletingSlip, setDeletingSlip] = useState<any>(null);
  const [changingPayment, setChangingPayment] = useState<PaymentSource | null>(null);
  const [deleteError, setDeleteError] = useState<{ message: string; stale?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [createFormOpen, setCreateFormOpen] = useState(false);
  const [createMonth, setCreateMonth] = useState(missingPayrollMonths[0] ?? bangkokToday().slice(0, 7));
  const [previewSlipId, setPreviewSlipId] = useState<string | null>(null);
  const loadSlipsRequestIdRef = useRef(0);
  const mutationLockRef = useRef(false);
  const createSubmitRef = useRef<HTMLButtonElement>(null);
  const creationBlock = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError ?? paymentReadError
    ?? (!canManage ? "ไม่มีสิทธิ์สร้างสลิปเงินเดือน" : loading ? "กำลังตรวจสอบข้อมูลล่าสุด" : null);
  const creationBlockRef = useRef(creationBlock);
  useLayoutEffect(() => { creationBlockRef.current = creationBlock; }, [creationBlock]);

  function setMutation(next: boolean) {
    mutationLockRef.current = next;
    setSaving(next);
  }

  const loadSlips = useCallback(async () => {
    const requestId = ++loadSlipsRequestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await authFetch("/api/lanflow/time-tracking/admin", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'LIST_PAYROLL_SLIPS', payload: { user_id: user.id } })
      });
      if (!res.ok) throw new Error("โหลดสลิปเงินเดือนไม่สำเร็จ");
      const json = await res.json();
      if (requestId !== loadSlipsRequestIdRef.current) return;
      if (!Array.isArray(json?.slips) || !json.slips.every((row: unknown) => isJsonObject(row) && isUuid(row.id))) {
        throw new Error("โหลดสลิปเงินเดือนไม่สำเร็จ");
      }
      setSlips(json.slips);
    } catch {
      if (requestId !== loadSlipsRequestIdRef.current) return;
      setLoadError("โหลดสลิปเงินเดือนไม่สำเร็จ");
    } finally {
      if (requestId === loadSlipsRequestIdRef.current) setLoading(false);
    }
  }, [user.id]);

  const refreshPayroll = usePayrollRefresh(loadSlips);

  useEffect(() => {
    void loadSlips();
    return () => {
      loadSlipsRequestIdRef.current += 1;
    };
  }, [loadSlips]);

  async function runSlipDecision(action: () => Promise<boolean>) {
    if (mutationLockRef.current) return;
    setMutation(true);
    try {
      await action();
    } finally {
      setMutation(false);
    }
  }

  function openCreateSlip() {
    if (creationBlock) {
      alert(creationBlock);
      return;
    }
    setCreateMonth(missingPayrollMonths[0] ?? bangkokToday().slice(0, 7));
    setCreateError(null);
    setCreateFormOpen(true);
  }

  async function createSlip() {
    if (creationBlock || !createMonth || mutationLockRef.current) return;
    setMutation(true);
    setCreateError(null);
    try {
      const response = await authFetch("/api/lanflow/time-tracking/admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "PREVIEW_PAYROLL_SLIP", payload: { user_id: user.id, month: createMonth } }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !isPayrollSlipPreview(json?.preview)) {
        throw new Error(json?.error || "ตรวจยอดสลิปไม่สำเร็จ");
      }
      if (creationBlockRef.current) throw new Error(creationBlockRef.current);
      const { netPay } = json.preview;
      if (netPay > 0) setPendingCreatePayment({ month: createMonth, netPay });
      else await submitCreateSlip(createMonth, netPay, undefined, "");
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "ตรวจยอดสลิปไม่สำเร็จ");
    } finally {
      setMutation(false);
    }
  }

  async function submitCreateSlip(month: string, expectedNetPay: number, payment: PaymentAllocationInput | undefined, comment: string) {
    if (creationBlockRef.current) throw new Error(creationBlockRef.current);
    const expected = parseTimePayrollPayment(payment);
    if (payment && !expected) throw new Error("กรุณาตรวจสอบวิธีจ่ายอีกครั้ง");
    const unknownResult = "ไม่ทราบผลการสร้างสลิป กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ";
    const res = await authFetch("/api/lanflow/time-tracking/admin", {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'CREATE_PAYROLL_SLIP',
        payload: { user_id: user.id, month, payment, admin_comment: comment, expected_net_pay: expectedNetPay },
      })
    }).catch(() => { throw new Error(unknownResult); });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error || unknownResult);
    if (json?.success !== true || !isCreatedPayrollSlipReceipt(json.slip, user.id, month, expectedNetPay, expected)) {
      throw new Error(unknownResult);
    }
    setPendingCreatePayment(null);
    setCreateFormOpen(false);
    await Promise.all([
      refreshPayroll(),
      invalidatePaymentLocations(queryClient, ownerUserId, [payment?.expenseLocationId]),
    ]);
    return true;
  }

  function closeCreatePayment() {
    setPendingCreatePayment(null);
    window.requestAnimationFrame(() => createSubmitRef.current?.focus());
  }

  function paymentBlock(slip: any) {
    return reportLockReason(slip) ?? paymentScopeReason(slip, globalManager, expenseLocations);
  }

  const target = deletingSlip && slips.find(item => item.id === deletingSlip.id);
  const expected = slipDeletionSnapshot(deletingSlip);
  const targetChanged = deletingSlip && (!expected || deleteError?.stale || !target || target.cancelled_at
    || target.status !== deletingSlip.status || target.month !== deletingSlip.month
    || target.payment_revision !== deletingSlip.payment_revision || target.net_pay !== deletingSlip.net_pay
    || target.expense_location_id !== deletingSlip.expense_location_id);
  const deleteBlock = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError
    ?? (targetChanged ? "ข้อมูลสลิปเปลี่ยนแล้ว กรุณายกเลิกและตรวจสอบรายการล่าสุด" : target && paymentBlock(target));

  async function deleteSlip() {
    if (!target || !expected || loading || deleteBlock || mutationLockRef.current) return;
    setMutation(true);
    setDeleteError(null);
    try {
      const res = await authFetch("/api/lanflow/time-tracking/admin", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE_PAYROLL_SLIP', payload: { slip_id: target.id, expected } })
      });
      const json = await res.json();
      if (!res.ok) {
        const stale = json?.code === "PAYROLL_SLIP_STALE";
        setDeleteError({ message: typeof json?.error === "string" ? json.error : "ไม่สามารถลบสลิปได้", stale });
        if (stale) await refreshPayroll();
        return;
      }
      if (json?.success !== true || json.deleted !== true || !isDeletedTimePayrollSourceReceipt(json.result, "payroll_slip", target.id)) {
        throw new Error("Invalid deletion receipt");
      }
      setDeletingSlip(null);
      await Promise.all([
        refreshPayroll(),
        invalidatePaymentLocations(queryClient, ownerUserId, [target.expense_location_id]),
      ]);
    } catch {
      setDeleteError({ message: "ไม่ทราบผลการลบ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ" });
    } finally {
      setMutation(false);
    }
  }

  return (
    <>
      <AlertDialog open={Boolean(deletingSlip)} title="ลบสลิปเงินเดือน" description="ลบสลิปถาวรและจัดยอดหักใหม่" confirmLabel="ยืนยันลบ" confirmClassName="bg-danger"
        busy={saving} confirmDisabled={loading || Boolean(deleteBlock)} onCancel={() => setDeletingSlip(null)} onConfirm={() => void deleteSlip()}>
        {deletingSlip && (deleteBlock || deleteError) && <p role="alert" className="mt-3 text-pretty text-sm text-danger">{deleteBlock || deleteError?.message}</p>}
      </AlertDialog>
      <ModalShell
        title={`สลิปเงินเดือนของ ${user.name}`}
        onClose={onClose}
        nativeModal
        closeOnEscape
        closeDisabled={saving}
        size="wide"
      >
        <div className="space-y-4 p-3 sm:p-4" aria-busy={loading || saving}>
          {missingPayrollMonths.length > 0 && (
            <section className="rounded-lg border border-clay/20 bg-clay/5 p-3">
              <h3 className="text-balance text-sm font-bold text-clay">เดือนที่ยังไม่มีสลิป</h3>
              <p className="mt-1 text-pretty text-sm text-ink/70">{missingPayrollMonths.map(monthLabel).join(", ")}</p>
            </section>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openCreateSlip}
              disabled={saving || !!creationBlock}
              title={creationBlock ?? undefined}
              className="focus-ring bg-leaf text-white px-4 py-2 rounded-lg font-bold shadow-sm hover:bg-leaf/80 disabled:cursor-not-allowed disabled:opacity-50"
            >
              สร้างสลิปเงินเดือน
            </button>
          </div>
          {loading ? (
             <div>กำลังโหลดข้อมูล...</div>
          ) : loadError ? (
             <div role="alert" className="rounded-lg border border-danger/25 bg-danger/5 p-3 text-sm font-semibold text-danger">
               <p>{loadError}</p>
               <button type="button" onClick={() => void loadSlips()} className="focus-ring mt-3 rounded-md bg-river px-3 py-2 text-white">โหลดอีกครั้ง</button>
             </div>
          ) : slips.length === 0 ? (
             <div className="text-ink/50">ไม่มีประวัติการทำสลิปเงินเดือน</div>
          ) : (
             <ul className="divide-y divide-black/5 bg-white border border-black/10 rounded-xl overflow-hidden shadow-sm">
                {slips.map((slip: any) => {
                   const cancelled = Boolean(slip.cancelled_at);
                   const blocked = paymentBlock(slip) ?? (online ? undefined : TIME_TRACKING_OFFLINE_MESSAGE);

                 return (
                  <li key={slip.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex flex-col">
                      <span className="font-bold text-lg">สลิปเดือน {slip.month}</span>
                      <div className="text-sm text-ink/70 flex gap-4 mt-1">
                        <span>ค่าแรง: <strong className="tabular-nums text-ink">{formatPayrollCurrency(slip.gross_pay)}</strong></span>
                        <span>หักหนี้/เบิก: <strong className="tabular-nums text-clay">{formatPayrollCurrency(slip.total_deductions)}</strong></span>
                        <span>ยอดสุทธิ: <strong className="tabular-nums text-leaf">{formatPayrollCurrency(slip.net_pay)}</strong></span>
                      </div>

                       <span className="text-xs text-ink/50 mt-1">สร้างเมื่อ: {formatBangkokDateTime(slip.created_at)}</span>
                       {Number(slip.net_pay) <= 0 && <span className="text-xs text-ink/55 mt-1">อนุมัติได้ แต่จะไม่สร้างค่าใช้จ่าย</span>}
                       {slip.admin_comment && <span className="text-xs text-river mt-1">หมายเหตุ: {slip.admin_comment}</span>}
                      <span className="text-xs text-ink/60 mt-1">ผู้สร้างรายการ: {slip.history_creator_name || 'ไม่ทราบผู้สร้างรายการ'}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className={`text-xs font-bold px-2 py-1 rounded-md ${!cancelled && slip.status === 'APPROVED' ? 'bg-success/15 text-success' : 'bg-ink/10 text-ink'}`}>
                        {cancelled ? 'ยกเลิก' : slip.status}
                      </span>

                      {!cancelled && (slip.status === 'PENDING' || slip.status === 'APPROVED') && (
                        <button
                          type="button"
                          onClick={() => setPreviewSlipId(slip.id)}
                          disabled={!online}
                          title={online ? undefined : TIME_TRACKING_OFFLINE_MESSAGE}
                          className="focus-ring rounded-md bg-river px-3 py-1.5 text-sm font-semibold text-white hover:bg-river/90 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          ดูสลิป
                        </button>
                      )}

                        {!cancelled && canDecide && slip.status === 'PENDING' && onApprove && (
                         <button onClick={() => void runSlipDecision(() => onApprove(slip))} disabled={saving || loading || !online} title={online ? undefined : TIME_TRACKING_OFFLINE_MESSAGE} className="bg-commit text-white px-3 py-1.5 rounded-md text-sm font-bold hover:bg-commit/85 disabled:cursor-not-allowed disabled:opacity-50">อนุมัติ</button>
                       )}
                       {!cancelled && slip.status === 'APPROVED' && Number(slip.net_pay) > 0 && (
                          <div className="flex min-w-0 flex-col items-start gap-1">
                            <span className="text-pretty text-xs font-semibold text-ink/70">{paymentSourceLabel(slip)}</span>
                            <button onClick={() => setChangingPayment(slip)} disabled={saving || loading || !canManage || !!loadError || !!paymentReadError || Boolean(blocked)} title={paymentReadError ?? loadError ?? blocked} className="bg-river text-white px-3 py-1.5 rounded-md text-sm font-bold hover:bg-river/85 disabled:opacity-40">เปลี่ยนวิธีจ่าย</button>
                          </div>
                       )}
                        {!cancelled && canDecide && slip.status === 'PENDING' && onReject && (
                          <button onClick={() => void runSlipDecision(() => onReject(slip))} disabled={saving || loading || !online} title={online ? undefined : TIME_TRACKING_OFFLINE_MESSAGE} className="bg-danger text-white px-3 py-1.5 rounded-md text-sm font-bold hover:bg-danger/85 disabled:cursor-not-allowed disabled:opacity-50">ปฏิเสธ</button>
                       )}

                      {!cancelled && (
                        <button onClick={() => { setDeleteError(null); setDeletingSlip(slip); }} disabled={saving || Boolean(blocked)} title={blocked} className="rounded-md bg-danger px-3 py-1.5 text-sm font-semibold text-white hover:bg-danger/90 disabled:cursor-not-allowed disabled:opacity-40">
                          {slip.status === 'APPROVED' && Number(slip.net_pay) > 0 ? 'ยกเลิกค่าใช้จ่าย' : 'ลบสลิป'}
                        </button>
                      )}
                    </div>
                  </li>
                 );
               })}
             </ul>
          )}
        </div>
      </ModalShell>
      {createFormOpen && (
        <ModalShell
          title="สร้างสลิปเงินเดือน"
          subtitle="ระบบจะตรวจเดือนทำงานเก่าสุด รายการรออนุมัติ และปิดเดือนนี้ทันทีหลังสร้างสลิป"
          onClose={() => setCreateFormOpen(false)}
          nativeModal
          closeOnEscape
          closeDisabled={saving}
          size="compact"
        >
          <form onSubmit={(event) => { event.preventDefault(); void createSlip(); }}>
            <label htmlFor="payroll-slip-month" className="block text-sm font-semibold text-ink">เดือน</label>
            <input
              id="payroll-slip-month"
              type="month"
              value={createMonth}
              disabled={saving}
              max={bangkokToday().slice(0, 7)}
              onChange={(event) => setCreateMonth(event.target.value)}
              className="mt-2 w-full rounded-md border border-black/15 px-3 py-2"
              required
            />
            {(creationBlock || createError) && <p role="alert" className="mt-3 text-pretty text-sm font-semibold text-danger">{creationBlock || createError}</p>}
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setCreateFormOpen(false)} disabled={saving} className="rounded-md bg-actionSecondary px-4 py-2 font-semibold text-white disabled:opacity-50">ยกเลิก</button>
              <button ref={createSubmitRef} type="submit" disabled={saving || !!creationBlock || !createMonth} className="rounded-md bg-commit px-4 py-2 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">ยืนยันสร้างสลิป</button>
            </div>
          </form>
        </ModalShell>
      )}
      {previewSlipId && (
        <SlipPreviewModal
          sourceType="payroll"
          sourceId={previewSlipId}
          online={online}
          onClose={() => setPreviewSlipId(null)}
        />
      )}
      {changingPayment && <PaymentChangeDialog source={changingPayment} rows={slips}
        ownerUserId={ownerUserId} online={online} loading={loading} loadError={loadError ?? paymentReadError}
        canManage={canManage} globalManager={globalManager} locations={expenseLocations}
        primaryLocationId={user.primary_location_id} setMutation={setMutation}
        refresh={refreshPayroll} onClose={() => setChangingPayment(null)} />}
      {pendingCreatePayment && (
        <PaymentAllocationModal
          blockedReason={creationBlock}
          mode="create"
          locations={expenseLocations}
          paymentAmount={pendingCreatePayment.netPay}
          amountLabel={`ยอดสุทธิเดือน ${pendingCreatePayment.month} ของ ${user.name}`}
          primaryLocationId={user.primary_location_id}
          onClose={closeCreatePayment}
          onSubmit={async (payment, comment) => {
            if (creationBlockRef.current || mutationLockRef.current) return false;
            setMutation(true);
            try {
              return await submitCreateSlip(pendingCreatePayment.month, pendingCreatePayment.netPay, payment, comment);
            } finally {
              setMutation(false);
            }
          }}
        />
      )}
    </>
  )
}
