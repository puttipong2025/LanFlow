import { useRef, useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { CountryFlag } from "@/components/currency/CountryFlag";
import { cn } from "@/lib/cn";
import { exchangePayment, formatKip, type CurrencyPayment } from "@/lib/currency/payment";
import { makeClientRecordedAt, makeClientTempId, makeLocalBillNo, todayInputValue } from "@/lib/format";
import { isDeviceOnline } from "@/lib/connectivity";
import type { IncomeExpense, Location, Profile } from "@/types";

export function CurrencyExchangeModal({ location, profile, transaction, onClose, onSave }: {
  location: Location; profile: Profile; transaction?: IncomeExpense; onClose: () => void;
  onSave: (rows: IncomeExpense[]) => Promise<boolean | void>;
}) {
  const initial = transaction?.currencyPayment;
  const [direction, setDirection] = useState<"to_kip" | "to_baht">(initial?.exchangeDirection ?? "to_kip");
  const [amount, setAmount] = useState(initial ? String(initial.exchangeDirection === "to_kip" ? initial.baht : initial.kip) : "");
  const [rate, setRate] = useState(String(initial?.rate ?? location.kipSettings?.rate ?? ""));
  const [date, setDate] = useState(transaction?.txDate ?? todayInputValue()), [note, setNote] = useState(transaction?.title ?? "");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), flight = useRef(false);
  const [identity] = useState(() => ({ id: transaction?.clientTempId ?? makeClientTempId("cash"), time: makeClientRecordedAt() }));
  let payment: CurrencyPayment | undefined;
  try { payment = exchangePayment(direction, Number(amount), Number(rate)); } catch { /* Validation stays next to the form. */ }
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
  async function save() {
    if (flight.current || !payment) return;
    if (!isDeviceOnline()) { setError("รายการแลกเงินต้องออนไลน์"); return; }
    flight.current = true; setBusy(true); setError(null);
    try {
      const type = direction === "to_kip" ? "expense" : "income";
      const row: IncomeExpense = { ...(transaction ?? {}), id: transaction?.id ?? identity.id, clientTempId: identity.id,
        localBillNo: transaction?.localBillNo ?? makeLocalBillNo(location.code, type === "income" ? "I" : "E", 1),
        syncStatus: transaction?.syncStatus ?? "pending", idempotencyKey: transaction?.idempotencyKey ?? `create:${identity.id}:0`,
        locationId: location.id, type, number: transaction?.number ?? "1", txDate: date,
        title: note.trim() || (direction === "to_kip" ? "แลกบาทเป็นกีบ" : "แลกกีบเป็นบาท"), cost: payment.baht,
        currencyPayment: payment, billOption: type === "income" ? "รายรับ" : "ค่าใช้จ่าย",
        createdByUserId: transaction?.createdByUserId ?? profile.id, createdByName: transaction?.createdByName ?? profile.name,
        createdByPhone: transaction?.createdByPhone ?? profile.phone, clientCreatedAt: transaction?.clientCreatedAt ?? identity.time,
        clientRecordedAt: transaction?.clientRecordedAt ?? identity.time, revisionNo: transaction?.revisionNo ?? 0, recordStatus: "active" };
      if (await onSave([row]) === false) setError("ส่งรายการแลกไม่สำเร็จ กรุณาลองใหม่"); else onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกรายการแลกไม่สำเร็จ"); }
    finally { flight.current = false; setBusy(false); }
  }
  return <ModalShell nativeModal closeOnEscape closeDisabled={busy} title="แลกเงิน" subtitle={location.name} size="compact" onClose={onClose}>
    <form className="space-y-4" aria-busy={busy} onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="grid grid-cols-2 gap-2">{(["to_kip", "to_baht"] as const).map(value => <button type="button" key={value} aria-pressed={direction === value} disabled={busy || !!transaction}
        className={cn(button, "flex items-center justify-center gap-1.5", direction === value && "bg-leaf text-white")} onClick={() => { setDirection(value); setAmount(""); }}><CountryFlag country={value === "to_kip" ? "th" : "la"} />{value === "to_kip" ? "บาท → กีบ" : "กีบ → บาท"}<CountryFlag country={value === "to_kip" ? "la" : "th"} /></button>)}</div>
      <label className="block text-sm font-semibold">วันที่<input type="date" value={date} required disabled={busy} onChange={event => setDate(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3" /></label>
      <label className="block text-sm font-semibold">จำนวน{direction === "to_kip" ? "บาท" : "กีบ"}ที่นำไปแลก<input type="number" value={amount} min={direction === "to_kip" ? ".01" : "1"} step={direction === "to_kip" ? ".01" : "1"} required disabled={busy} onChange={event => setAmount(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3 tabular-nums" /></label>
      <label className="block text-sm font-semibold">อัตราของรายการนี้ · 1 บาท = กี่กีบ<input type="number" value={rate} min=".0001" max="999999" step=".0001" required disabled={busy} onChange={event => setRate(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3 tabular-nums" /></label>
      <label className="block text-sm font-semibold">รายละเอียดเพิ่มเติม<input value={note} maxLength={1000} disabled={busy} onChange={event => setNote(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3" /></label>
      <div aria-live="polite" className="space-y-2 rounded-md bg-field p-3"><div className="flex justify-between gap-2"><span>นำออก</span><strong className="tabular-nums">{payment ? direction === "to_kip" ? `${payment.baht.toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท` : formatKip(payment.kip) : "—"}</strong></div><div className="flex justify-between gap-2"><span>รับเข้า</span><strong className="tabular-nums">{payment ? direction === "to_kip" ? formatKip(payment.kip) : `${payment.baht.toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท` : "—"}</strong></div></div>
      <p className="text-pretty text-sm text-ink/65">ตรวจอนุมัติด้วยยอดบาทฝั่ง{direction === "to_kip" ? "จ่าย" : "รับ"}ครั้งเดียวตามค่าตั้งรับ–จ่ายทั่วไป</p>
      {error && <p role="alert" className="text-pretty text-sm text-clay">{error}</p>}
      <div className="flex justify-between gap-2"><button type="button" className={button} disabled={busy} onClick={onClose}>ยกเลิก</button><button type="submit" className={cn(button, "bg-commit text-white")} disabled={busy || !payment}>{busy ? "กำลังบันทึก..." : "ยืนยันแลกเงิน"}</button></div>
    </form>
  </ModalShell>;
}
