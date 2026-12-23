import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ModalShell } from "@/components/shared/ModalShell";
import { authFetch } from "@/lib/auth-fetch";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { formatPayrollCurrency as money } from "@/lib/time-tracking/format";
import { isExtraCreationReceipt, isExtraDeletionReceipt, isExtraReversalPreview } from "@/lib/time-tracking/extra-receipts";
import { isTimePayrollPaymentChangeReceipt, parseTimePayrollPayment, type PaymentAllocationInput } from "@/lib/time-tracking/payment-allocation";
import type { Location } from "@/types";
import { LazyPaymentAllocationModal } from "../LazyPaymentAllocationModal";

type Cash = { baht: number; kip: number } | null;
type Extra = {
  currency_payment?: Cash;
  id: string; approved_at: string; gross: number; deducted: number; net: number;
  expense_location_id?: string | null; payment_revision?: number; payment_channel?: string;
  payment_transfer_amount?: number; report_lock_no?: string | null;
};
type Detail = { items: Extra[]; version?: string; balance?: number };
type Undo = {
  currency?: Cash;
  paymentRevision: number; balanceVersion?: string;
  id: string; version: string; gross: number; restore: number; allocated: number;
  balance: number; after: number; net: number; location: string | null; transfer: number; channel: string;
};
type Draft = { requestId: string; version: string; balance: number; text: string };
type Props = {
  userId: string; employee: string; canManage: boolean; online: boolean; busy: boolean;
  locations: Location[]; primary?: string | null; detail?: Detail;
  refresh: (ids: Array<string | undefined | null>) => Promise<void>;
  setSaving: (busy: boolean) => void;
};

function payout(net: number, channel?: string, transfer = 0, cash?: Cash) {
  if (!net) return "ไม่มีเงินจ่ายออก";
  if (channel === "outside_system") return "จ่ายนอกระบบ";
  if (!channel) return "";
  if (cash) return [cash.baht > 0 && money(cash.baht), cash.kip > 0 && `${cash.kip.toLocaleString("th-TH")} กีบ`].filter(Boolean).join(" · ");
  return [transfer > 0 && `โอน ${money(transfer)}`, net > transfer && `เงินสด ${money(net - transfer)}`].filter(Boolean).join(" · ");
}

const secondary = "focus-ring rounded-lg border border-ink/20 px-3 py-2 text-sm font-semibold disabled:opacity-50";
const actionButton = "focus-ring rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50";
const primaryButton = actionButton + " bg-leaf";

function quote(draft: Draft) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(draft.text)) return null;
  const amount = Number(draft.text);
  if (!(amount > 0 && amount <= 1e9)) return null;
  const balance = Math.round(draft.balance * 100);
  const gross = Math.round(amount * 100);
  return { amount, deducted: Math.min(gross, balance) / 100, net: Math.max(0, gross - balance) / 100,
    remaining: Math.max(0, balance - gross) / 100 };
}

