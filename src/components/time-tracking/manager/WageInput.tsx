import { useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { parseDailyWageInput } from "@/lib/time-tracking/wage";

export type WageEditor = { userId: string; employeeName: string; monthly: boolean; amount: number };

export function WageInput({ employee, onClose, onPreview, online }: {
  employee: WageEditor;
  onClose: () => void;
  onPreview: (value: string, monthly: boolean) => void;
  online: boolean;
}) {
  const [monthly, setMonthly] = useState(employee.monthly);
  const [amount, setAmount] = useState(String(employee.amount));
  const unit = monthly ? "เหมาจ่ายรายเดือน" : "รายวัน";
  const parsed = parseDailyWageInput(amount);
  const valid = parsed !== null && (!monthly || /^\d+(?:\.\d{1,2})?$/.test(amount));

  return <ModalShell title={`แก้ไขค่าแรง${unit}`} subtitle={employee.employeeName}
    nativeModal renderInPortal closeOnEscape size="compact" onClose={onClose}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (valid && online) onPreview(amount, monthly);
    }}>
      <label className="block text-sm font-semibold">ประเภทค่าแรง
        <select className="focus-ring mt-1 min-h-11 w-full rounded-lg border border-ink/20 bg-white px-3"
          value={monthly ? "month" : "day"} onChange={event => {
            const next = event.target.value === "month";
            setMonthly(next);
            setAmount(next === employee.monthly ? String(employee.amount) : "");
          }}>
          <option value="day">รายวัน</option>
          <option value="month">เหมาจ่ายรายเดือน</option>
        </select>
      </label>
      <label className="block text-sm font-semibold">ค่าแรง{unit} (บาท)
        <input required type="number" min="0" max="1000000000" step={monthly ? "0.01" : "0.0001"}
          inputMode="decimal" className="focus-ring mt-1 min-h-11 w-full rounded-lg border border-ink/20 px-3 text-base tabular-nums"
          value={amount} onChange={event => setAmount(event.target.value)} />
      </label>
      {monthly && <p className="text-sm text-ink/75">คิดตามวันทำงานเทียบกับจำนวนวันในแต่ละเดือน ทำงานครบเดือนจะได้เต็มจำนวนก่อนหักหนี้และเงินเบิก</p>}
      {!valid && amount && <p role="alert" className="text-sm text-clay">กรอกยอด 0 ถึง 1,000,000,000 บาท ทศนิยมไม่เกิน {monthly ? 2 : 4} ตำแหน่ง</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="focus-ring min-h-11 rounded-lg px-4" onClick={onClose}>ยกเลิก</button>
        <button className="focus-ring min-h-11 rounded-lg bg-leaf px-5 font-semibold text-white disabled:opacity-50" disabled={!online || !valid}>ยืนยัน</button>
      </div>
    </form>
  </ModalShell>;
}
