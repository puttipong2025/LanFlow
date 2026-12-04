import { Field } from "@/components/shared/Field";
import type { IncomeExpense } from "@/types";

export function CashBillInformation({ billOption, transaction, initialLocalBillNo, nextNumber, date, onDate, requiresApproval }: {
  billOption: string; transaction: IncomeExpense | null; initialLocalBillNo: string; nextNumber: string;
  date: string; onDate: (date: string) => void; requiresApproval: boolean;
}) {
  return <section className="bg-slate-50 p-3 sm:p-4">
    <h3 className="mb-4 text-balance font-bold text-ink">ข้อมูลบิล</h3>
    <div className="grid gap-4 md:grid-cols-3">
      {billOption !== "บิลขาย" ? <Field label="เลขที่บิล" name="number" value={transaction?.serverBillNo ?? transaction?.localBillNo ?? "ออกเลขเมื่อบันทึก"} readOnly /> : <>
        <Field label="เลขบิลชั่วคราว" name="localBillNo" defaultValue={transaction?.localBillNo ?? initialLocalBillNo} required readOnly />
        <Field label="เลขที่" name="number" defaultValue={transaction?.number ?? nextNumber} required readOnly />
      </>}
      <Field label="วันที่" name="txDate" type="date" value={date} onChange={event => onDate(event.target.value)} required />
      {requiresApproval && <p role="status" className="text-pretty md:col-span-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">วันที่รายการไม่ใช่วันปัจจุบัน — รายการนี้จะถูกส่งขออนุมัติ</p>}
    </div>
  </section>;
}
