import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { UserCircle } from "lucide-react";
import { useInputDialog } from "@/hooks/useInputDialog";
import { authFetch } from "@/lib/auth-fetch";
import { isEmployeePayrollRead } from "@/lib/time-tracking/employee-read";
import { confirmedTransactionDeletion, isCreatedWithdrawalReceipt, transactionDeletionSnapshot } from "@/lib/time-tracking/slip-receipts";
import { parseTimePayrollPayment } from "@/lib/time-tracking/payment-allocation";
import { formatPayrollBalance } from "@/lib/time-tracking/format";
import { canManageSystemFeatures, canManageTimePayroll } from "@/lib/permissions";
import type { AttendanceMonthDto, PayrollPeriodStateDto } from "@/lib/time-tracking/attendance-contract";
import type { Location, Profile } from "@/types";
import type { ApprovalType, PaymentAllocationInput } from "../contracts";
import { usePayrollRefresh } from "../PayrollRefresh";
import dynamic from "next/dynamic";
import { EmployeeDialogs } from "./EmployeeDialogs";
import { EmployeeFinancialSummary } from "./EmployeeFinancialSummary";
import { EmployeeSlipList } from "./EmployeeSlipList";
import { EmployeeTransactionHistory } from "./EmployeeTransactionHistory";
import { createEmployeeAttendanceActions } from "./employee-attendance-actions";
import { adjustmentDraft, postAdjustment } from "./withdrawal-adjustment";
import { bangkokToday, paymentScopeReason, reportLockReason, TIME_TRACKING_OFFLINE_MESSAGE } from "../policy";
import { invalidatePaymentLocations } from "../invalidate-payment";
import { PaymentChangeDialog, type PaymentSource } from "../PaymentChangeDialog";

const ExtraPay = dynamic(() => import("./ExtraPay").then(module => module.ExtraPay), { ssr: false });
const AttendanceCalendar = dynamic(() => import("../attendance/AttendanceCalendar").then(module => module.AttendanceCalendar), { ssr: false });
const AttendancePeriodControls = dynamic(() => import("../periods/AttendancePeriodControls").then(module => module.AttendancePeriodControls), { ssr: false });

