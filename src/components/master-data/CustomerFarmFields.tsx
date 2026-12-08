import { Home } from "lucide-react";
import type { CustomerFarm } from "@/types";
export function CustomerFarmFields({ farms, addFarmRow, removeFarmRow, updateFarmRow }: {
  farms: CustomerFarm[];
  addFarmRow: () => void;
  removeFarmRow: (id: string) => void;
  updateFarmRow: (id: string, patch: Partial<Omit<CustomerFarm, "id">>) => void;
}) {
  return (
    <div className="card border rounded-xl overflow-hidden shadow-sm bg-white">
      <div className="flex items-center justify-between border-b bg-mint/70 px-4 py-2.5">
        <span className="flex items-center gap-1 text-xs font-bold text-ink">
          <Home size={14} />
          ข้อมูลฟาร์ม / ที่อยู่ฟาร์ม / บัตรสมาชิก
        </span>
        <button
          type="button"
          onClick={addFarmRow}
          className="rounded bg-leaf px-2 py-0.5 text-xs font-bold text-white transition-all hover:bg-leaf/90 active:scale-95"
        >
          ➕ เพิ่มข้อมูลฟาร์ม
        </button>
      </div>
      <div className="space-y-4 p-3">
        {farms.map((f, idx) => (
          <fieldset key={f.id || idx} className="min-w-0 space-y-3 rounded-lg border border-black/10 p-3">
            <legend className="px-1 text-xs font-bold text-ink">ข้อมูลฟาร์มที่ {idx + 1}</legend>
            <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
              <span>ชื่อเจ้าของฟาร์ม</span>
              <input
                type="text"
                value={f.ownerName}
                onChange={(e) => updateFarmRow(f.id, { ownerName: e.target.value })}
                placeholder="ชื่อเจ้าของฟาร์ม"
                className="h-10 w-full rounded border px-2 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
              <span>ที่อยู่ฟาร์ม / ลานสาขา</span>
              <input
                type="text"
                value={f.address}
                onChange={(e) => updateFarmRow(f.id, { address: e.target.value })}
                placeholder="ที่อยู่/สาขา"
                className="h-10 w-full rounded border px-2 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
              <span>หมายเลขบัตรประชาชน (Card)</span>
              <input
                type="text"
                maxLength={13}
                value={f.cardNumber}
                onChange={(e) => updateFarmRow(f.id, { cardNumber: e.target.value.replace(/\D/g, "") })}
                placeholder="เลขบัตรประชาชน 13 หลัก"
                className="h-10 w-full rounded border px-2 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
              />
            </label>
            <div>
              <button
                type="button"
                onClick={() => removeFarmRow(f.id)}
                className="focus-ring h-10 px-3 rounded bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors"
              >
                ลบ
              </button>
            </div>
          </fieldset>
        ))}
        {farms.length === 0 && (
          <p className="py-4 text-center text-xs text-ink/50">ยังไม่มีข้อมูลฟาร์มยางพารา</p>
        )}
      </div>
    </div>
  );
}
