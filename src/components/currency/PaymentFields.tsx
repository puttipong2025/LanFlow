import { useState } from "react";
import { cn } from "@/lib/cn";
import { CountryFlag } from "./CountryFlag";
import { billPayment, purchaseBillPayment, directPayment, formatKip, paymentReferenceBaht, type CurrencyMode, type CurrencyPayment, type KipSettings } from "@/lib/currency/payment";

function CurrencyFlags({ mode }: { mode: CurrencyMode }) {
  return <span aria-hidden="true" className="inline-flex items-center gap-1">{mode !== "kip" && <CountryFlag country="th" />}{mode !== "baht" && <CountryFlag country="la" />}</span>;
}
export function PaymentFields({ direction, settings, total, initial, onConfirm, onBack, busy = false, error, purchase = false }: {
  direction: "income" | "expense"; settings: KipSettings; total?: number; initial?: CurrencyPayment;
  onConfirm: (payment: CurrencyPayment) => void; onBack: () => void; busy?: boolean; error?: string | null;
  purchase?: boolean;
}) {
  const [mode, setMode] = useState<CurrencyMode | null>(null);
  const [baht, setBaht] = useState(initial ? String(initial.baht) : "");
  const [kip, setKip] = useState(initial ? String(initial.kip) : "");
  const rate = initial?.rate ?? settings.rate;
  const verb = direction === "income" ? "รับ" : "จ่าย";
  let payment: CurrencyPayment | undefined, inputError: string | undefined;
  if (mode) try {
    payment = total === undefined
      ? directPayment(mode, mode === "kip" ? 0 : baht === "" ? NaN : Number(baht), mode === "baht" ? 0 : kip === "" ? NaN : Number(kip), rate)
      : purchase ? purchaseBillPayment(mode, total, mode === "mixed" ? baht === "" ? NaN : Number(baht) : 0, rate, initial)
        : billPayment(mode, total, mode === "mixed" ? baht === "" ? NaN : Number(baht) : 0, rate);
    payment.rateRevision = initial?.rateRevision ?? settings.revision;
    if (total === undefined) paymentReferenceBaht(payment);
  } catch (reason) { payment = undefined; inputError = reason instanceof Error ? reason.message : "กรอกยอดเงินให้ถูกต้อง";
    if (purchase && inputError === "ยอดกีบหลังปัดต้องมากกว่า 0") inputError = mode === "mixed"
      ? "ยอดกีบหลังปัดเป็น 0 กรุณาลดยอดจ่ายบาทหรือเปลี่ยนวิธีจ่าย" : "ยอดกีบหลังปัดเป็น 0 กรุณาเปลี่ยนวิธีจ่าย";
  }
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-4 py-2 text-sm font-semibold disabled:opacity-50";
  return <div className="space-y-4" aria-busy={busy}>
    {total !== undefined && <div className="flex justify-between rounded-md bg-field p-3 text-sm"><span>ยอดบิล</span><strong className="tabular-nums">{total.toLocaleString("th-TH")} บาท</strong></div>}
    {!mode ? <div className="grid gap-2 sm:grid-cols-3">{(["baht", "mixed", "kip"] as const).map(value => <button key={value} type="button" disabled={busy || !rate}
      className={cn(button, "flex items-center justify-center gap-2 border-leaf text-leaf")} onClick={() => setMode(value)}>
      <CurrencyFlags mode={value} />{verb}{value === "baht" ? "บาท" : value === "mixed" ? "ผสม" : "กีบ"}</button>)}</div>
      : <>
        <div className="grid gap-4 sm:grid-cols-2">
          {(total === undefined ? mode !== "kip" : mode === "mixed") && <label className="text-sm font-semibold">ยอด{verb} (บาท)<input autoFocus type="number" min="0" step="0.01" inputMode="decimal" value={baht} disabled={busy} onChange={event => setBaht(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3 text-base tabular-nums" /></label>}
          {total === undefined && mode !== "baht" && <label className="text-sm font-semibold">ยอด{verb} (กีบ)<input autoFocus={mode === "kip"} type="number" min="0" step="1" inputMode="numeric" value={kip} disabled={busy} onChange={event => setKip(event.target.value)} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3 text-base tabular-nums" /></label>}
        </div>
        {mode !== "baht" && <p className="text-pretty text-sm tabular-nums text-ink/65">อัตราประจำรายการ · 1 บาท = {rate.toLocaleString("th-TH")} กีบ</p>}
        <section aria-live="polite" className="space-y-2 rounded-md border border-mint p-3"><h3 className="text-balance text-sm font-semibold">{verb}จริง</h3>
          {mode !== "kip" && <div className="flex justify-between gap-2"><span>บาท</span><strong className="tabular-nums">{payment ? payment.baht.toLocaleString("th-TH", { minimumFractionDigits: 2 }) + " บาท" : "—"}</strong></div>}
          {mode !== "baht" && <div className="flex justify-between gap-2"><span>กีบ</span><strong className="tabular-nums">{payment ? formatKip(payment.kip) : "—"}</strong></div>}
        </section>
        {payment && total !== undefined && mode !== "baht" && <details className="text-sm text-ink/65"><summary>รายละเอียดการแปลงและปัดเศษ</summary><p className="text-pretty tabular-nums">ก่อนปัด {payment.kipBeforeRounding.toLocaleString("th-TH")} กีบ · ส่วนต่าง {payment.roundingDifference.toLocaleString("th-TH")} กีบ</p></details>}
        {inputError && (mode === "kip" || baht !== "" || kip !== "") && <p role="alert" className="text-pretty text-sm text-clay">{inputError}</p>}
      </>}
    {!rate && <p role="alert" className="text-pretty text-sm text-clay">ผู้จัดการต้องกำหนดอัตราสาขาก่อนใช้งาน</p>}
    {error && <p role="alert" className="text-pretty text-sm text-clay">{error}</p>}
    <div className="flex justify-between gap-2 border-t border-mint pt-3"><button type="button" disabled={busy} className={button} onClick={() => mode ? setMode(null) : onBack()}>ย้อนกลับ</button>
      {mode && <button type="button" className={cn(button, "bg-commit text-white")} disabled={busy || !payment} onClick={() => { if (payment) onConfirm(payment); }}>{busy ? "กำลังบันทึก..." : `ยืนยัน${verb}`}</button>}</div>
  </div>;
}
