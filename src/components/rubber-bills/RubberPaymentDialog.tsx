import { useRef, useState } from "react";
import { PaymentFields } from "@/components/currency/PaymentFields";
import { ModalShell } from "@/components/shared/ModalShell";
import type { Location, RubberBill } from "@/types";

export function RubberPaymentDialog({ bill, location, blockReason, onSave, onClose }: {
  bill: RubberBill; location: Location; blockReason: string | null; onSave: (bill: RubberBill) => Promise<unknown>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), flight = useRef(false);
  return <ModalShell nativeModal closeOnEscape closeDisabled={busy} title="เลือกวิธีจ่าย" subtitle={`${bill.serverBillNo ?? bill.localBillNo} · ${bill.customerName}`} size="compact" onClose={onClose}>
    {blockReason && <p role="status" className="mb-3 text-pretty text-sm text-clay">{blockReason}</p>}
    <fieldset disabled={!!blockReason}>
      <PaymentFields purchase direction="expense" settings={location.kipSettings!} total={bill.netTotal} initial={bill.currencyPayment} busy={busy} error={error} onBack={onClose} onConfirm={payment => {
        if (flight.current || blockReason) return; flight.current = true; setBusy(true); setError(null);
        void onSave({ ...bill, currencyPayment: payment }).then(onClose).catch(reason => setError(reason instanceof Error ? reason.message : "บันทึกการจ่ายไม่สำเร็จ"))
          .finally(() => { flight.current = false; setBusy(false); });
      }} />
    </fieldset>
  </ModalShell>;
}
