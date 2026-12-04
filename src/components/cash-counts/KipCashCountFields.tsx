import { useState } from "react";
import { InlineNumber } from "@/components/shared/InlineNumber";
import { KIP_DENOMINATIONS, formatKip } from "@/lib/currency/payment";
import type { CashCounts } from "@/types/cash-counts";

export function KipCashCountFields({ visible, system, values, onChange, disabled }: {
  visible: boolean; system: number; values: CashCounts; onChange: (key: string, value: number) => void; disabled: boolean;
}) {
  const [temporary, setTemporary] = useState(false);
  const show = visible || temporary;
  if (!show) return system !== 0 ? <button type="button" onClick={() => setTemporary(true)} className="focus-ring mt-4 min-h-11 rounded-md border border-river px-3 text-sm font-semibold text-river">เปิดนับกีบเฉพาะรอบนี้ · มีฐานกีบ {formatKip(system)}</button> : null;
  const total = KIP_DENOMINATIONS.reduce((sum, denomination) => sum + denomination * (values[`kip_${denomination}`] ?? 0), 0);
  return <section className="mt-4 space-y-3"><h3 className="text-balance font-semibold">นับธนบัตรกีบ</h3>
    <fieldset disabled={disabled} className="grid grid-cols-2 gap-3 sm:grid-cols-3">{KIP_DENOMINATIONS.map(denomination => <label key={denomination} className="rounded-md border border-black/10 bg-field p-3"><span className="text-sm font-semibold tabular-nums">{denomination.toLocaleString("th-TH")} กีบ</span><div className="mt-2"><InlineNumber readOnly={disabled} integerOnly value={values[`kip_${denomination}`] ?? 0} ariaLabel={`จำนวนธนบัตร ${denomination} กีบ`} onChange={value => onChange(`kip_${denomination}`, value)} /></div></label>)}</fieldset>
    <p className="text-pretty text-sm tabular-nums">ยอดระบบ {formatKip(system)} · นับจริง {formatKip(total)} · ส่วนต่าง {formatKip(total - system)}</p>
  </section>;
}
