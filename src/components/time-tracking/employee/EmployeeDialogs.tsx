import { useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { authFetch } from "@/lib/auth-fetch";
import type { Location } from "@/types";
import { LazyPaymentAllocationModal as PaymentAllocationModal } from "../LazyPaymentAllocationModal";
import { SlipPreviewModal } from "../SlipPreviewModal";
import { LazyWithdrawalAdjustmentModal as WithdrawalAdjustmentModal } from "../LazyWithdrawalAdjustmentModal";
import { bangkokToday, TIME_TRACKING_OFFLINE_MESSAGE } from "../policy";
import type { PaymentAllocationInput } from "../contracts";
import type { adjustmentDraft } from "./withdrawal-adjustment";

type PreviewSource = { type: "withdrawal" | "payroll"; id: string };
type PendingWithdrawal = { amount: number; effectiveDate: string };

export function EmployeeDialogs({
  isDebtModalOpen, onCloseDebt, saving, debtDueDate, setDebtDueDate, debtDescription,
  setDebtDescription, debtAmount, setDebtAmount, online, managedUserId, loadData, pendingWithdrawal,
  setPendingWithdrawal, withdrawalBlock, expenseLocations, primaryLocationId, createWithdrawal, adjustingWithdrawal, setAdjustingWithdrawal,
  adjustmentBlock, submitWithdrawalAdjustment, previewSource, setPreviewSource, inputDialog,
  setMutation,
}: {
  isDebtModalOpen: boolean; onCloseDebt: () => void; saving: boolean;
  debtDueDate: string; setDebtDueDate: Dispatch<SetStateAction<string>>; debtDescription: string;
  setDebtDescription: Dispatch<SetStateAction<string>>; debtAmount: string; setDebtAmount: Dispatch<SetStateAction<string>>;
  online: boolean; managedUserId: string; loadData: () => Promise<void>; pendingWithdrawal: PendingWithdrawal | null;
  withdrawalBlock: string | null;
  setPendingWithdrawal: Dispatch<SetStateAction<PendingWithdrawal | null>>; expenseLocations: Location[]; primaryLocationId?: string | null;
  createWithdrawal: (amount: number, effectiveDate: string | null, payment?: PaymentAllocationInput, comment?: string) => Promise<boolean>;
  adjustingWithdrawal: ReturnType<typeof adjustmentDraft>; setAdjustingWithdrawal: (value: null) => void;
  adjustmentBlock: string | null; submitWithdrawalAdjustment: (value: { targetAmount: number; locationId: string | null; reason: string }) => Promise<boolean>;
  previewSource: PreviewSource | null; setPreviewSource: Dispatch<SetStateAction<PreviewSource | null>>; inputDialog: ReactNode;
  setMutation: (next: boolean) => boolean;
}) {
  const [debtError, setDebtError] = useState<string | null>(null);
  const amount = Number(debtAmount);
  const validAmount = /^\d+(?:\.\d{1,2})?$/.test(debtAmount) && Number.isFinite(amount) && amount > 0;
  return (
    <>
      {isDebtModalOpen && (
        <ModalShell
          title="สร้างหนี้สิน"
          onClose={() => onCloseDebt()}
          nativeModal
          closeOnEscape
          closeDisabled={saving}
          size="compact"
        >
          <div className="flex flex-col gap-4">
              <div>
                <label htmlFor="time-payroll-debt-date" className="block text-sm font-semibold text-ink/70 mb-1">วันที่รายการ</label>
                <input
                  disabled={saving}
                  id="time-payroll-debt-date"
                  type="date"
                  value={debtDueDate}
                  onChange={(e) => setDebtDueDate(e.target.value)}
                  max={bangkokToday()}
                  required
                  className="w-full p-2 border border-black/20 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="time-payroll-debt-description" className="block text-sm font-semibold text-ink/70 mb-1">รายละเอียด</label>
                <input
                  disabled={saving}
                  id="time-payroll-debt-description"
                  type="text"
                  value={debtDescription}
                  onChange={(e) => setDebtDescription(e.target.value)}
                  className="w-full p-2 border border-black/20 rounded-md"
                  placeholder="ค่าสินค้า, ค่ายืม ฯลฯ"
                />
              </div>
              <div>
                <label htmlFor="time-payroll-debt-amount" className="block text-sm font-semibold text-ink/70 mb-1">ยอดเงิน (บาท)</label>
                <input
                  disabled={saving}
                  id="time-payroll-debt-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  aria-invalid={!!debtAmount && !validAmount}
                  value={debtAmount}
                  onChange={(e) => setDebtAmount(e.target.value)}
                  className="w-full p-2 border border-black/20 rounded-md"
                  placeholder="0.00"
                />
                {debtAmount && !validAmount && (
                  <p role="alert" className="text-sm text-clay">กรอกยอดอย่างน้อย 0.01 บาท ทศนิยมไม่เกิน 2 ตำแหน่ง</p>
                )}
              </div>
            {debtError && <p role="alert" className="text-pretty text-sm text-clay">{debtError}</p>}
            <div className="flex justify-end gap-2 border-t border-black/10 pt-4">
              <button
                type="button"
                onClick={() => onCloseDebt()}
                disabled={saving}
                className="rounded-md bg-actionSecondary px-4 py-2 font-semibold text-white hover:bg-actionSecondary/90"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={saving || !online || !debtDueDate || !validAmount || !debtDescription}
                title={online ? undefined : TIME_TRACKING_OFFLINE_MESSAGE}
                onClick={async () => {
                  if (!online) {
                    alert(TIME_TRACKING_OFFLINE_MESSAGE);
                    return;
                  }
                  if (debtDueDate > bangkokToday()) {
                    alert("วันที่รายการต้องไม่เกินวันปัจจุบัน");
                    return;
                  }

                  if (!setMutation(true)) return;
                  setDebtError(null);
                  try {
                    const res = await authFetch("/api/lanflow/time-tracking/admin", {
                      method: "POST", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "CREATE_DEBT", payload: { user_id: managedUserId, amount, effective_date: debtDueDate, description: debtDescription } })
                    });
                    if (res.ok) {
                      onCloseDebt();
                      setDebtDescription("");
                      setDebtAmount("");
                      await loadData();
                    } else {
                      const json = await res.json();
                      setDebtError(json.error || "สร้างหนี้ไม่สำเร็จ");
                    }
                  } catch { setDebtError("ไม่ทราบผลการบันทึก กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนลองใหม่");
                  } finally {
                    setMutation(false);
                  }
                }}
                className="rounded-md bg-commit px-4 py-2 font-bold text-white hover:bg-commit/90 disabled:opacity-50"
              >
                {saving ? "กำลังบันทึก..." : "บันทึก"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}
      {pendingWithdrawal && (
        <PaymentAllocationModal
          mode="create"
          blockedReason={withdrawalBlock}
          locations={expenseLocations}
          paymentAmount={pendingWithdrawal.amount}
          amountLabel="ยอดเบิกที่ใช้จ่าย"
          primaryLocationId={primaryLocationId}
          onClose={() => setPendingWithdrawal(null)}
          onSubmit={async (payment, comment) => {
            if (!setMutation(true)) return false;
            try {
              return await createWithdrawal(pendingWithdrawal.amount, pendingWithdrawal.effectiveDate, payment, comment);
            } finally {
              setMutation(false);
            }
          }}
        />
      )}
      {adjustingWithdrawal && (
        <WithdrawalAdjustmentModal
          currentAmount={adjustingWithdrawal.source.latestTarget}
          closedSlipFloor={adjustingWithdrawal.closedSlipFloor}
          managerMode={adjustingWithdrawal.managerMode}
          blockedReason={adjustmentBlock}
          locations={expenseLocations}
          primaryLocationId={primaryLocationId}
          sourceLocationId={adjustingWithdrawal.source.expense_location_id}
          onClose={() => setAdjustingWithdrawal(null)}
          onSubmit={submitWithdrawalAdjustment}
        />
      )}
      {previewSource && (
        <SlipPreviewModal
          sourceType={previewSource.type}
          sourceId={previewSource.id}
          online={online}
          onClose={() => setPreviewSource(null)}
        />
      )}
      {inputDialog}
    </>
  );
}