export function EmployeeWorkspace({ profile, targetUserId, targetName, targetPrimaryLocationId, online, expenseLocations = [], hideHeading = false, allowManagerActions, paymentReadError, canManageCompensation = false, canDecide, canConfigure, onSavingChange, onApprove, onReject }: { profile: Profile, targetUserId?: string, targetName?: string, targetPrimaryLocationId?: string | null, online: boolean, expenseLocations?: Location[], hideHeading?: boolean, allowManagerActions?: boolean, paymentReadError?: string | null, canManageCompensation?: boolean, canDecide?: boolean, canConfigure?: boolean, onSavingChange?: (saving: boolean) => void, onApprove?: (type: ApprovalType, item: any) => Promise<boolean>, onReject?: (type: ApprovalType, item: any) => Promise<boolean> }) {
  const queryClient = useQueryClient();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deletingTransaction, setDeletingTransaction] = useState<{
    id: string; profileId: string; expected: ReturnType<typeof transactionDeletionSnapshot>;
  } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { onSavingChange?.(saving); return () => onSavingChange?.(false); }, [onSavingChange, saving]);
  const [changingPayment, setChangingPayment] = useState<PaymentSource | null>(null);
  const [pendingWithdrawal, setPendingWithdrawal] = useState<{ amount: number; effectiveDate: string } | null>(null);
  const [adjustingWithdrawal, setAdjustingWithdrawal] = useState<ReturnType<typeof adjustmentDraft>>(null);
  const [previewSource, setPreviewSource] = useState<{ type: "withdrawal" | "payroll"; id: string } | null>(null);
  const { requestInput, inputDialog } = useInputDialog();
  const loadRequestIdRef = useRef(0);
  const withdrawalInputRef = useRef(false);
  const mutationLockRef = useRef(false);

  function setMutation(next: boolean) {
    if (next && mutationLockRef.current) return false;
    mutationLockRef.current = next;
    setSaving(next);
    return true;
  }

  // Debt Modal State
  const [isDebtModalOpen, setIsDebtModalOpen] = useState(false);
  const [debtDueDate, setDebtDueDate] = useState(bangkokToday());
  const [debtDescription, setDebtDescription] = useState("");
  const [debtAmount, setDebtAmount] = useState("");
  const [attendanceMonth, setAttendanceMonth] = useState(bangkokToday().slice(0, 7));

  const managedUserId = targetUserId || profile.id;
  const isSelf = managedUserId === profile.id;
  const canManageTime = allowManagerActions ?? canManageTimePayroll(profile);
  const withdrawalBlock = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError ?? paymentReadError ?? null;
  const withdrawalContext = useRef({ blocked: withdrawalBlock, canManageTime, managedUserId });
  useLayoutEffect(() => {
    withdrawalContext.current = { blocked: withdrawalBlock, canManageTime, managedUserId };
  }, [withdrawalBlock, canManageTime, managedUserId]);

  function assertWithdrawalContext() {
    const live = withdrawalContext.current;
    if (live.blocked) throw new Error(live.blocked);
    if (live.canManageTime !== canManageTime || live.managedUserId !== managedUserId) {
      throw new Error("ข้อมูลผู้เบิกหรือสิทธิ์เปลี่ยนแล้ว กรุณาเริ่มรายการใหม่");
    }
  }
  const canDecideItems = canDecide ?? canManageTime;
  const globalManager = canManageSystemFeatures(profile);
  const withdrawalActionText = isSelf ? "ขอเบิกเงินตนเอง" : "ขอเบิกเงินแทน";

  const readEmployee = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const search = new URLSearchParams({ month: attendanceMonth });
      if (targetUserId) search.set("userId", targetUserId);
      const url = `/api/lanflow/time-tracking/user?${search.toString()}`;
      const res = await authFetch(url);
      if (requestId !== loadRequestIdRef.current) return;
      if (res.status === 401 || res.status === 403) setData(null);
      if (!res.ok) throw new Error("โหลดข้อมูลเวลาและเงินเดือนไม่สำเร็จ");
      const json = await res.json();
      if (requestId !== loadRequestIdRef.current) return;
      if (!isEmployeePayrollRead(json, attendanceMonth)) throw new Error("ข้อมูลเวลาและเงินเดือนไม่ครบ");
      setData(json);
    } catch {
      if (requestId !== loadRequestIdRef.current) return;
      setLoadError("โหลดข้อมูลเวลาและเงินเดือนไม่สำเร็จ");
    } finally {
      if (requestId === loadRequestIdRef.current) setLoading(false);
    }
  }, [attendanceMonth, targetUserId]);

  const loadData = usePayrollRefresh(readEmployee);

  useEffect(() => {
    void readEmployee();
    return () => {
      loadRequestIdRef.current += 1;
    };
  }, [readEmployee]);

  async function handleDeleteTransaction() {
    if (!deleteTarget || !expectedDelete || loading || deleteBlock || !setMutation(true)) return;
    setDeleteError(null);
    try {
      const res = await authFetch(
        canManageTime ? "/api/lanflow/time-tracking/admin" : "/api/lanflow/time-tracking/user",
        {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "DELETE_TRANSACTION", payload: { transaction_id: deleteTarget.id, expected: expectedDelete } }),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setDeleteError(typeof json?.error === "string" ? json.error : "ไม่สามารถลบรายการได้");
        if ([401, 403, 409].includes(res.status)) await loadData();
        return;
      }
      if (!confirmedTransactionDeletion(json, deleteTarget.id)) throw new Error("Unconfirmed deletion");
      setDeletingTransaction(null);
      await Promise.all([
        loadData(),
        invalidatePaymentLocations(queryClient, profile.id, [deleteTarget.expense_location_id]),
      ]);
    } catch {
      setDeleteError("ไม่ทราบผลการลบ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ");
    } finally {
      setMutation(false);
    }
  }

  async function runApprovalAction(action: () => Promise<boolean>) {
    if (!setMutation(true)) return;
    try {
      await action();
    } finally {
      setMutation(false);
    }
  }

  async function createWithdrawal(amount: number, effectiveDate: string | null, payment?: PaymentAllocationInput, comment = "") {
    assertWithdrawalContext();
    const expected = payment ? parseTimePayrollPayment(payment) : null;
    if (canManageTime && (!expected || expected.expectedSourceAmount !== amount)) {
      throw new Error("ข้อมูลวิธีจ่ายไม่ถูกต้อง");
    }
    const response = await authFetch(canManageTime ? "/api/lanflow/time-tracking/admin" : "/api/lanflow/time-tracking/user", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: canManageTime ? "ADMIN_REQUEST_WITHDRAWAL" : "REQUEST_WITHDRAWAL",
        payload: canManageTime
          ? { user_id: managedUserId, amount, effective_date: effectiveDate, payment, admin_comment: comment }
          : { amount },
      }),
    }).catch(() => null);
    const json = await response?.json().catch(() => null);
    if (response && !response.ok && typeof json?.error === "string" && json.error.trim()) throw new Error(json.error);
    if (!response?.ok || json?.success !== true || !isCreatedWithdrawalReceipt(json.result, expected)) {
      throw new Error("ไม่ทราบผลการเบิกเงิน กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนทำรายการใหม่");
    }
    setPendingWithdrawal(null);
    await Promise.all([
      loadData(),
      invalidatePaymentLocations(queryClient, profile.id, [payment?.expenseLocationId]),
    ]);
    return true;
  }

  async function submitWithdrawalAdjustment(value: { targetAmount: number; locationId: string | null; reason: string }) {
    if (!adjustingWithdrawal || adjustmentBlock || !setMutation(true)) return false;
    try {
      await postAdjustment({
        action: canManageTime ? "ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT" : "REQUEST_WITHDRAWAL_ADJUSTMENT",
        payload: {
          withdrawal_id: adjustingWithdrawal.id, expected_base_amount: adjustingWithdrawal.source.latestTarget,
          target_amount: value.targetAmount,
          ...(canManageTime ? { expense_location_id: value.locationId } : {}), reason: value.reason,
        },
      });
      setAdjustingWithdrawal(null);
      await Promise.all([loadData(), invalidatePaymentLocations(queryClient, profile.id, [value.locationId])]);
      return true;
    } finally {
      setMutation(false);
    }
  }

  async function withdrawAdjustment(adjustmentId: string) {
    if (!online || loading || loadError || mutationLockRef.current) return;
    if (!confirm("ถอนคำขอปรับยอดเบิกเงินนี้ใช่หรือไม่?")) return;
    if (!setMutation(true)) return;
    try {
      await postAdjustment({ action: "WITHDRAW_WITHDRAWAL_ADJUSTMENT", payload: { adjustment_id: adjustmentId } });
      await loadData();
    } catch (error) {
      alert(error instanceof Error ? error.message : "ถอนคำขอไม่สำเร็จ");
    } finally {
      setMutation(false);
    }
  }

  const attendance = data?.attendance as AttendanceMonthDto | undefined;
  const periodState = data?.periodState as PayrollPeriodStateDto | undefined;
  const {
    replaceAttendanceExceptions,
    setPayrollPeriod,
    cancelPayrollPeriodSchedule,
    correctPayrollPeriodStart,
  } = createEmployeeAttendanceActions({
    online,
    canConfigure: Boolean(canConfigure),
    attendance,
    managedUserId,
    setMutation,
    loadData,
  });

  if (loading && !data) return (
    <div role="status" aria-label="กำลังโหลดข้อมูล..." aria-busy="true" className="space-y-5 p-1">
      <p className="text-pretty text-sm font-semibold text-ink/65">กำลังโหลดข้อมูล...</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" aria-hidden="true">
        <div className="h-28 animate-pulse rounded-xl bg-mint/60 motion-reduce:animate-none" />
        <div className="h-28 animate-pulse rounded-xl bg-mint/60 motion-reduce:animate-none" />
      </div>
      <div className="h-28 animate-pulse rounded-xl bg-mint/45 motion-reduce:animate-none" aria-hidden="true" />
      <div className="h-24 animate-pulse rounded-xl bg-mint/45 motion-reduce:animate-none" aria-hidden="true" />
    </div>
  );

  const switchingMonth = attendance && attendance.month !== attendanceMonth;
  if (loadError && (!data || switchingMonth)) return (
    <div role="alert" className="rounded-xl border border-danger/25 bg-danger/5 p-4">
      <p className="text-pretty text-sm font-semibold text-danger">{loadError}</p>
      <button type="button" onClick={() => void loadData()} className="focus-ring mt-3 rounded-lg bg-river px-4 py-2 text-sm font-semibold text-white hover:bg-river/90">
        โหลดอีกครั้ง
      </button>
      {switchingMonth && <button type="button" onClick={() => setAttendanceMonth(attendance.month)}
        className="focus-ring ml-3 mt-3 rounded-lg border px-4 py-2 text-sm font-semibold">กลับไปเดือนเดิม</button>}
    </div>
  );

  const debtTransactions = data?.transactions?.filter((t: any) => (
    (canManageTime || t.status !== 'REJECTED')
    && (t.type === 'DEBT' || t.type === 'WITHDRAWAL')
  )) || [];
  const adjustmentSummaryByWithdrawal = new Map(
    (data?.adjustmentSummaries || []).map((item: any) => [item.withdrawalId, item]),
  );
  const draftFor = (tx: any) => adjustmentDraft(tx, adjustmentSummaryByWithdrawal.get(tx?.id), canManageTime);
  const liveDraft = adjustingWithdrawal && draftFor(debtTransactions.find((tx: any) => tx.id === adjustingWithdrawal.id));
  const adjustmentBlock = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError
    ?? (loading ? "กำลังตรวจสอบยอดล่าสุด" : JSON.stringify(liveDraft) !== JSON.stringify(adjustingWithdrawal)
      ? "ข้อมูลยอดเบิกเปลี่ยนแล้ว กรุณายกเลิกและตรวจสอบรายการล่าสุด" : null);
  const deleteTarget = deletingTransaction && debtTransactions.find((tx: any) => tx.id === deletingTransaction.id);
  const expectedDelete = deletingTransaction?.expected;
  const liveDelete = deleteTarget && transactionDeletionSnapshot(deleteTarget, adjustmentSummaryByWithdrawal.get(deleteTarget.id));
  const deleteChanged = deletingTransaction && (!deleteTarget || !expectedDelete || deleteTarget.cancelled_at
    || (!canManageTime && (!isSelf || deleteTarget.type !== "WITHDRAWAL" || deleteTarget.status !== "PENDING"))
    || deleteTarget.profile_id !== deletingTransaction.profileId
    || JSON.stringify(expectedDelete) !== JSON.stringify(liveDelete));
  const deleteBlock = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError
    ?? (deleteChanged ? "ข้อมูลรายการเปลี่ยนแล้ว กรุณายกเลิกและตรวจสอบรายการล่าสุด"
      : deleteTarget && (reportLockReason(deleteTarget) ?? paymentScopeReason(deleteTarget, globalManager, expenseLocations)));
  const adjustmentsByWithdrawal = new Map<string, any[]>();
  for (const adjustment of data?.adjustments || []) {
    const rows = adjustmentsByWithdrawal.get(adjustment.parent_debt_id) || [];
    rows.push(adjustment);
    adjustmentsByWithdrawal.set(adjustment.parent_debt_id, rows);
  }
  return (
    <div
      className={`flex flex-col gap-6 p-4 ${targetUserId ? 'bg-mint/35 rounded-2xl border border-black/5 shadow-inner' : ''}`}
      aria-busy={saving}
    >
      {loadError && <p role="alert" className="text-pretty text-sm text-clay">โหลดข้อมูลล่าสุดไม่ได้ แสดงข้อมูลครั้งก่อน <button type="button" onClick={() => void loadData()} className="focus-ring underline">ลองโหลดใหม่</button></p>}
      {!hideHeading && (
        <h2 className="flex items-center gap-2 text-balance text-xl font-bold text-ink">
          <UserCircle /> {targetUserId ? "ข้อมูลของพนักงาน" : "ระบบเวลาและเงินเดือน (ของตนเอง)"}
        </h2>
      )}
      {!switchingMonth && <EmployeeFinancialSummary
        data={data}
        managed={Boolean(targetUserId)}
        canManageTime={canManageTime}
        online={online}
        onOpenDebt={() => setIsDebtModalOpen(true)}
      />}

      {attendance && canConfigure && targetUserId && periodState && (
        <AttendancePeriodControls
          userName={data?.profile?.name || data?.user?.name || "พนักงาน"}
          periodState={periodState}
          workdayEndTime={attendance.workdayEndTime}
          online={online}
          saving={saving}
          onAction={setPayrollPeriod}
          onCancel={cancelPayrollPeriodSchedule}
          onCorrectPeriodStart={correctPayrollPeriodStart}
        />
      )}
      {attendance && (
        <AttendanceCalendar
          attendance={attendance}
          month={attendanceMonth}
          editable={canManageTime}
          saving={saving || loading || attendance.month !== attendanceMonth}
          disabledReason={!online ? TIME_TRACKING_OFFLINE_MESSAGE : undefined}
          onMonthChange={setAttendanceMonth}
          onSave={replaceAttendanceExceptions}
        />
      )}

      <div className="flex flex-wrap gap-3">
        <button
          onClick={async () => {
            if (!online) {
              alert(TIME_TRACKING_OFFLINE_MESSAGE);
              return;
            }
            if (withdrawalInputRef.current) return;
            withdrawalInputRef.current = true;
            try {
            const amount = await requestInput({
              title: withdrawalActionText,
              label: "ยอดเงินที่ต้องการเบิก (บาท)",
              inputType: "number",
              required: true,
              min: 0.01,
              step: 0.01,
            });
            if (!amount || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return;
            assertWithdrawalContext();
            const effectiveDate = canManageTime
              ? await requestInput({
                  title: "เลือกวันที่รายการ",
                  label: "วันที่เบิก (ห้ามเกินวันนี้ และเดือนต้องยังไม่มีสลิป)",
                  inputType: "date",
                  initialValue: bangkokToday(),
                  required: true,
                  max: bangkokToday(),
                })
              : null;
            if (canManageTime && !effectiveDate) return;
            assertWithdrawalContext();

            if (canManageTime && effectiveDate) {
              setPendingWithdrawal({ amount: Number(amount), effectiveDate });
              return;
            }
            if (!setMutation(true)) return;
            try {
              await createWithdrawal(Number(amount), null);
            } finally {
              setMutation(false);
            }
            } catch (error) {
              alert(error instanceof Error ? error.message : "ไม่สามารถสร้างรายการเบิกได้");
            } finally { withdrawalInputRef.current = false; }
          }}
          disabled={saving || !!withdrawalBlock}
          title={online ? undefined : TIME_TRACKING_OFFLINE_MESSAGE}
          className="bg-amber px-4 py-2 rounded-md font-semibold text-white hover:bg-amber/80 shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
        >
          {withdrawalActionText}
        </button>
        {(canManageCompensation || data.extras?.items?.length > 0) && <ExtraPay key={`${managedUserId}:${canManageCompensation}`} userId={managedUserId} employee={targetName || profile.name}
          canManage={canManageCompensation} online={online && !loadError} busy={saving} setSaving={setSaving}
          locations={expenseLocations} primary={targetPrimaryLocationId} detail={data.extras}
          refresh={async ids => { await Promise.all([loadData(), invalidatePaymentLocations(queryClient, profile.id, ids)]); }} />}
      </div>

      <EmployeeTransactionHistory
        ownerUserId={profile.id}
        deductions={data?.deductions}
        transactions={debtTransactions}
        adjustmentSummaryByWithdrawal={adjustmentSummaryByWithdrawal}
        adjustmentsByWithdrawal={adjustmentsByWithdrawal}
        online={online}
        saving={saving || loading || Boolean(loadError)}
        canDecideItems={canDecideItems}
        canManageTime={canManageTime}
        isSelf={isSelf}
        globalManager={globalManager}
        expenseLocations={expenseLocations}
        onApprove={onApprove}
        onReject={onReject}
        loadData={loadData}
        runApprovalAction={runApprovalAction}
        onPreview={(source) => setPreviewSource(source)}
        onChangePayment={setChangingPayment}
        onAdjust={(tx) => {
          const draft = draftFor(tx);
          if (draft) setAdjustingWithdrawal(draft);
          else alert("ข้อมูลยอดเบิกไม่ครบ กรุณาโหลดใหม่");
        }}
        onDelete={(tx) => {
          setDeleteError(null);
          setDeletingTransaction({ id: tx.id, profileId: tx.profile_id,
            expected: transactionDeletionSnapshot(tx, adjustmentSummaryByWithdrawal.get(tx.id)) });
        }}
        onWithdrawAdjustment={withdrawAdjustment}
      />

      <EmployeeSlipList
        slips={data?.slips}
        online={online}
        onPreview={(id) => setPreviewSource({ type: "payroll", id })}
      />

      <AlertDialog open={Boolean(deletingTransaction)} title="ลบรายการเบิกหรือหนี้" description="รายการนี้จะถูกลบถาวรและคืนผลหักที่เกี่ยวข้อง" confirmLabel="ยืนยันลบ" confirmClassName="bg-danger"
        busy={saving} confirmDisabled={loading || Boolean(deleteBlock)} onCancel={() => setDeletingTransaction(null)} onConfirm={() => void handleDeleteTransaction()}>
        {expectedDelete && "latestTarget" in expectedDelete && <p className="mt-2 font-semibold tabular-nums">ยอดเบิกปัจจุบัน {formatPayrollBalance(expectedDelete.latestTarget)}</p>}
        {deletingTransaction && (deleteBlock || deleteError) && <p role="alert" className="mt-3 text-pretty text-sm text-danger">{deleteBlock || deleteError}</p>}
      </AlertDialog>

      {changingPayment && <PaymentChangeDialog source={changingPayment} rows={debtTransactions}
        ownerUserId={profile.id} online={online} loading={loading} loadError={loadError ?? paymentReadError ?? null}
        canManage={canManageTime} globalManager={globalManager} locations={expenseLocations}
        primaryLocationId={targetPrimaryLocationId ?? profile.primaryLocationId}
        setMutation={setMutation} refresh={loadData} onClose={() => setChangingPayment(null)} />}

      <EmployeeDialogs
        isDebtModalOpen={isDebtModalOpen}
        onCloseDebt={() => setIsDebtModalOpen(false)}
        saving={saving}
        debtDueDate={debtDueDate}
        setDebtDueDate={setDebtDueDate}
        debtDescription={debtDescription}
        setDebtDescription={setDebtDescription}
        debtAmount={debtAmount}
        setDebtAmount={setDebtAmount}
        online={online}
        managedUserId={managedUserId}
        loadData={loadData}
        pendingWithdrawal={pendingWithdrawal}
        withdrawalBlock={withdrawalBlock}
        setPendingWithdrawal={setPendingWithdrawal}
        expenseLocations={expenseLocations}
        primaryLocationId={targetPrimaryLocationId ?? profile.primaryLocationId}
        createWithdrawal={createWithdrawal}
        adjustingWithdrawal={adjustingWithdrawal}
        setAdjustingWithdrawal={setAdjustingWithdrawal}
        adjustmentBlock={adjustmentBlock}
        submitWithdrawalAdjustment={submitWithdrawalAdjustment}
        previewSource={previewSource}
        setPreviewSource={setPreviewSource}
        inputDialog={inputDialog}
        setMutation={setMutation}
      />
    </div>
  );
}
