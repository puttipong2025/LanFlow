"use client";
import { useMasterLifetime } from "@/hooks/useMasterLifetime";
import { useState } from "react";
import { toast } from "sonner";
import type { Customer, TransportStaff } from "@/types";
import type { MasterKind } from "@/lib/master-data";
import { ModalShell } from "@/components/shared/ModalShell";
import { useMoveMasterData, type MasterMove } from "@/hooks/useMoveMasterData";
import { useMasterSubmission } from "@/hooks/useMasterSubmission";

export function MasterMoveDialog({ kind, row, online, onClose }: {
  kind: MasterKind; row: Customer | TransportStaff; online: boolean; onClose: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [paymentClass, setPaymentClass] = useState("");
  const [fsc, setFsc] = useState("no");
  const alive = useMasterLifetime();
  const move = useMoveMasterData();
  const submission = useMasterSubmission<MasterMove>(async (payload) => {
    const result = await move.mutateAsync(payload);
    if (!alive.current) return;
    toast.success(`ย้ายสำเร็จ รหัสสมาชิกใหม่ ${result.memberId}`);
    onClose();
  });
  return <ModalShell role="alertdialog" title="ยืนยันย้ายประเภทรายชื่อ" nativeModal closeOnEscape
    closeDisabled={submission.locked} onClose={onClose} size="compact">
    <form className="space-y-4" aria-busy={submission.busy} onSubmit={(event) => {
      event.preventDefault();
      if (!online) return;
      void submission.submit({ sourceType: kind, sourceId: row.id, revisionNo: row.revisionNo ?? 0,
        requestId, ...(kind === "transport" ? { class: paymentClass, fscStatus: fsc } : {}) });
    }}>
      <p className="text-pretty text-sm">ย้าย “{row.mainName}” ไป{kind === "customer" ? "ขนส่งและพนักงาน" : "ลูกค้า"} โดยเก็บชื่อ เบอร์โทร บัญชีธนาคาร และสาขาเดิม พร้อมออกรหัสสมาชิกใหม่</p>
      <p className="text-pretty rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        {kind === "customer" ? "ข้อมูลสวน/ฟาร์ม FSC ประเภทจ่าย และวันเริ่มสะสมแต้มจะถูกลบ" : "ทะเบียนรถจะถูกลบ สวน/ฟาร์มเริ่มว่างและเริ่มสะสมแต้มวันที่ย้ายสำเร็จ"}
        {" "}ข้อมูลที่ลบจะไม่กลับมาเมื่อย้ายย้อนกลับ
      </p>
      {submission.error && <p role="alert" className="text-pretty text-sm text-rose-800">{submission.error}</p>}
      {kind === "transport" && <fieldset disabled={submission.locked} className="space-y-3">
        <label className="grid gap-1 text-sm">ประเภทการจ่ายเงิน<select aria-label="ประเภทการจ่ายเงิน" required value={paymentClass} onChange={e => setPaymentClass(e.target.value)} className="focus-ring h-10 rounded-md border px-3">
          <option value="">กรุณาเลือก</option><option>สาขานี้จ่าย</option><option>สาขาใหญ่จ่าย</option>
        </select></label>
        <label className="grid gap-1 text-sm">FSC<select aria-label="FSC" value={fsc} onChange={e => setFsc(e.target.value)} className="focus-ring h-10 rounded-md border px-3"><option value="no">ไม่เป็น</option><option value="yes">เป็น</option></select></label>
      </fieldset>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={submission.locked} className="focus-ring h-10 rounded-md border px-3 disabled:opacity-50">ยกเลิก</button>
        <button type="submit" disabled={!online || submission.busy} className="focus-ring h-10 rounded-md bg-commit px-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{submission.busy ? "กำลังย้าย…" : submission.uncertain ? "ตรวจผลอีกครั้ง" : "ยืนยันย้าย"}</button>
      </div>
    </form>
  </ModalShell>;
}
