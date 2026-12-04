"use client";
import { usePurchaseCopy } from "@/lib/purchase-product-context";
import { useId, useRef, useState } from "react";
import { useRubberApprovalControls } from "@/hooks/useRubberApprovalControls";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import type { RubberApprovalControls, RubberControlKind } from "@/lib/rubber-bills/approval-controls";

export function RubberApprovalControlFields({ ownerId, canEdit }: { ownerId: string; canEdit: boolean }) {
  const online = useOnlineStatus();
  const controls = useRubberApprovalControls(ownerId, online);
  const data = online && !controls.error ? controls.data : undefined;
  if (!online) return <p role="status" className="mt-4 text-pretty text-sm text-ink/60">เชื่อมต่ออินเทอร์เน็ตเพื่ออ่านกติกาปัจจุบัน</p>;
  if (!data) return <div className="mt-4" role={controls.error ? "alert" : "status"}><p className="text-pretty text-sm text-ink/60">{controls.error ? "โหลดกติกาไม่สำเร็จ" : "กำลังโหลดกติกา..."}</p>{controls.error && <button type="button" className="focus-ring mt-2 min-h-11 rounded-lg border px-3" onClick={() => void controls.refetch()}>ลองใหม่</button>}</div>;
  return <>{(["adminAllowance", "editWindowMinutes"] as const).map(kind => <ControlField key={`${ownerId}:${kind}`} kind={kind} data={data} canEdit={canEdit} busy={controls.isSaving} onSave={(value, expectedRevision) => controls.save({ kind, value, expectedRevision })} />)}</>;
}
function ControlField({ kind, data, canEdit, busy, onSave }: {
  kind: RubberControlKind; data: RubberApprovalControls; canEdit: boolean; busy: boolean;
  onSave: (value: number, expectedRevision: number) => Promise<unknown>;
}) {
  const copy = usePurchaseCopy();

  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const draftRevision = useRef<number | null>(null);
  const helpId = useId(), errorId = useId();
  const isTime = kind === "editWindowMinutes";
  const title = isTime ? "เวลาแก้ไขได้ (นาที)" : copy("ส่วนต่างอนุมัติบิลยางของ Admin");
  const current = data[kind];
  const value = draft ?? String(current);
  return <section className="mt-4 border-t border-black/10 pt-4">
    <h5 className="text-balance text-sm font-semibold text-ink">{title}</h5>
    <p className="mt-2 text-pretty text-sm text-ink/60">ค่าปัจจุบัน <strong className="tabular-nums text-ink">{isTime ? current : current.toFixed(2)} {isTime ? "นาที" : "บาท/กก."}</strong></p>
    {!isTime && <p className="mt-1 text-pretty text-sm text-ink/60">เพดานอนุมัติ Admin ปัจจุบัน <strong className="tabular-nums text-ink">{data.adminPriceCap.toFixed(2)} บาท/กก.</strong> = ราคากลาง {data.centralPrice.toFixed(2)} + ส่วนต่าง {data.adminAllowance.toFixed(2)}</p>}
    <p className="mt-2 text-pretty text-xs text-ink/60">ปรับกติกาล่าสุดโดย {data.updatedByName} · {formatBangkokDateTime(data.updatedAt)}</p>
    {canEdit ? <form className="mt-4 grid gap-3" onSubmit={async event => {
      event.preventDefault(); if (lock.current || busy) return;
      const normalized = value.trim(), number = Number(normalized);
      if (!(isTime ? /^\d+$/ : /^\d+(\.\d{1,2})?$/).test(normalized) || !Number.isFinite(number) || number < 0
          || number > (isTime ? 2147483647 : 9999999999.99)) { setError("ค่าต้องไม่ติดลบและอยู่ในขอบเขตที่รองรับ" ); return; }
      lock.current = true; setError(null); setSaved(false);
      try { await onSave(number, draftRevision.current ?? data.revision); setDraft(null); draftRevision.current = null; setSaved(true); }
      catch (caught) { setError(caught instanceof Error ? caught.message : "บันทึกไม่สำเร็จ กรุณาโหลดกติกาใหม่"); }
      finally { lock.current = false; }
    }}>
      <label className="grid gap-1.5 text-sm font-semibold text-ink">{title}{!isTime && " (บาท/กก.)"}
        <input aria-label={title} aria-describedby={error ? `${helpId} ${errorId}` : helpId} aria-invalid={error ? true : undefined} inputMode={isTime ? "numeric" : "decimal"} value={value} onChange={event => { if (draftRevision.current === null) draftRevision.current = data.revision; setDraft(event.target.value); setError(null); setSaved(false); }} disabled={busy} required className="focus-ring h-11 min-w-0 w-full rounded-lg border border-black/15 px-3 tabular-nums" />
      </label>
      <p id={helpId} className="text-pretty text-xs text-ink/60">{isTime ? "ใช้ค่าเดียวทุกสาขาและทุกกลุ่ม เริ่มต้น 30 นาที งานที่ระบบกลางรับแล้วคงกติกาเดิม" : "ใช้ค่าเดียวทุกกลุ่ม เริ่มต้น 0 บาท/กก. ตรวจราคาสูงสุดหลังปรับราคา เกินเพดานต้องให้ System Manager หรือ Super Admin อนุมัติ"}</p>
      {error && <p id={errorId} role="alert" className="text-pretty text-sm text-danger">{error}</p>}
      {draft !== null && <button type="button" disabled={busy} className="focus-ring min-h-11 text-sm font-semibold text-river" onClick={() => { setDraft(null); draftRevision.current = null; setError(null); setSaved(false); }}>ใช้ค่าปัจจุบัน</button>}
      <button type="submit" disabled={busy || Number(value) === current} className="focus-ring min-h-11 rounded-lg bg-commit px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{isTime ? "บันทึกเวลาแก้ไข" : "บันทึกส่วนต่างอนุมัติ"}</button>
      {saved && <p role="status" className="text-pretty text-sm text-leaf">บันทึกแล้ว</p>}
    </form> : <p className="mt-2 text-pretty text-xs text-ink/60">แก้ไขได้เฉพาะ Super Admin</p>}
  </section>;
}
