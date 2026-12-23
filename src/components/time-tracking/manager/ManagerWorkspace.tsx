import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useInputDialog } from "@/hooks/useInputDialog";
import { authFetch } from "@/lib/auth-fetch";
import { isManagerPayrollRead } from "@/lib/time-tracking/manager-read";
import { isPayrollConfigUpdateReceipt } from "@/lib/time-tracking/attendance-validation";
import { isAdjustmentDecisionReceipt, isTimePayrollApprovalReceipt } from "@/lib/time-tracking/slip-receipts";
import { parseTimePayrollPayment } from "@/lib/time-tracking/payment-allocation";
import { canManageSystemFeatures, canManageTimePayroll } from "@/lib/permissions";
import dynamic from "next/dynamic";
import type { WageEditor } from "./WageInput";
import type { Location, Profile } from "@/types";
import { filterTimeTrackingEmployees, indexEmployeeWork, resolveEmployeeFilter } from "../employee-list";
import { usePayrollCutoffRefresh } from "../payroll-cutoff-refresh";
import { isWageRecalculationResult } from "@/lib/time-tracking/wage-recalculation";
import { parseDailyWageInput } from "@/lib/time-tracking/wage";
import type { ApprovalType, PaymentAllocationInput } from "../contracts";
import { usePayrollRefresh } from "../PayrollRefresh";
import { ManagerDialogs, type Approval, type WageChange } from "./ManagerDialogs";
import { ManagerEmployeeDirectory } from "./ManagerEmployeeDirectory";
import { ManagerHeader } from "./ManagerHeader";
import { TIME_TRACKING_OFFLINE_MESSAGE } from "../policy";
import { invalidatePaymentLocations } from "../invalidate-payment";

const WageInput = dynamic(() => import("./WageInput").then(module => module.WageInput), { ssr: false });

