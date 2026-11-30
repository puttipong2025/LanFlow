import { cn } from "@/lib/cn";
import type { IndividualBonusContext, IndividualBonusInput } from "@/types/individual-bonus";
import { bonusNumber } from "./bonus-display";

const labels = { FULL: "เต็มวัน", HALF_DAY: "ครึ่งวัน", OFF: "หยุด", INACTIVE: "ไม่คิดค่าแรง", PENDING: "ยังไม่ถึงวันทำงาน" };
export function IndividualBonusCalendar({ context, input, month, location, setMonth, setLocation, change }: {
  context: IndividualBonusContext; input: IndividualBonusInput; month: string; location: string;
  setMonth: (value: string) => void; setLocation: (value: string) => void; change: (date: string, location: string) => void;
}) {
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="block text-sm font-semibold">เดือน<input type="month" value={month} onChange={e => setMonth(e.target.value)} className="focus-ring mt-1 block h-11 rounded-md border border-black/15 bg-white px-3" /></label>
      <label className="min-w-0 flex-1 text-sm font-semibold">กำหนดวันให้สาขา<select value={location} onChange={e => setLocation(e.target.value)} className="focus-ring mt-1 h-11 w-full rounded-md border border-black/15 bg-white px-3">
        <option value="">เลือกสาขา</option>{context.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select></label>
    </div>
    <p className="text-pretty text-sm text-ink/65">เลือกสาขาด้านบนแล้วกดวันที่ทำงาน · หนึ่งวันเลือกได้หนึ่งสาขา · ครึ่งวันคิดน้ำหนัก 50% · การเลือกนี้ไม่แก้ปฏิทินค่าแรง</p>
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-7" aria-label="วันทำงานสำหรับโบนัส">
      {context.calendar.map(day => {
        const selected = input.days.find(d => d.date === day.date);
        const branch = context.locations.find(l => l.id === selected?.locationId);
        const usable = day.status === "FULL" || day.status === "HALF_DAY";
        const purchase = day.purchases?.find(p => p.locationId === (selected?.locationId || location));
        return <button type="button" key={day.date} aria-pressed={!!selected} disabled={!usable || !!day.bonusId || !location}
          aria-label={`${day.date} ${labels[day.status]}${day.bonusId ? " ยืนยันโบนัสแล้ว" : branch ? ` ${branch.name}` : " ยังไม่เลือกสาขา"}`}
          onClick={() => change(day.date, selected?.locationId === location ? "" : location)}
          className={cn("focus-ring min-h-24 min-w-0 rounded-lg border p-2 text-center text-sm disabled:cursor-not-allowed disabled:opacity-60", selected ? "border-leaf bg-mint text-leaf" : "border-black/10 bg-white text-ink")}>
          <span className="block text-xs">{new Intl.DateTimeFormat("th-TH", { weekday: "short", timeZone: "Asia/Bangkok" }).format(new Date(`${day.date}T00:00:00+07:00`))}</span>
          <span className="block text-lg font-semibold tabular-nums">{day.date.slice(-2)}</span><span className="block text-xs">{labels[day.status]}</span>
          <span className="block break-words text-xs">{day.bonusId ? "ยืนยันแล้ว" : branch?.name ?? "—"}</span>
          {usable && <span className="block text-xs tabular-nums">{bonusNumber(purchase?.weight ?? 0)} กก.{!!purchase?.pendingWeight && " · รอผล"}</span>}
        </button>;
      })}
    </div>
    <div aria-live="polite" className="space-y-1 text-sm">{input.branches.map(b => <p key={b.locationId} className="text-pretty">{context.locations.find(l => l.id === b.locationId)?.name} · <span className="tabular-nums">{input.days.filter(d => d.locationId === b.locationId).length}</span> วัน{input.days.some(d => !d.date.startsWith(month) && d.locationId === b.locationId) && " (รวมวันที่เลือกเดือนอื่น)"}</p>)}</div>
  </div>;
}
