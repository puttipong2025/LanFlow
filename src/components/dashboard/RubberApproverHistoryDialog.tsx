"use client";
import { cn } from "@/lib/cn";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { HistoryPagination } from "./HistoryPagination";
import { OperatorHistoryFilters } from "./OperatorHistoryFilters";
import { ApprovalOperationBadge } from "@/components/income-expense/ApprovalOperationBadge";
import { useRubberApproverHistory, type ApproverFilters } from "@/hooks/useRubberApproverHistory";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
const Retention = dynamic(() => import("@/components/admin/HistoryRetentionSettings").then(m => m.HistoryRetentionSettings), { ssr: false });
const INITIAL: ApproverFilters = { actor: "", locationId: "", date: "", action: "all", search: "", page: 1 };
const button = "focus-ring min-h-11 rounded-lg border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
const labels = { all: "ทั้งหมด", create: "สร้าง", update: "แก้ไข", delete: "ลบ" };
export default function RubberApproverHistoryDialog({ ownerScope, online, onClose, returnFocusElement, navigation }: {
  ownerScope: string; online: boolean; onClose: () => void; returnFocusElement: HTMLElement | null; navigation: ReactNode;
}) {
  const [filters, setFilters] = useState(INITIAL);
  const [search, setSearch] = useState("");
  const [retentionOpen, setRetentionOpen] = useState(false);
  const query = useRubberApproverHistory(ownerScope, online && !retentionOpen, filters);
  const data = online && !query.isError && !query.isFetching ? query.data : undefined;
  const change = (patch: Partial<ApproverFilters>) => setFilters(current => ({ ...current, page: 1, ...patch }));
  return <ModalShell title="ตรวจประวัติ" subtitle="ประวัติผู้อนุมัติบิลยาง เฉพาะสาขาที่คุณมีสิทธิ์เข้าถึง" size="wide" nativeModal renderInPortal closeOnEscape returnFocusElement={returnFocusElement} onClose={onClose}>
    <div className="space-y-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      {navigation}
      {!online ? <p role="status" className="text-pretty text-sm text-ink/60">เชื่อมต่ออินเทอร์เน็ตเพื่อดูประวัติ</p> : retentionOpen ? <>
        <button type="button" className={button} onClick={() => { setRetentionOpen(false); void query.refetch(); }}>← กลับประวัติผู้อนุมัติ</button><Retention />
      </> : <>
        {data && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-mint bg-field p-4 text-sm">
          <div><p className="text-pretty font-semibold text-leaf">เก็บประวัติย้อนหลัง {data.retentionDays} วัน · {data.availableFrom} – {data.availableTo}</p><p className="mt-1 text-pretty text-xs text-ink/60">ยอดนับเฉพาะการอนุมัติสำเร็จที่ยังอยู่ในช่วงเก็บประวัติ</p></div>
          <button type="button" className="focus-ring min-h-11 px-2 text-sm font-semibold text-leaf underline underline-offset-4" onClick={() => setRetentionOpen(true)}>ดูการเก็บประวัติ →</button>
        </div>}
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); change({ search: search.trim(), actor: "", action: "all" }); }}>
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-semibold text-ink/70">ค้นหาผู้อนุมัติ<input aria-label="ค้นหาผู้อนุมัติ" value={search} maxLength={100} onChange={e => setSearch(e.target.value)} placeholder="ชื่อผู้อนุมัติหรือบัญชี" className="focus-ring min-h-11 rounded-lg border border-black/15 px-3" /></label>
          <button type="submit" className={cn(button, "bg-commit text-white")}>ค้นหา</button>
          <label className="grid gap-1.5 text-sm font-semibold text-ink/70">สาขา<select aria-label="สาขาประวัติอนุมัติ" value={filters.locationId} disabled={!data} onChange={e => change({ locationId: e.target.value })} className="focus-ring min-h-11 rounded-lg border border-black/15 bg-white px-3"><option value="">ทุกสาขา</option>{data?.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm font-semibold text-ink/70">วันที่อนุมัติ<input type="date" aria-label="วันที่อนุมัติ" value={filters.date} min={data?.availableFrom} max={data?.availableTo} disabled={!data} onChange={e => change({ date: e.target.value })} className="focus-ring min-h-11 rounded-lg border border-black/15 px-3" /></label>
          <button type="button" className={button} disabled={query.isFetching} onClick={() => void query.refetch()}>อัปเดต</button>
          {(filters.date || filters.search || filters.locationId) && <button type="button" className={button} onClick={() => { setFilters(INITIAL); setSearch(""); }}>ล้างตัวกรอง</button>}
        </form>
        {query.isFetching && <div role="status" className="space-y-2"><p className="text-pretty text-sm text-ink/60">กำลังโหลดประวัติ...</p><div className="h-12 rounded-lg bg-field" /><div className="h-24 rounded-lg bg-field" /></div>}
        {query.isError && <div role="alert"><p className="text-pretty text-sm text-danger">{query.error.message}</p><button type="button" className={button} onClick={() => void query.refetch()}>ลองใหม่</button></div>}
        {filters.actor && <button type="button" className="focus-ring min-h-11 text-sm font-semibold text-leaf" onClick={() => change({ actor: "", action: "all" })}>← กลับหน้าสรุปผู้อนุมัติ</button>}
        {data && <>
          {filters.actor && <div className="space-y-3"><h3 className="text-balance font-bold">{data.actor?.name ?? "ไม่พบผู้อนุมัติในขอบเขตที่เลือก"}</h3><p className="text-pretty text-xs text-ink/60">รายการย่อยแสดงชื่อ ณ ตอนอนุมัติ · บัญชี {filters.actor}</p>
            <OperatorHistoryFilters label="ประเภทการอนุมัติ" allKey="all" selected={filters.action} onSelect={action => change({ action })} options={Object.entries(labels).map(([key, name]) => ({ key, name, count: data.actor ? key === "all" ? data.actor.total : data.actor[key as "create" | "update" | "delete"] : 0 }))} />
          </div>}
          <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
            <caption className="sr-only">{filters.actor ? "รายการอนุมัติสำเร็จ" : "สรุปผู้อนุมัติคนละหนึ่งแถว เรียงจำนวนรวมจากมากไปน้อย"}</caption>
            <thead className="border-y border-black/10 bg-field/60 text-ink/60"><tr>{filters.actor ? ["วันเวลาอนุมัติ", "สาขา", "ประเภท", "เลขบิล", "ชื่อ ณ ตอนอนุมัติ"].map(label => <th key={label} scope="col" className="px-3 py-3">{label}</th>) : <><th scope="col" className="px-3 py-3">ผู้อนุมัติ</th><th scope="col" aria-sort="descending" className="px-3 py-3 text-right">รวมอนุมัติ ↓</th>{["สร้าง", "แก้ไข", "ลบ", "อนุมัติล่าสุด", "รายการ"].map(label => <th key={label} scope="col" className="px-3 py-3">{label}</th>)}</>}</tr></thead>
            <tbody>{filters.actor ? data.rows.map(r => <tr key={r.id} className="border-b border-black/5"><td className="px-3 py-3">{formatBangkokDateTime(r.approvedAt)}</td><td className="px-3 py-3">{r.locationName}</td><td className="px-3 py-3"><ApprovalOperationBadge operation={r.operation} /></td><td className="px-3 py-3 font-semibold">{r.billNo}</td><td className="px-3 py-3">{r.actorName}</td></tr>) : data.people.map(p => <tr key={p.id} className="border-b border-black/5"><td className="px-3 py-3"><p className="font-semibold">{p.name}</p><p className="mt-1 text-pretty text-xs text-ink/60">{p.id}</p></td><td className="px-3 py-3 text-right text-lg font-bold text-leaf">{p.total}</td><td className="px-3 py-3">{p.create}</td><td className="px-3 py-3">{p.update}</td><td className="px-3 py-3">{p.delete}</td><td className="px-3 py-3">{formatBangkokDateTime(p.latestAt)}</td><td className="px-3 py-3"><button type="button" className="focus-ring min-h-11 text-sm font-semibold text-leaf underline underline-offset-4" onClick={() => change({ actor: p.id, action: "all" })}>ดูรายการ →</button></td></tr>)}</tbody>
            {!filters.actor && <tfoot className="bg-field/40 font-semibold"><tr><th scope="row" className="px-3 py-3">รวมทั้งหมด · {data.totalPeople} คน</th><td className="px-3 py-3 text-right">{data.totals.all}</td><td className="px-3 py-3">{data.totals.create}</td><td className="px-3 py-3">{data.totals.update}</td><td className="px-3 py-3">{data.totals.delete}</td><td colSpan={2} className="px-3 py-3 text-xs text-ink/60">หน่วย: ครั้งที่อนุมัติสำเร็จ</td></tr></tfoot>}
          </table></div>
          {!(filters.actor ? data.rows.length : data.people.length) && <div role="status" className="py-4 text-center"><p className="text-pretty text-sm text-ink/60">ไม่มีการอนุมัติสำเร็จตรงกับตัวกรอง</p><button type="button" className={button} onClick={() => { setFilters(INITIAL); setSearch(""); }}>ดูทั้งหมดในช่วงเก็บประวัติ</button></div>}
          <p className="text-pretty text-xs text-ink/60">แสดงชื่อปัจจุบันในหน้าสรุป · รวมตามบัญชี · บิลเดียวอนุมัติหลายครั้ง นับแยกแต่ละครั้ง</p>
          <HistoryPagination page={filters.page} total={filters.actor ? data.totalRows : data.totalPeople} disabled={query.isFetching || !online} onPage={page => setFilters(current => ({ ...current, page }))} />
        </>}
      </>}
    </div>
  </ModalShell>;
}