export function ManagerWorkspace({ profile, online, locations, selectedLocationId }: { profile: Profile; online: boolean; locations: Location[]; selectedLocationId?: string }) {
  const queryClient = useQueryClient();
  const { requestInput, inputDialog } = useInputDialog();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const adminLoadRequestIdRef = useRef(0);
  const [editor, setEditor] = useState<WageEditor | null>(null);
  const wageSubmitRef = useRef(false);
  const approvalSubmitRef = useRef(false);
  const wagePreviewRef = useRef<symbol | null>(null);
  const wageEditTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [viewDashboardUserId, setViewDashboardUserId] = useState<string | null>(null);
  const [viewAuditLogsAdminId, setViewAuditLogsAdminId] = useState<string | null>(null);
  const auditLogsTriggerRef = useRef<HTMLSelectElement>(null);
  const [pendingExpenseApproval, setPendingExpenseApproval] = useState<Approval | null>(null);
  const [employeeFilter, setEmployeeFilter] = useState<"pending" | "all" | null>(null);
  const [employeeBranchFilter, setEmployeeBranchFilter] = useState(selectedLocationId ?? "all");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeePageSize, setEmployeePageSize] = useState(10);
  const [employeePage, setEmployeePage] = useState(1);
  const [attendanceSaving, setAttendanceSaving] = useState(false);
  const [wagePreviewingUserId, setWagePreviewingUserId] = useState<string | null>(null);
  const [wageCommitBusy, setWageCommitBusy] = useState(false);
  const [wageChangeError, setWageChangeError] = useState<{ userId: string; message: string } | null>(null);
  const [pendingWageChange, setPendingWageChange] = useState<WageChange | null>(null);
  const [wageDialogOpen, setWageDialogOpen] = useState(false);
  const [wageDialogError, setWageDialogError] = useState<string | null>(null);
  const expenseLocations = useMemo(
    () => data?.paymentLocations ?? locations.filter((location) => location.active),
    [data?.paymentLocations, locations],
  );

  const load = useCallback(async (showLoading = true) => {
    const requestId = ++adminLoadRequestIdRef.current;
    if (showLoading) setLoading(true);
    try {
      const res = await authFetch("/api/lanflow/time-tracking/admin");
      if (requestId !== adminLoadRequestIdRef.current) return;
      if (res.status === 401 || res.status === 403) {
        setData(null);
        setViewAuditLogsAdminId(null);
      }
      if (!res.ok) throw new Error("โหลดข้อมูลจัดการเงินเดือนไม่สำเร็จ");
      const json = await res.json();
      if (requestId !== adminLoadRequestIdRef.current) return;
      if (!isManagerPayrollRead(json)) throw new Error("ข้อมูลจัดการเงินเดือนไม่ครบ");
      setLoadError(null);
      if (json?.permissions?.canViewAudit !== true) setViewAuditLogsAdminId(null);
      setData(json);
    } catch {
      if (requestId !== adminLoadRequestIdRef.current) return;
      setLoadError("โหลดข้อมูลจัดการเงินเดือนไม่สำเร็จ");
    } finally {
      if (requestId === adminLoadRequestIdRef.current) setLoading(false);
    }
  }, []);
  const readManager = useCallback(() => load(false), [load]);
  const refreshPayrollBoundary = usePayrollRefresh(readManager);

  useEffect(() => {
    void load();
    return () => {
      adminLoadRequestIdRef.current += 1;
    };
  }, [load]);
  useEffect(() => { if (selectedLocationId) { setEmployeeBranchFilter(selectedLocationId); setEmployeePage(1); } }, [selectedLocationId]);
  usePayrollCutoffRefresh(
    refreshPayrollBoundary,
    data?.settings?.workdayEndTime,
    data?.settings?.pendingEffectiveDate,
    data?.users,
  );

  const workByUser = useMemo(() => indexEmployeeWork(
    data?.users ?? [], data?.pendingTransactions ?? [], data?.pendingSlips ?? [],
  ), [data]);
  const permissions = data?.permissions ?? {};
  const canManage = permissions.canManage ?? canManageTimePayroll(profile);
  const canDecide = permissions.canDecide ?? canManageTimePayroll(profile);
  const decisionBlock = !online ? TIME_TRACKING_OFFLINE_MESSAGE : loadError
    ?? (!data || !canDecide ? "ไม่สามารถอนุมัติหรือปฏิเสธรายการนี้ได้แล้ว" : null);
  const decisionBlockRef = useRef(decisionBlock);
  useLayoutEffect(() => { decisionBlockRef.current = decisionBlock; }, [decisionBlock]);
  const canConfigure = permissions.canConfigure ?? canManageTimePayroll(profile);
  const canEditGlobalConfig = permissions.canEditGlobalConfig ?? profile.role === "super_admin";
  const canViewAudit = permissions.canViewAudit === true;
  const canManageCompensation = canManage && canManageSystemFeatures(profile) && permissions.canManageCompensation === true;
  useEffect(() => {
    if (canManageCompensation) return;
    wagePreviewRef.current = null;
    wageEditTriggerRef.current = null;
    setEditor(null);
    setWagePreviewingUserId(null);
    setPendingWageChange(null);
    setWageDialogOpen(false);
  }, [canManageCompensation]);

  async function updateTimePayrollConfig(workdayEndTime: string) {
    if (!online) throw new Error(TIME_TRACKING_OFFLINE_MESSAGE);
    if (!canEditGlobalConfig) throw new Error("ไม่มีสิทธิ์แก้ไขเวลาสิ้นสุดวันทำงาน");
    setAttendanceSaving(true);
    try {
      const response = await authFetch("/api/lanflow/time-tracking/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "UPDATE_TIME_PAYROLL_CONFIG", payload: { workday_end_time: workdayEndTime } }),
      }).catch(() => null);
      const json = await response?.json().catch(() => null);
      if (response && !response.ok && typeof json?.error === "string" && json.error.trim()) throw new Error(json.error);
      if (!response?.ok || json?.success !== true || !isPayrollConfigUpdateReceipt(json.settings, workdayEndTime)) {
        throw new Error("ไม่ทราบผลการตั้งค่า กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ");
      }
      await refreshPayrollBoundary();
      return true;
    } finally {
      setAttendanceSaving(false);
    }
  }

  async function submitApproval(
    type: ApprovalType,
    id: string,
    status: 'APPROVED' | 'REJECTED',
    expenseLocationId?: string | null,
    providedComment?: string,
    adjustment = false, payment?: PaymentAllocationInput,
  ) {
    if (approvalSubmitRef.current) return false;
    approvalSubmitRef.current = true;
    try {
      const comment = providedComment === undefined
        ? await requestInput({
            title: status === 'APPROVED' ? "อนุมัติรายการ" : "ปฏิเสธรายการ",
            label: status === 'APPROVED' ? "เหตุผลการอนุมัติ" : "เหตุผลการปฏิเสธ",
            multiline: true,
          })
        : providedComment;
      if (comment === null) return false;
      if (decisionBlockRef.current) {
        alert(decisionBlockRef.current);
        return false;
      }
      const failureMessage = status === 'APPROVED'
        ? 'ไม่สามารถบันทึกการอนุมัติได้'
        : 'ไม่สามารถบันทึกการปฏิเสธได้';
      const res = await authFetch("/api/lanflow/time-tracking/admin", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: adjustment
            ? 'DECIDE_WITHDRAWAL_ADJUSTMENT'
            : type === 'TRANSACTION' ? 'APPROVE_TRANSACTION' : 'APPROVE_PAYROLL_SLIP',
          payload: adjustment
            ? { adjustment_id: id, status, admin_comment: comment, expense_location_id: expenseLocationId }
            : { [type === 'TRANSACTION' ? 'transaction_id' : 'slip_id']: id, status, admin_comment: comment, payment },
        }),
      }).catch(() => null);
      const json = await res?.json().catch(() => null);
      const expected = payment ? parseTimePayrollPayment(payment) : null;
      const confirmed = res?.ok && json?.success === true && (adjustment
        ? isAdjustmentDecisionReceipt(json.result, id, status)
        : (!payment || expected) && isTimePayrollApprovalReceipt(json.result,
          type === "TRANSACTION" ? "transaction" : "payroll_slip", id, status, expected));
      if (!confirmed) {
        const message = res?.ok ? "ไม่ทราบผลรายการ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ"
          : typeof json?.error === "string" && json.error.trim() ? json.error : failureMessage;
        if (providedComment !== undefined) throw new Error(message);
        alert(message);
        return false;
      }
      await Promise.all([refreshPayrollBoundary(),
        invalidatePaymentLocations(queryClient, profile.id, [expenseLocationId, payment?.expenseLocationId])]);
      return true;
    } finally { approvalSubmitRef.current = false; }
  }
  function handleApprove(
    type: ApprovalType,
    id: string,
    expense?: { title: string; amount: number; primaryLocationId?: string | null },
  ) {
    if (expense) {
      setPendingExpenseApproval({ type, id, ...expense });
      return Promise.resolve(false);
    }
    return submitApproval(type, id, 'APPROVED');
  }
  const [payrollUserId, setPayrollUserId] = useState<string | null>(null);

  function openPayroll(user: any) {
    if (!online) {
      alert(TIME_TRACKING_OFFLINE_MESSAGE);
      return;
    }
    setPayrollUserId(user.id);
  }

  function closeAuditLogs() {
    setViewAuditLogsAdminId(null);
    window.requestAnimationFrame(() => auditLogsTriggerRef.current?.focus());
  }

  async function loadWagePreview(userId: string, wageText: string, monthly: boolean) {
    const response = await authFetch("/api/lanflow/time-tracking/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "PREVIEW_WAGE_RECALCULATION",
        payload: { user_id: userId, daily_wage: wageText, monthly },
      }),
    });
    const json = await response.json().catch(() => null);
    const wage = parseDailyWageInput(wageText);
    if (!response.ok || wage === null || !isWageRecalculationResult(json?.preview, userId, wage, monthly)) {
      throw new Error(json?.error || "ตรวจผลกระทบของค่าแรงไม่สำเร็จ");
    }
    return json.preview;
  }

  async function editWage(wageText: string, monthly: boolean) {
    if (!editor || !canManageCompensation) return;
    const { userId, employeeName } = editor;
    setEditor(null);
    if (!online) {
      alert(TIME_TRACKING_OFFLINE_MESSAGE);
      return;
    }
    if (wagePreviewRef.current) return;
    const request = Symbol();
    wagePreviewRef.current = request;
    setWagePreviewingUserId(userId);
    setWageChangeError(null);
    try {
      const normalizedWage = wageText.trim();
      const preview = await loadWagePreview(userId, normalizedWage, monthly);
      if (wagePreviewRef.current !== request) return;
      if (preview.noOp) {
        if (editor.amount !== preview.newWage || editor.monthly !== monthly) await refreshPayrollBoundary();
        toast.info("ค่าแรงเท่าเดิม ไม่มีข้อมูลที่ต้องเปลี่ยน");
        return;
      }
      setPendingWageChange({ userId, employeeName, wageText: normalizedWage, preview });
      setWageDialogError(null);
      setWageDialogOpen(true);
    } catch (error) {
      if (wagePreviewRef.current !== request) return;
      setWageChangeError({
        userId,
        message: error instanceof Error ? error.message : "ตรวจผลกระทบของค่าแรงไม่สำเร็จ",
      });
    } finally {
      if (wagePreviewRef.current === request) {
        wagePreviewRef.current = null;
        setWagePreviewingUserId(null);
      }
    }
  }

  async function commitWageChange() {
    if (!online || !canManageCompensation || !pendingWageChange || wageSubmitRef.current) return;
    const { userId, wageText, preview } = pendingWageChange;
    const monthly = preview.newMonthly ?? false;
    wageSubmitRef.current = true;
    setWageCommitBusy(true);
    setWageDialogError(null);
    try {
      const response = await authFetch("/api/lanflow/time-tracking/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "COMMIT_WAGE_RECALCULATION",
          payload: { user_id: userId, daily_wage: wageText, monthly, expected_digest: preview.digest },
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        if (json?.code === "WAGE_PREVIEW_STALE") {
          const refreshedPreview = await loadWagePreview(userId, wageText, monthly);
          if (refreshedPreview.noOp) {
            setWageDialogOpen(false);
            await refreshPayrollBoundary();
            toast.info("ข้อมูลล่าสุดมีค่าแรงตามที่ระบุแล้ว ไม่มีข้อมูลที่ต้องเปลี่ยน");
            return;
          }
          setPendingWageChange((current) => current ? { ...current, preview: refreshedPreview } : current);
          setWageDialogError("ข้อมูลเปลี่ยนระหว่างยืนยัน ระบบโหลด Preview ล่าสุดแล้ว กรุณาตรวจยอดอีกครั้ง");
          return;
        }
        throw new Error(json?.error || "แก้ไขค่าแรงไม่สำเร็จ");
      }
      const wage = parseDailyWageInput(wageText);
      if (json?.success !== true || wage === null
        || !isWageRecalculationResult(json.result, userId, wage, monthly, preview.digest)) {
        await refreshPayrollBoundary();
        throw new Error("ยังยืนยันผลการแก้ค่าแรงไม่ได้ กรุณาตรวจข้อมูลล่าสุด");
      }
      setWageChangeError(null);
      setWageDialogOpen(false);
      await refreshPayrollBoundary();
      if (json.result.noOp) toast.info("ข้อมูลล่าสุดมีค่าแรงตามที่ระบุแล้ว ไม่มีข้อมูลที่ต้องเปลี่ยน");
      else toast.success("แก้ค่าแรงและคำนวณยอดหักใหม่แล้ว");
    } catch (error) {
      console.error("Failed to commit daily wage:", error);
      setWageDialogError(error instanceof Error ? error.message : "แก้ไขค่าแรงไม่สำเร็จ");
    } finally {
      wageSubmitRef.current = false;
      setWageCommitBusy(false);
    }
  }

  if (loading && !data) return <div>กำลังโหลดข้อมูล...</div>;

  if (loadError && !data) return (
    <div role="alert" className="rounded-xl border border-danger/25 bg-danger/5 p-4">
      <p className="text-sm font-semibold text-danger">{loadError}</p>
      <button type="button" onClick={() => void load()} className="focus-ring mt-3 rounded-lg bg-river px-4 py-2 text-sm font-semibold text-white hover:bg-river/90">
        โหลดอีกครั้ง
      </button>
    </div>
  );

  const users = [...(data?.users || [])].sort((left: any, right: any) => {
    if (left.id === profile.id) return -1;
    if (right.id === profile.id) return 1;
    return 0;
  });
  const pendingUserIds = new Set([profile.id]);
  for (const [id, counts] of workByUser) {
    if (counts.total > 0) pendingUserIds.add(id);
  }
  const branchUsers = filterTimeTrackingEmployees(users, pendingUserIds, "", "all", employeeBranchFilter);
  const branchPendingCount = branchUsers.reduce((sum, user) => sum + workByUser.get(user.id)!.total, 0);
  const activeEmployeeFilter = resolveEmployeeFilter(employeeFilter, branchPendingCount > 0);
  const filteredUsers = filterTimeTrackingEmployees(
    users,
    pendingUserIds,
    employeeSearch,
    activeEmployeeFilter,
    employeeBranchFilter,
  );
  const branchLocationIds = new Set(users.map((user: any) => user.primary_location_id).filter(Boolean));
  const branchOptions = (data?.paymentLocations || locations)
    .filter((location: Location) => location.active
      && (branchLocationIds.has(location.id) || location.id === selectedLocationId));
  const hasUnassignedUsers = users.some((user: any) => !user.primary_location_id);
  const totalEmployeePages = Math.max(1, Math.ceil(filteredUsers.length / employeePageSize));
  const currentEmployeePage = Math.min(employeePage, totalEmployeePages);
  const visibleUsers = filteredUsers.slice((currentEmployeePage - 1) * employeePageSize, currentEmployeePage * employeePageSize);
  const dashboardUser = users.find((user: any) => user.id === viewDashboardUserId);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-6 p-4">
      {loadError && <p role="alert" className="text-pretty text-sm text-clay">โหลดข้อมูลล่าสุดไม่ได้ แสดงข้อมูลครั้งก่อน <button type="button" onClick={() => void refreshPayrollBoundary()} className="focus-ring underline">ลองโหลดใหม่</button></p>}
         <ManagerHeader
           settings={data?.settings}
           canEditGlobalConfig={canEditGlobalConfig}
           online={online}
           attendanceSaving={attendanceSaving}
           onSave={updateTimePayrollConfig}
           canViewAudit={canViewAudit}
           admins={data?.admins}
           auditLogsTriggerRef={auditLogsTriggerRef}
           onOpenAudit={setViewAuditLogsAdminId}
         />

       <ManagerEmployeeDirectory
         employeeSearch={employeeSearch}
         setEmployeeSearch={setEmployeeSearch}
         employeeBranchFilter={employeeBranchFilter}
         setEmployeeBranchFilter={setEmployeeBranchFilter}
         setEmployeePage={setEmployeePage}
         branchOptions={branchOptions}
         hasUnassignedUsers={hasUnassignedUsers}
         activeEmployeeFilter={activeEmployeeFilter}
         branchPendingCount={branchPendingCount}
         setEmployeeFilter={setEmployeeFilter}
         employeePageSize={employeePageSize}
         setEmployeePageSize={setEmployeePageSize}
         visibleUsers={visibleUsers}
         profileId={profile.id}
         online={online}
         canConfigure={canManageCompensation}
         canManage={canManage}
         wagePreviewingUserId={wagePreviewingUserId}
         wageChangeError={wageChangeError}
         workByUser={workByUser}
         filteredUserCount={filteredUsers.length}
         currentEmployeePage={currentEmployeePage}
         onOpenDashboard={setViewDashboardUserId}
         onEditWage={(user, trigger) => {
           wageEditTriggerRef.current = trigger;
           setEditor({ userId: user.id, employeeName: user.name, monthly: user.monthly_wage != null, amount: user.monthly_wage ?? user.daily_wage ?? 0 });
         }}
         onOpenPayroll={openPayroll}
       />

      <ManagerDialogs
        profile={profile}
        online={online}
        dashboardUser={dashboardUser}
        decisionBlock={decisionBlock}
        viewDashboardUserId={viewDashboardUserId}
        setViewDashboardUserId={setViewDashboardUserId}
        expenseLocations={expenseLocations}
        canManage={canManage}
        paymentReadError={loadError}
        canDecide={canDecide && !loadError}
        canConfigure={canConfigure}
        canManageCompensation={canManageCompensation}
        setPendingExpenseApproval={setPendingExpenseApproval}
        handleApprove={handleApprove}
        submitApproval={submitApproval}
        viewAuditLogsAdminId={viewAuditLogsAdminId}
        adminName={data?.admins?.find((admin: any) => admin.id === viewAuditLogsAdminId)?.name}
        closeAuditLogs={closeAuditLogs}
        payrollUser={users.find((user: any) => user.id === payrollUserId)}
        setPayrollUser={setPayrollUserId}
        pendingExpenseApproval={pendingExpenseApproval}
        pendingWageChange={canManageCompensation ? pendingWageChange : null}
        wageDialogOpen={wageDialogOpen}
        wageCommitBusy={wageCommitBusy}
        wageDialogError={wageDialogError}
        setWageDialogOpen={setWageDialogOpen}
        commitWageChange={commitWageChange}
        setPendingWageChange={setPendingWageChange}
        setWageDialogError={setWageDialogError}
        wageEditTriggerRef={wageEditTriggerRef}
      />
      {editor && canManageCompensation && <WageInput employee={editor} online={online}
        onClose={() => setEditor(null)} onPreview={editWage} />}
      {inputDialog}
      </div>
    </div>
  );
}