export function ExtraPay({ userId, employee, canManage, online, busy, locations, primary, detail, refresh, setSaving }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [payment, setPayment] = useState<"create" | Extra | null>(null);
  const [undo, setUndo] = useState<(Undo & { requestId: string }) | null>(null);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const result = draft && quote(draft);
  const disabled = busy || !online;
  const ready = detail?.version && typeof detail.balance === "number" && Number.isFinite(detail.balance);
  const items = detail?.items ?? [];
  const changing = payment && payment !== "create" ? payment : null;
  const current = changing ? items.find(item => item.id === changing.id) : null;
  const latest = items[0];
  const stale = (draft && (draft.version !== detail?.version || draft.balance !== detail?.balance))
    || (undo && (undo.id !== latest?.id || !!latest.report_lock_no
      || undo.paymentRevision !== latest.payment_revision || undo.balanceVersion !== detail?.version))
    || (changing && (!current || !!current.report_lock_no || current.payment_revision !== changing.payment_revision));

  function close() {
    setPayment(null);
    setDraft(null);
    setUndo(null);
    setError("");
  }

  useEffect(() => {
    if (!stale || busy) return;
    close();
    setError("ข้อมูลเงินพิเศษหรือยอดค้างเปลี่ยนแล้ว กรุณาตรวจข้อมูลล่าสุดก่อนทำรายการอีกครั้ง");
    trigger.current?.focus();
  }, [stale, busy]);

  async function run(operation: "create" | "preview_delete" | "delete" | "change", input: Record<string, unknown>, location?: string | null, previous?: string | null) {
    if (pending.current || disabled || !canManage || stale) return false;
    pending.current = true;
    setSaving(true);
    setError("");
    let message = "ยังยืนยันผลรายการไม่ได้ กรุณาตรวจข้อมูลล่าสุดหรือลองอีกครั้ง";
    try {
      const change = operation === "change";
      const response = await authFetch("/api/lanflow/time-tracking/admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change ? { action: "CHANGE_PAYMENT_ALLOCATION", payload: input }
          : { action: "EXTRA_PAY", payload: { user_id: userId, operation, ...input } }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        const detailMessage = typeof json?.error === "string" && json.error.trim() ? json.error : null;
        if (["EXTRA_STALE", "EXTRA_NOT_LATEST", "PAYMENT_REQUEST_CHANGED"].includes(json?.code)
          || response.status === 401 || response.status === 403) {
          close();
          await refresh([]);
          setError(detailMessage || "กรุณาตรวจสิทธิ์และข้อมูลล่าสุดก่อนทำรายการอีกครั้ง");
          trigger.current?.focus();
          return false;
        }
        message = detailMessage ?? message;
        throw new Error(message);
      }
      const receipt = json?.result;
      if (operation === "preview_delete") {
        if (!latest || !isExtraReversalPreview(receipt, latest.id)) throw new Error(message);
        setUndo({ ...receipt, balanceVersion: detail?.version, requestId: crypto.randomUUID() });
      } else {
        if (operation === "create" && (!result || !isExtraCreationReceipt(receipt, result.amount, result.net))) throw new Error(message);
        if (operation === "delete" && (!undo || !isExtraDeletionReceipt(receipt, undo.id) || receipt.after !== undo.after)) throw new Error(message);
        if (change) {
          const expected = parseTimePayrollPayment(input.payment);
          if (json?.success !== true || !expected || !isTimePayrollPaymentChangeReceipt(receipt, expected)) throw new Error(message);
        }
        close();
        toast.success(change ? "เปลี่ยนวิธีจ่ายแล้ว" : operation === "delete" ? "ลบเงินพิเศษแล้ว" : "อนุมัติเงินพิเศษแล้ว");
        await refresh([location, previous]);
      }
      return true;
    } catch {
      if (payment) throw new Error(message);
      setError(message);
      return false;
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  function create(value: PaymentAllocationInput | null, comment = "") {
    if (!draft || !result) return Promise.resolve(false);
    return run("create", { requestId: draft.requestId, version: draft.version, amount: result.amount,
      payment: value && { ...value, requestId: draft.requestId }, comment }, value?.expenseLocationId);
  }
  return <>
    {canManage && <button type="button" className={primaryButton} disabled={disabled || !ready}
      onClick={event => {
        if (!ready) return;
        trigger.current = event.currentTarget;
        setError("");
        setDraft({ requestId: crypto.randomUUID(), text: "", balance: detail.balance!, version: detail.version! });
      }}>เงินพิเศษ</button>}
    {canManage && !ready && <p className="basis-full text-sm text-clay">ยังไม่มียอดค้างล่าสุด กรุณาโหลดข้อมูลใหม่ก่อนเพิ่มเงินพิเศษ</p>}
    {error && !draft && !undo && <p role="alert" className="basis-full text-sm text-clay">{error}</p>}
    {!!items.length && <details className="min-w-0 basis-full rounded-xl border border-ink/10 bg-white p-4 text-sm" open>
      <summary className="focus-ring cursor-pointer font-semibold">ประวัติเงินพิเศษ ({items.length})</summary>
      <ul className="max-h-72 divide-y divide-ink/10 overflow-y-auto">
        {items.map((item, index) => {
          const locked = item.report_lock_no ? `ล็อกรายงาน ${item.report_lock_no}` : "";
          const reason = locked || (index ? "ต้องลบรายการใหม่กว่าก่อน" : "");
          return <li key={item.id} className="space-y-2 py-3">
            <p className="text-xs text-ink/70">{formatBangkokDateTime(item.approved_at)} · อนุมัติแล้ว</p>
            <p className="tabular-nums">เงินพิเศษ {money(item.gross)} · หักยอดค้าง {money(item.deducted)} · <strong>จ่ายสุทธิ {money(item.net)}</strong></p>
            {(canManage || item.net === 0) && <p>{payout(item.net, item.payment_channel, item.payment_transfer_amount, item.currency_payment)}</p>}
            {canManage && <div className="flex flex-wrap items-center gap-2">
              {item.net > 0 && <button className={secondary} disabled={disabled || !!locked}
                onClick={event => { trigger.current = event.currentTarget; setError(""); setPayment(item); }}>เปลี่ยนวิธีจ่าย</button>}
              <button className={secondary + " text-clay"} disabled={disabled || !!reason}
                onClick={event => {
                  trigger.current = event.currentTarget;
                  void run("preview_delete", { id: item.id });
                }}>ลบเงินพิเศษ</button>
              {reason && <span className="text-xs text-ink/70">{reason}</span>}
            </div>}
          </li>;
        })}
      </ul>
    </details>}
    {canManage && draft && !payment && <ModalShell title="เพิ่มเงินพิเศษ" subtitle={employee} nativeModal closeOnEscape
      size="compact" returnFocusElement={trigger.current} closeDisabled={busy} onClose={close}>
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (!result || disabled) return;
        if (result.net > 0) setPayment("create");
        else void create(null);
      }}>
        <label className="block font-semibold">เงินพิเศษ (บาท)
          <input className="focus-ring mt-2 min-h-11 w-full rounded-lg border border-ink/20 px-3 tabular-nums"
            value={draft.text} inputMode="decimal" disabled={busy} required
            onChange={event => { setError(""); setDraft({ ...draft, text: event.target.value }); }} />
        </label>
        <p className="text-sm">ยอดค้างที่หักได้ {money(draft.balance)}</p>
        <div aria-live="polite">
          {result ? <div className={`space-y-2 rounded-lg p-3 text-sm tabular-nums ${result.remaining ? "bg-orange-50 text-orange-900" : "bg-emerald-50 text-emerald-900"}`}>
            <p className="font-semibold">ประมาณการ · {draft.balance === 0 ? "จ่ายเต็มจำนวน" : result.remaining
              ? "หักได้บางส่วน" : result.net ? "หักครบและมีเงินจ่าย" : "หักครบพอดี"}</p>
            <p>หักยอดค้าง {money(result.deducted)} · คงค้าง {money(result.remaining)}</p>
            <p className="text-base font-bold">จ่ายสุทธิ {money(result.net)}</p>
            {!result.net && <p>ไม่มีเงินจ่ายออก จึงข้ามการเลือกวิธีจ่าย</p>}
          </div> : draft.text && <p className="text-sm text-clay">กรอกจำนวนมากกว่า 0 ถึง 1,000,000,000 บาท ทศนิยมไม่เกิน 2 ตำแหน่ง</p>}
        </div>
        {error && <p role="alert" className="text-clay">{error}</p>}
        <button className={primaryButton + " w-full"} disabled={disabled || !result}>
          {result?.net === 0 ? "ยืนยันและอนุมัติเงินพิเศษ" : "เลือกวิธีจ่าย"}</button>
      </form>
    </ModalShell>}
    {canManage && payment && <LazyPaymentAllocationModal locations={locations} primaryLocationId={changing?.expense_location_id ?? primary}
      paymentAmount={changing?.net ?? result!.net} amountLabel="เงินพิเศษสุทธิ" mode={changing ? "change" : "create"}
      returnFocusElement={trigger.current} expectedPaymentRevision={changing?.payment_revision}
      onClose={() => setPayment(null)} onSubmit={(value, comment) => changing
        ? run("change", { source_type: "transaction", source_id: changing.id, payment: value, admin_comment: comment },
          value.expenseLocationId, changing.expense_location_id) : create(value, comment)} />}
    {canManage && undo && <ModalShell title="ยืนยันลบเงินพิเศษล่าสุด" subtitle={employee} role="alertdialog"
      size="compact" nativeModal returnFocusElement={trigger.current} closeOnEscape closeDisabled={busy} onClose={close}>
      <div className="space-y-3 text-sm tabular-nums">
        <p>เงินพิเศษ {money(undo.gross)} · คืนยอดหัก {money(undo.restore)}</p>
        <p>ยอดค้างเดิม {money(undo.balance)} · จัดสรรจากค่าแรงเพิ่ม {money(undo.allocated)}</p>
        <p className="font-semibold">ยอดค้างหลังลบ {money(undo.after)}</p>
        <p>ย้อนรายการจ่าย {money(undo.net)} · {payout(undo.net, undo.channel, undo.transfer, undo.currency)}</p>
        {undo.location && <p>สาขา {locations.find(location => location.id === undo.location)?.name ?? "ตามวิธีจ่ายล่าสุด"}</p>}
        {undo.net > 0 && <p className="text-clay">การลบย้อนเฉพาะรายการในระบบ เงินที่จ่ายไปแล้วจะไม่ถูกเรียกคืนอัตโนมัติ</p>}
        {error && <p role="alert" className="text-clay">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className={secondary} disabled={busy} onClick={close}>ยกเลิก</button>
          <button className={actionButton + " bg-clay"} disabled={disabled}
            onClick={() => void run("delete", { id: undo.id, requestId: undo.requestId, version: undo.version }, undo.location)}>ยืนยันลบ</button>
        </div>
      </div>
    </ModalShell>}
  </>;
}
