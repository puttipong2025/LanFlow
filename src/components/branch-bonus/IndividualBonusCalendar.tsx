import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import type { IndividualBonusContext, IndividualBonusInput } from "@/types/individual-bonus";
import { bonusNumber, secondaryButton } from "./bonus-display";

const months = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const weekdays = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"];
const attendanceLabels = { HALF_DAY: "มาครึ่งวัน", OFF: "หยุด", NO_DATA: "ไม่มีข้อมูล" };
const field = "focus-ring h-11 min-w-0 w-full rounded-lg border border-black/15 bg-white px-3 text-ink";
export function IndividualBonusCalendar({ context, input, month, location, setMonth, setLocation, change }: {
  context: IndividualBonusContext; input: IndividualBonusInput; month: string; location: string;
  setMonth: (value: string) => void; setLocation: (value: string) => void; change: (dates: string[], location: string) => void;
}) {
  const [year, monthNumber] = month.split("-").map(Number);
  const offset = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
  const available = context.calendar.filter(day => !day.bonusId);
  const selectedDates = new Set(input.days.map(day => day.date));
  const selectedCount = available.filter(day => selectedDates.has(day.date)).length;
  const allSelected = available.length > 0 && selectedCount === available.length;
  function moveMonth(delta: number) {
    const index = year * 12 + monthNumber - 1 + delta;
    setMonth(`${String(Math.floor(index / 12)).padStart(4, "0")}-${String(index % 12 + 1).padStart(2, "0")}`);
  }
  return <div className="space-y-4">
    <div className="space-y-4 rounded-xl border border-black/10 bg-white p-4">
      <label className="block space-y-1 text-sm font-semibold"><span className="block">กำหนดวันให้สาขา</span><select value={location} onChange={e => setLocation(e.target.value)} className={field}>
          <option value="">เลือกสาขา</option>{context.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3">
        <button type="button" className={cn(secondaryButton, "inline-flex items-center gap-1 px-2 text-sm sm:px-4")} disabled={month === "0001-01"} onClick={() => moveMonth(-1)}><ChevronLeft aria-hidden="true" size={16} />เดือนก่อนหน้า</button>
        <p aria-live="polite" className="order-first w-full text-center text-sm font-semibold tabular-nums sm:order-none sm:w-auto">{months[monthNumber - 1]} {year + 543}</p>
        <button type="button" className={cn(secondaryButton, "inline-flex items-center gap-1 px-2 text-sm sm:px-4")} disabled={month === "9999-12"} onClick={() => moveMonth(1)}>เดือนถัดไป<ChevronRight aria-hidden="true" size={16} /></button>
      </div>
    </div>
    <div className="space-y-2">
      <label className="flex min-h-11 items-center gap-3 rounded-lg border border-black/10 bg-white px-3 py-2 text-sm font-semibold">
        <input type="checkbox" className="focus-ring size-5 shrink-0 accent-leaf" aria-describedby="individual-month-selection-help"
          checked={allSelected} ref={node => { if (node) node.indeterminate = selectedCount > 0 && !allSelected; }} disabled={!available.length || (!location && !allSelected)}
          onChange={e => change(e.target.checked ? available.filter(day => !selectedDates.has(day.date)).map(day => day.date) : context.calendar.map(day => day.date), e.target.checked ? location : "")} />
        <span className="min-w-0 flex-1 text-pretty">เลือกทั้งหมด</span><span className="shrink-0 text-xs font-normal tabular-nums text-ink/65">{selectedCount}/{available.length} วัน</span>
      </label>
      <p id="individual-month-selection-help" className="text-pretty text-xs text-ink/65">วันที่เพิ่มใช้สาขาที่เลือก · เอาติ๊กออกเพื่อล้างเฉพาะเดือนนี้ · ข้ามวันที่ยืนยันโบนัสแล้ว</p>
      <p className="text-pretty text-sm text-ink/65">เลือกสาขาแล้วกดวันที่ต้องการ · หนึ่งวันเลือกได้หนึ่งสาขา · คิดน้ำหนักรับซื้อเต็มจำนวนของวันที่เลือก · ป้ายสถานะใช้ประกอบการเลือกวันเท่านั้น</p>
    </div>
    <div className="rounded-xl border border-black/10 bg-white p-2 sm:p-4" aria-label="วันที่คำนวณโบนัส">
      <div aria-hidden="true" className="mb-2 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-ink/60">{weekdays.map((d, i) => <span key={d} title={d} className="py-2"><span className="sm:hidden">{["จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส.", "อา."][i]}</span><span className="hidden sm:inline">{d}</span></span>)}</div>
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
      {Array.from({ length: offset }, (_, i) => <span key={`blank-${i}`} aria-hidden="true" />)}
      {context.calendar.map(day => {
        const selected = input.days.find(d => d.date === day.date);
        const branch = context.locations.find(l => l.id === selected?.locationId);
        const purchase = day.purchases?.find(p => p.locationId === (selected?.locationId || location));
        const attendance = day.attendanceStatus === "FULL" ? null : attendanceLabels[day.attendanceStatus ?? "NO_DATA"];
        return <button type="button" key={day.date} aria-pressed={!!selected} disabled={!!day.bonusId || !location}
          aria-label={`${day.date}${day.bonusId ? " ยืนยันโบนัสแล้ว" : branch ? ` ${branch.name}` : " ยังไม่เลือกสาขา"}`}
          aria-describedby={attendance ? `individual-attendance-${day.date}` : undefined}
          onClick={() => change([day.date], selected?.locationId === location ? "" : location)}
          className={cn("focus-ring min-h-20 min-w-0 rounded-lg border px-1 py-2 text-center text-sm disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-24 sm:p-2", selected ? "border-leaf bg-mint text-leaf" : "border-black/10 bg-white text-ink")}>
          <span className="block text-base font-semibold tabular-nums sm:text-lg">{Number(day.date.slice(-2))}</span>
          {attendance && <span id={`individual-attendance-${day.date}`} title={attendance} className={cn(
            "mx-auto my-1 block w-fit max-w-full rounded-md px-1 py-0.5 text-[10px] leading-tight",
            day.attendanceStatus === "HALF_DAY" ? "bg-amber/15 text-amber" : day.attendanceStatus === "OFF" ? "bg-clay/10 text-clay" : "bg-gray-100 text-gray-600",
          )}>{attendance}</span>}
          <span className="block truncate text-xs">{day.bonusId ? "ยืนยันแล้ว" : branch?.name ?? "—"}</span>
          <span className="block truncate text-xs tabular-nums" title={`${bonusNumber(purchase?.weight ?? 0)} กิโลกรัม`}>{bonusNumber(purchase?.weight ?? 0, 0)} กก.</span>
          {!!purchase?.pendingWeight && <span className="block text-xs">รอผล</span>}
        </button>;
      })}
      </div>
    </div>
    <div aria-live="polite" className="space-y-1 text-sm">{input.branches.map(b => <p key={b.locationId} className="text-pretty">{context.locations.find(l => l.id === b.locationId)?.name} · <span className="tabular-nums">{input.days.filter(d => d.locationId === b.locationId).length}</span> วัน{input.days.some(d => !d.date.startsWith(month) && d.locationId === b.locationId) && " (รวมวันที่เลือกเดือนอื่น)"}</p>)}</div>
  </div>;
}
