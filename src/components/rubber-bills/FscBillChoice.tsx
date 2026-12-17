"use client";
import { useState } from "react";
import { Smartphone, ReceiptText } from "lucide-react";
import { ModalShell } from "@/components/shared/ModalShell";
import { cn } from "@/lib/cn";

export function FscBillChoice({ editing, price, branch, onClose, onChoose, ready, policyError, onRetry }: {
  editing: boolean; price: number; branch: string; onClose: () => void; ready: boolean;
  onChoose: (fsc: boolean, documents: number[]) => void;
  policyError?: boolean; onRetry?: () => void;
}) {
  const [documents, setDocuments] = useState<number[]>([]);
  const positions = ["-51.2px -276px", "-304.8px -276px", "-55.2px -358.4px", "-307.2px -359.2px"];
  const button = "focus-ring min-h-11 w-full rounded-md bg-leaf px-3 py-2 font-semibold text-white disabled:opacity-40";
  return <ModalShell nativeModal closeOnEscape size="normal" title="เลือกประเภทบิลยาง" subtitle={branch} onClose={onClose}>
    <div className="grid grid-cols-2 gap-3">
      <section className="flex flex-col gap-3 rounded-lg border border-black/10 p-3">
        <h3 className="text-balance text-lg font-bold">บิลปกติ</h3>
        <ReceiptText aria-hidden="true" className="mx-auto size-16 text-leaf" />
        <p className="flex-1 text-pretty text-sm text-ink/70">ใช้ข้อมูลและราคาตามกติกาเดิม</p>
        <button type="button" className={button} onClick={() => onChoose(false, [])}>{editing ? "แก้บิลปกติ" : "สร้างบิลปกติ"}</button>
      </section>
      <section className="space-y-3 rounded-lg border border-leaf p-3">
        <h3 className="text-balance text-lg font-bold">บิล FSC</h3>
        <p className="text-pretty text-xs">ลูกค้าใหม่และสมาชิกเก่า เลือกเอกสาร 2 ข้อขึ้นไป</p>
        <div className="grid grid-cols-2 gap-2">{["บัตรประชาชน+เบอร์โทร", "สมุดเกษตรกร", "สิทธิ์ที่ดิน", "พิกัดแปลง"].map((label, i) => <label key={label} className={cn("flex cursor-pointer flex-col items-center gap-1 rounded-md border p-2 text-center text-xs", documents.includes(i + 1) && "border-leaf bg-leaf/10")}>
          <span className="flex items-center"><span aria-hidden="true" className="inline-block size-16 rounded-md" style={{ backgroundImage: "url(/fsc/documents.jpg)", backgroundSize: "560.64px 747.52px", backgroundPosition: positions[i] }} />{i === 0 && <Smartphone aria-hidden="true" className="size-4" />}</span><span className="whitespace-nowrap">{label}</span><input type="checkbox" checked={documents.includes(i + 1)} onChange={e => setDocuments(e.target.checked ? [...documents, i + 1].sort() : documents.filter(n => n !== i + 1))} aria-label={label} className="size-4 accent-leaf" />
        </label>)}</div>
        <p className="text-pretty text-sm font-semibold">ยาง 6 มีดขึ้นไป</p>
        <p className="text-pretty text-xs">ซื้อได้สูงสุดของกลุ่ม + FSC</p><p className="text-xl font-bold tabular-nums">{price.toFixed(2)} บาท/กก.</p>
        <p role="status" className="text-xs">เลือกแล้ว {documents.length}/4 ข้อ</p>
        {policyError && <div role="alert" className="text-pretty text-sm text-clay">โหลดราคาไม่สำเร็จ <button type="button" onClick={onRetry} className="focus-ring min-h-11 underline">ลองอีกครั้ง</button></div>}
        <button type="button" className={button} disabled={!ready || documents.length < 2 || price <= 0} onClick={() => onChoose(true, documents)}>{ready ? "เปิดบิล FSC" : "กำลังโหลดราคา..."}</button>
      </section>
    </div>
  </ModalShell>;
}
