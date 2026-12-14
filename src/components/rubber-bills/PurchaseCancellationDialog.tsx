"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import { formatNumber } from "@/lib/format";
import { invalidateMoneyFlowLocation } from "@/lib/money-flow/invalidation";
import type { RubberBill } from "@/types";

export function PurchaseCancellationDialog({ bill, ownerUserId, onClose, onOpenExport }: {
  bill: RubberBill; ownerUserId: string; onClose: () => void; onOpenExport?: (id: string) => void;
}) {
  const client = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const review = useQuery({
    queryKey: ["purchaseCancellationReview", ownerUserId, bill.locationId, bill.id],
    queryFn: async () => {
      const result = await createSupabaseBrowserClient().rpc("get_purchase_cancellation_review", { p_bill_id: bill.id });
      if (result.error) throw new Error(result.error.message);
      const value: unknown = result.data;
      if (!isJsonObject(value) || value.billId !== bill.id || !Number.isSafeInteger(value.revisionNo)
        || typeof value.fingerprint !== "string"
        || ![value.cashBaht, value.cashKip, value.bankPaid].every(amount => typeof amount === "number" && Number.isFinite(amount) && amount >= 0)
        || !(value.blockReason === null || typeof value.blockReason === "string")
        || (value.exports !== undefined && (!Array.isArray(value.exports) || !value.exports.every(item => isJsonObject(item)
          && typeof item.id === "string" && typeof item.number === "string")))) throw new Error("ตรวจข้อมูลผลกระทบไม่สำเร็จ");
      return value as { revisionNo: number; fingerprint: string; cashBaht: number; cashKip: number; bankPaid: number;
        blockReason: string | null; reportNumber?: string | null; exports?: Array<{ id: string; number: string }> };
    },
  });
  async function submit() {
    if (submitting.current || !review.data || review.data.blockReason) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await createSupabaseBrowserClient().rpc("request_purchase_cancellation", {
        p_bill_id: bill.id, p_expected_revision: review.data.revisionNo,
        p_reason: reason.trim(), p_fingerprint: review.data.fingerprint,
      });
      if (result.error) throw new Error(result.error.message);
      if (!isJsonObject(result.data) || result.data.status !== "pending_approval"
        || !sameUuid(result.data.id, bill.id) || !isUuid(result.data.requestId)) throw new Error("ยังยืนยันผลคำขอไม่ได้ กรุณาโหลดรายการล่าสุด");
      await invalidateMoneyFlowLocation(client, { ownerUserId, locationId: bill.locationId });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "ส่งคำขอไม่สำเร็จ");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return <AlertDialog open title="ขอยกเลิกบิล" description={`บิล ${bill.serverBillNo ?? bill.localBillNo} ของ ${bill.customerName}`}
    confirmLabel="ส่งคำขออนุมัติ" busy={busy} confirmDisabled={!review.data || !!review.data.blockReason || !reason.trim()}
    onCancel={() => { if (!submitting.current) onClose(); }} onConfirm={() => void submit()}>
    <div className="space-y-3 text-pretty text-sm">
      {review.isPending && <p role="status">กำลังตรวจผลกระทบ</p>}
      {review.isError && <p role="alert" className="text-danger">{review.error.message} <button type="button" className="focus-ring rounded border px-2 py-1" onClick={() => void review.refetch()}>ลองใหม่</button></p>}
      {review.data && <div className="space-y-1 tabular-nums">
        <p>เงินสดที่ต้องได้รับคืนก่อนอนุมัติ {formatNumber(review.data.cashBaht)} บาท และ {formatNumber(review.data.cashKip)} กีบ</p>
        <p>ยอดโอนที่เก็บหลักฐานไว้ {formatNumber(review.data.bankPaid)} บาท</p>
        {review.data.reportNumber && <p>รายงาน {review.data.reportNumber}</p>}
        {review.data.exports?.map(item => onOpenExport ? <button key={item.id} type="button" disabled={busy}
          className="focus-ring block rounded-md border px-2 py-1 text-left" onClick={() => onOpenExport(item.id)}>เปิดเที่ยว {item.number}</button>
          : <p key={item.id}>เที่ยวส่งออก {item.number}</p>)}
        <p>ผู้อนุมัติจะตรวจยอดและเอกสารอีกครั้งก่อนยืนยันรับคืน</p>
        {review.data.blockReason && <p role="alert" className="text-danger">{review.data.blockReason}</p>}
      </div>}
      <label className="block">เหตุผลยกเลิก
        <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} disabled={busy}
          className="focus-ring mt-1 block w-full rounded-md border border-black/20 p-2" rows={3} />
      </label>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  </AlertDialog>;
}
