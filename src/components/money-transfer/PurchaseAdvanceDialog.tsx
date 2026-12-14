"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { invalidateMoneyFlowLocation } from "@/lib/money-flow/invalidation";
import { formatNumber } from "@/lib/format";
import { isJsonObject, isSafePositiveInteger, sameUuid } from "@/lib/validation/primitives";
import type { MoneyTransfer, MoneyTransferItem } from "@/types";
import { ItemPicker } from "./ItemPicker";

export function PurchaseAdvanceDialog({ transfer, ownerUserId, onClose }: {
  transfer: MoneyTransfer; ownerUserId: string; onClose: () => void;
}) {
  const [items, setItems] = useState<MoneyTransferItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const query = useQueryClient();
  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const revisionNo = transfer.revisionNo;
      if (!isSafePositiveInteger(revisionNo)) throw new Error("ข้อมูลรายการโอนไม่ครบ กรุณาโหลดรายการใหม่");
      const result = await createSupabaseBrowserClient().rpc("apply_purchase_advance", {
        p_transfer_id: transfer.id, p_expected_revision: revisionNo,
        p_bill_ids: items.map(item => item.sourceId),
      });
      if (result.error) throw new Error(result.error.message);
      if (!isJsonObject(result.data) || result.data.status !== "applied" || !sameUuid(result.data.id, transfer.id)
        || result.data.revisionNo !== revisionNo + 1) throw new Error("ยังยืนยันผลไม่ได้ กรุณาโหลดรายการใหม่");
      await invalidateMoneyFlowLocation(query, { ownerUserId, locationId: transfer.locationId });
      onClose();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "ผูกบิลไม่สำเร็จ"); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <AlertDialog open title="เลือกบิลใช้ยอดจ่ายล่วงหน้า" description="เลือกบิลที่ต้องการผูกกับยอดโอนนี้"
    busy={busy} confirmLabel="ยืนยันผูกบิล" confirmDisabled={!items.length}
    onCancel={() => { if (!submitting.current) onClose(); }} onConfirm={() => void submit()}>
    <div className="space-y-3 text-pretty text-sm">
      <p className="tabular-nums">ยอดบิลที่เลือก {formatNumber(items.reduce((total, item) => total + item.amount, 0))} บาท</p>
      <ItemPicker locationId={transfer.locationId} selectedItems={items}
        onSelect={item => { if (!submitting.current) setItems(current => current.some(row => row.sourceId === item.sourceId) ? current : [...current, item]); }}
        onDeselect={sourceId => { if (!submitting.current) setItems(current => current.filter(item => item.sourceId !== sourceId)); }} />
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  </AlertDialog>;
}
