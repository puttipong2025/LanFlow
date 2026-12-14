"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ModalShell } from "@/components/shared/ModalShell";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { invalidateMoneyFlowLocations } from "@/lib/money-flow/invalidation";
import type { MoneyTransfer } from "@/types";
import { isJsonObject } from "@/lib/validation/primitives";

type SupplementSubmission = {
  p_transfer_id: string;
  p_expected_revision: MoneyTransfer["revisionNo"];
  p_slip: { id: string; amount: number; fee: number; transactionDate: string };
};

export function PurchaseSupplementSlipDialog({ transfer, ownerUserId, onClose }: {
  transfer: MoneyTransfer;
  ownerUserId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [slipId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("0");
  const [transactionDate, setTransactionDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submission, setSubmission] = useState<SupplementSubmission | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const payload = submission ?? {
        p_transfer_id: transfer.id,
        p_expected_revision: transfer.revisionNo,
        p_slip: { id: slipId, amount: Number(amount), fee: Number(fee), transactionDate: new Date(transactionDate).toISOString() },
      };
      setSubmission(payload);
      const { data, error: saveError } = await createSupabaseBrowserClient().rpc("append_purchase_transfer_slip", payload);
      if (saveError) {
        // A first-attempt SQL rejection rolled back; an earlier uncertain attempt may have committed.
        if (!submission && /^[0-9A-Z]{5}$/.test(saveError.code ?? "")) setSubmission(null);
        throw new Error(saveError.message);
      }
      if (!isJsonObject(data) || data.slipId !== slipId || data.transferId !== transfer.id) {
        throw new Error("ยังยืนยันผลบันทึกสลิปไม่ได้ กรุณาลองใหม่ด้วยข้อมูลเดิม");
      }
      await invalidateMoneyFlowLocations(queryClient, ownerUserId, [transfer.locationId]);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "บันทึกสลิปเพิ่มไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  return <ModalShell nativeModal closeOnEscape title="สลิปจ่ายเพิ่มหลังแก้บิล" onClose={onClose} closeDisabled={saving}>
    <form onSubmit={submit} className="space-y-4 p-4">
      <p className="text-pretty text-sm text-ink/70">เลขโอน {transfer.id.slice(0, 8)} · สลิปนี้เข้ารอบรายงานครั้งถัดไป</p>
      <label className="block text-sm font-semibold">ยอดโอนเพิ่ม (บาท)
        <input required disabled={saving || submission !== null} type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)}
          className="focus-ring mt-1 block w-full rounded-md border border-black/20 p-2 tabular-nums" />
      </label>
      <label className="block text-sm font-semibold">ค่าธรรมเนียม (บาท)
        <input required disabled={saving || submission !== null} type="number" min="0" step="0.01" value={fee} onChange={e => setFee(e.target.value)}
          className="focus-ring mt-1 block w-full rounded-md border border-black/20 p-2 tabular-nums" />
      </label>
      <label className="block text-sm font-semibold">วันเวลาที่โอนจริง
        <input required disabled={saving || submission !== null} type="datetime-local" value={transactionDate} onChange={e => setTransactionDate(e.target.value)}
          className="focus-ring mt-1 block w-full rounded-md border border-black/20 p-2 tabular-nums" />
      </label>
      {error && <p role="alert" className="text-pretty text-sm text-danger">{error}</p>}
      {submission && !saving && <p className="text-pretty text-sm text-ink/70">เก็บข้อมูลเดิมไว้ระหว่างยืนยันผล กดบันทึกอีกครั้งเพื่อตรวจสอบสลิปเดิม</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={saving} className="focus-ring rounded-md border px-4 py-2">ยกเลิก</button>
        <button type="submit" disabled={saving} className="focus-ring rounded-md bg-commit px-4 py-2 font-semibold text-white disabled:opacity-50">
          {saving ? "กำลังบันทึก" : "บันทึกสลิปเพิ่ม"}
        </button>
      </div>
    </form>
  </ModalShell>;
}
