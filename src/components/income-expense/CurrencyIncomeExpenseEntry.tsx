import { useRef, useState, type ComponentProps } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { PaymentFields } from "@/components/currency/PaymentFields";
import { makeClientTempId, makeClientRecordedAt, makeLocalBillNo, todayInputValue } from "@/lib/format";
import { paymentReferenceBaht, type CurrencyPayment } from "@/lib/currency/payment";
import { cn } from "@/lib/cn";
import { LegacyIncomeExpenseModal } from "./LegacyIncomeExpenseModal";
import type { IncomeExpense } from "@/types";

export function CurrencyIncomeExpenseEntry(props: ComponentProps<typeof LegacyIncomeExpenseModal>) {
  const { transaction, selectedLocation, profile, type, onSave, onClose } = props;
  const [kind, setKind] = useState(transaction?.billOption === "บิลขาย" ? "sale" : "general");
  const [title, setTitle] = useState(transaction?.title ?? ""), [date, setDate] = useState(transaction?.txDate ?? todayInputValue());
  const [draftSale, setDraftSale] = useState<IncomeExpense[] | null>(null);
  const [step, setStep] = useState<"source" | "payment">("source");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const flight = useRef(false);
  const [identity] = useState(() => ({ id: transaction?.clientTempId ?? makeClientTempId("cash"), time: makeClientRecordedAt() }));
  const [settings] = useState(() => selectedLocation.kipSettings ?? { visible: false, rate: transaction?.currencyPayment?.rate ?? 0, revision: transaction?.currencyPayment?.rateRevision ?? 0 });
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-4 text-sm font-semibold disabled:opacity-50";
  async function save(payment: CurrencyPayment) {
    if (flight.current) return; flight.current = true; setBusy(true); setError(null);
    try {
      const submissions: IncomeExpense[] = draftSale ? draftSale.map(row => ({ ...row, currencyPayment: payment })) : [{
        ...(transaction ?? {}), id: transaction?.id ?? identity.id, clientTempId: identity.id,
        localBillNo: transaction?.localBillNo ?? makeLocalBillNo(selectedLocation.code, type === "income" ? "I" : "E", props.nextLocalSequence),
        syncStatus: transaction?.syncStatus ?? "pending", idempotencyKey: transaction?.idempotencyKey ?? `create:${identity.id}:0`,
        locationId: selectedLocation.id, type, number: transaction?.number ?? props.nextNumber, txDate: date,
        title: title.trim(), cost: paymentReferenceBaht(payment), currencyPayment: payment,
        billOption: type === "income" ? "รายรับ" : "ค่าใช้จ่าย", createdByUserId: transaction?.createdByUserId ?? profile.id,
        createdByName: transaction?.createdByName ?? profile.name, createdByPhone: transaction?.createdByPhone ?? profile.phone,
        clientCreatedAt: transaction?.clientCreatedAt ?? identity.time, clientRecordedAt: transaction?.clientRecordedAt ?? identity.time,
        revisionNo: transaction?.revisionNo ?? 0, recordStatus: "active",
      }];
      if (await onSave(submissions) === false) setError("บันทึกไม่สำเร็จ กรุณาตรวจข้อความและลองใหม่");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกไม่สำเร็จ"); }
    finally { flight.current = false; setBusy(false); }
  }
  if (kind === "sale" && step === "source") return <LegacyIncomeExpenseModal {...props} transaction={draftSale?.[0] ?? transaction} initialBillOption="บิลขาย" onSelectGeneral={() => setKind("general")} onSave={async rows => {
    if (transaction?.currencyPayment && rows[0].cost !== transaction.cost) { setDraftSale(rows); setStep("payment"); return true; }
    return onSave(rows.map(row => ({ ...row, currencyPayment: transaction?.currencyPayment })));
  }} />;
  return <ModalShell nativeModal closeOnEscape closeDisabled={busy} size="compact" title={step === "payment" ? `เลือกวิธี${type === "income" ? "รับ" : "จ่าย"}` : type === "income" ? "เพิ่ม/แก้รายรับ" : "เพิ่ม/แก้รายจ่าย"} subtitle={selectedLocation.name} onClose={onClose}>
    {step === "source" ? <form className="space-y-4" onSubmit={event => { event.preventDefault(); setStep("payment"); }}>
      {type === "income" && !transaction && <div className="flex gap-2"><button type="button" className={cn(button, "bg-leaf text-white")} aria-pressed>รายรับทั่วไป</button><button type="button" className={button} onClick={() => setKind("sale")}>บิลขาย</button></div>}
      <label className="block text-sm font-semibold">วันที่<input type="date" required value={date} onChange={event => setDate(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3" /></label>
      <label className="block text-sm font-semibold">รายการ<input type="text" required maxLength={1000} value={title} onChange={event => setTitle(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3" /></label>
      <div className="flex justify-end gap-2"><button type="button" className={button} onClick={onClose}>ยกเลิก</button><button type="submit" className={cn(button, "bg-commit text-white")} disabled={!title.trim()}>บันทึก</button></div>
    </form> : <PaymentFields direction={type} settings={settings} initial={transaction?.currencyPayment} total={draftSale?.[0].cost} busy={busy} error={error ?? props.saveError} onBack={() => setStep("source")} onConfirm={payment => void save(payment)} />}
  </ModalShell>;
}
