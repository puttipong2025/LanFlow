"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { assertApiResponse } from "@/lib/auth-fetch";
import { usePurchaseFetch, usePurchaseProduct, usePurchaseCopy } from "@/lib/purchase-product-context";
import { isPurchaseHistory, type PurchaseHistoryRow } from "@/lib/rubber-bills/purchase-history";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { formatNumber } from "@/lib/format";
import { isJsonObject } from "@/lib/validation/primitives";
import { approvalReadSignal } from "@/lib/rubber-bills/approval";

const button = "focus-ring min-h-11 rounded-lg border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
const text = (v: unknown) => typeof v === "string" ? v : "—";
function amount(v: unknown) { return typeof v === "number" && Number.isFinite(v) ? formatNumber(v) : "—"; }
export function PurchaseApprovalSummary({ value }: { value: Record<string, unknown> }) {
  const copy = usePurchaseCopy();
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-black/10 pt-3 sm:grid-cols-3">
    {[["น้ำหนักสุทธิ", value.netWeight, "กก."], ["ราคาเฉลี่ย", value.averagePrice, "บาท/กก."],
      [copy("มูลค่ายาง"), value.netRubberValue, "บาท"], ["ยอดหัก", value.deductionTotal, "บาท"],
      ["ยอดสุทธิ", value.netTotal, "บาท"]].map(([label, number, unit]) => <div key={String(label)}>
        <dt className="text-xs text-ink/60">{String(label)}</dt><dd className="mt-1 break-words font-semibold tabular-nums text-ink">{amount(number)} {String(unit)}</dd>
      </div>)}
  </dl>;
}
function HistoryCard({ row }: { row: PurchaseHistoryRow }) {
  const [expanded, setExpanded] = useState(false);
  const fetcher = usePurchaseFetch(), product = usePurchaseProduct();
  const detail = useQuery({ queryKey: ["purchaseApprovalHistoryDetail", row.id, product], enabled: expanded,
    queryFn: async ({ signal }) => {
      const response = await fetcher(`/api/lanflow/rubber-bills/history?id=${row.id}`, { signal: approvalReadSignal(signal), cache: "no-store" });
      await assertApiResponse(response);
      const data: unknown = await response.json();
      if (!isPurchaseHistory(data, product, row.locationId, row.id) || data.rows.length !== 1) throw new Error("รายละเอียดหมดอายุหรือไม่มีสิทธิ์เข้าถึง");
      return data.rows[0].snapshot;
    }, retry: false, gcTime: 0, staleTime: 0 });
  const value = row.snapshot;
  return <article className="rounded-lg border border-black/10 bg-field/20 p-4 text-sm">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <span className={row.status === "approved" ? "font-bold text-leaf" : "font-bold text-danger"}>{row.status === "approved" ? "อนุมัติแล้ว" : "ปฏิเสธแล้ว"}</span>
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">{row.operation === "create" ? "สร้างบิล" : "แก้ไขบิล"}</span>
    </div>
    <div className="space-y-2"><p className="font-semibold">{row.locationName} · {row.requester}</p>
      <p className="text-ink/55">{formatBangkokDateTime(row.requestedAt)}</p>
      <p className="font-semibold">{text(value.customerName)}</p><p className="text-xs text-ink/60">{text(value.billDate)} · ประเภทบิล {text(value.billType)}</p>
      <PurchaseApprovalSummary value={value} />
      {value.incomplete === true && <p className="text-amber-800">รายละเอียดคำขอเดิมไม่ครบ</p>}
      <p className="border-t border-black/10 pt-3 text-ink/60">พิจารณาโดย {row.decider || "—"} · {formatBangkokDateTime(row.decidedAt)}</p>
      <button className={button} type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>ดูรายละเอียดรายการชั่ง</button>
      {expanded && (detail.isFetching ? <p role="status">กำลังโหลดรายละเอียด...</p> : detail.isError ? <div role="alert">{detail.error.message} <button className={button} onClick={() => void detail.refetch()}>ลองใหม่</button></div>
        : <ul className="space-y-2">{Array.isArray(detail.data?.items) && detail.data.items.filter(isJsonObject).map((item: Record<string, unknown>, index: number) => <li key={index} className="rounded-md bg-white p-2">
          {text(item.title)} · น้ำหนัก {amount(item.netWeight)} กก. · ราคา {amount(item.unitPrice)} · จำนวนเงิน {amount(item.totalAmount)}
        </li>)}</ul>)}
    </div>
  </article>;
}
export function PurchaseApprovalHistory({ owner, locationId, scope, online }: { owner: string; locationId: string; scope: string[]; online: boolean }) {
  const fetcher = usePurchaseFetch(), product = usePurchaseProduct();
  const [cursors, setCursors] = useState<Array<{ at: string; id: string }>>([]);
  const cursor = cursors.at(-1);
  const query = useQuery({ queryKey: ["purchaseApprovalHistory", owner, product, locationId, scope, cursor], enabled: online,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (locationId !== "all") params.set("locationId", locationId);
      if (cursor) { params.set("before", cursor.at); params.set("beforeId", cursor.id); }
      const response = await fetcher(`/api/lanflow/rubber-bills/history?${params}`, { signal: approvalReadSignal(signal), cache: "no-store" });
      await assertApiResponse(response);
      const data: unknown = await response.json();
      if (!isPurchaseHistory(data, product, locationId === "all" ? null : locationId, null, cursor)
        || data.rows.some(row => !scope.includes(row.locationId))) throw new Error("ข้อมูลประวัติไม่ตรงกับขอบเขตสาขา");
      return data;
    }, retry: false, staleTime: 0, gcTime: 0, refetchInterval: 15000 });
  const data = online && !query.isError ? query.data : undefined;
  const rows = data?.rows.slice(0, 30) ?? [];
  return <div className="space-y-3">
    {!online ? <p role="status">เชื่อมต่ออินเทอร์เน็ตเพื่อดูประวัติ</p> : query.isPending ? <p role="status">กำลังโหลดประวัติ...</p>
      : query.isError ? <p role="alert">{query.error.message}</p> : <>
        <p className="text-sm text-ink/60">เก็บย้อนหลัง {data?.retentionDays} วัน ตามการตั้งค่าระบบ</p>
        {!rows.length && <p role="status">ไม่มีประวัติในช่วงเก็บข้อมูล</p>}
        {rows.map(row => <HistoryCard key={row.id} row={row} />)}
      </>}
    <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!online || query.isFetching} onClick={() => void query.refetch()}>อัปเดต</button>
      <button type="button" className={button} disabled={!cursors.length || query.isFetching} onClick={() => setCursors(v => v.slice(0,-1))}>ก่อนหน้า</button>
      <button type="button" className={button} disabled={!data || data.rows.length <= 30} onClick={() => { const last = rows.at(-1); if (last) setCursors(v => [...v,{ at: last.decidedAt, id: last.id }]); }}>ถัดไป</button></div>
  </div>;
}
