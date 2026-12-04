import { useRef, useState } from "react";
import { toast } from "sonner";
import { PaymentFields } from "@/components/currency/PaymentFields";
import { ModalShell } from "@/components/shared/ModalShell";
import { SharePdfWaitingModal } from "@/components/shared/SharePdfWaitingModal";
import { generalReceiptBlockReason, renderGeneralReceiptHtml } from "@/lib/income-expense/receipt";
import { paymentReferenceBaht, currencyEffects, formatKip } from "@/lib/currency/payment";
import { useSharePdf } from "@/hooks/useSharePdf";
import { receiptPdfFilename } from "@/lib/rubber-bills/print-receipt";
import type { IncomeExpense, Location } from "@/types";

type Save = (transaction: IncomeExpense) => Promise<unknown>;
export function IncomePaymentDialog({ transaction, location, onClose, onSave }: {
  transaction: IncomeExpense; location: Location; onClose: () => void; onSave: Save;
}) {
  const flight = useRef(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  return <ModalShell nativeModal closeOnEscape closeDisabled={busy} title={`เลือกวิธี${transaction.type === "income" ? "รับ" : "จ่าย"}`} subtitle={transaction.title} size="compact" onClose={onClose}>
    <PaymentFields direction={transaction.type} settings={location.kipSettings!} initial={transaction.currencyPayment}
      total={transaction.billOption === "บิลขาย" ? transaction.cost : undefined} busy={busy} error={error} onBack={onClose}
      onConfirm={payment => { if (flight.current) return; flight.current = true; setBusy(true); setError(null);
        void onSave({ ...transaction, currencyPayment: payment, cost: transaction.billOption === "บิลขาย" ? transaction.cost : paymentReferenceBaht(payment) })
          .then(() => { toast.success("ส่งผลรับ–จ่ายแล้ว ระบบจะปรับยอดเมื่อยืนยันสำเร็จ"); onClose(); })
          .catch(reason => setError(reason instanceof Error ? reason.message : "บันทึกไม่สำเร็จ"))
          .finally(() => { flight.current = false; setBusy(false); }); }} />
  </ModalShell>;
}
export function IncomeCurrencyActions({ transaction, location, blockReason, onSave, loadDetails }: {
  transaction: IncomeExpense; location: Location; blockReason: string | null; onSave: Save;
  loadDetails: (transaction: IncomeExpense) => Promise<IncomeExpense>;
}) {
  const [editing, setEditing] = useState<IncomeExpense | null>(null), [loading, setLoading] = useState(false);
  const pdf = useSharePdf(), flight = useRef(false);
  if (transaction.relationSourceType || transaction.currencyPayment?.kind === "exchange") return null;
  const pdfReason = generalReceiptBlockReason(transaction);
  return <>
    {location.kipSettings?.visible && (transaction.billOption !== "บิลขาย" || transaction.cost > 0) && <button type="button" disabled={Boolean(blockReason) || loading} title={blockReason ?? undefined}
      className="focus-ring min-h-10 rounded-md bg-river px-3 text-sm font-semibold text-white disabled:opacity-40" onClick={() => {
        if (flight.current) return; flight.current = true; setLoading(true);
        void loadDetails(transaction).then(setEditing).catch(reason => toast.error(String(reason))).finally(() => { flight.current = false; setLoading(false); });
      }}>การ{transaction.type === "income" ? "รับ" : "จ่าย"}</button>}
    {transaction.billOption !== "บิลขาย" && (location.kipSettings?.visible || transaction.currencyPayment) && <button type="button" disabled={!!pdfReason || pdf.busy} title={pdfReason ?? undefined} className="focus-ring min-h-10 rounded-md bg-actionSecondary px-3 text-sm font-semibold text-white disabled:opacity-40" onClick={() => {
      void pdf.sharePdf(() => ({ html: renderGeneralReceiptHtml(transaction, location), filename: receiptPdfFilename("LanFlow-cash", transaction.serverBillNo!) })).catch(reason => toast.error(String(reason)));
    }}>PDF</button>}
    {editing && <IncomePaymentDialog transaction={editing} location={location} onClose={() => setEditing(null)} onSave={onSave} />}
    <SharePdfWaitingModal open={pdf.waiting} onCancel={pdf.cancel} />
  </>;
}
export function IncomeCurrencyAmount({ transaction }: { transaction: IncomeExpense }) {
  const effects = transaction.cashEffects ?? currencyEffects(transaction.type, transaction.cost, transaction.currencyPayment);
  return <div className="space-y-1 text-right tabular-nums">
    {effects.incomeBaht + effects.expenseBaht + effects.incomeKip + effects.expenseKip === 0 && <div>0.00 บาท</div>}
    {(effects.incomeBaht + effects.expenseBaht > 0) && <div>{(effects.incomeBaht || effects.expenseBaht).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท</div>}
    {(effects.incomeKip + effects.expenseKip > 0) && <div>{formatKip(effects.incomeKip || effects.expenseKip)}{transaction.currencyPayment?.kind === "exchange" ? effects.incomeKip ? " (รับ)" : " (จ่าย)" : ""}</div>}
  </div>;
}
