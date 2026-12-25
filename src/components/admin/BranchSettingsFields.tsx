"use client";
import { cn } from "@/lib/cn";
import { purchaseProductLabel } from "@/lib/purchase-product";
import type { PurchaseUi } from "@/lib/lanflow/purchase-ui";
import type { KipSettings } from "@/lib/currency/payment";
import type { FscSettings } from "@/lib/rubber-bills/fsc-settings";
import { DEFAULT_FSC_NOTICE, visibleFscNotice, FSC_NOTICE_LIMITS, FSC_PROMOTION_TEXT_LIMIT } from "@/lib/rubber-bills/fsc-purchase";

export function ProductSettingsFields({ value, onChange, disabled, describedBy }: {
  value: PurchaseUi; onChange: (value: PurchaseUi) => void; disabled?: boolean; describedBy?: string;
}) {
  return <fieldset disabled={disabled} aria-describedby={describedBy} className="space-y-2">
    <legend className="mb-2 text-sm font-semibold">แสดงสินค้า</legend>
    {(["rubber", "cassava", "dried_cassava"] as const).map(product => <label key={product} className={cn("flex min-h-11 items-center gap-3 rounded-md border px-3 py-2 text-sm font-semibold", value[product] ? "border-river/30 bg-field" : "border-black/10")}>
      <input type="checkbox" className="focus-ring size-5 accent-river" checked={value[product] === true}
        onChange={event => onChange({ ...value, [product]: event.target.checked })} />{purchaseProductLabel(product)}
    </label>)}
  </fieldset>;
}
export function KipSettingsFields({ value, onChange, disabled, allowUnset = false }: {
  value: KipSettings; onChange: (value: KipSettings) => void; disabled?: boolean; allowUnset?: boolean;
}) {
  return <fieldset disabled={disabled} className="space-y-4">
    <legend className="sr-only">ตั้งค่าเงินกีบ</legend>
    <label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={value.visible} onChange={event => onChange({ ...value, visible: event.target.checked })} className="size-5 accent-leaf" />แสดง UI เงินกีบทั้งหมด</label>
    <label className="block text-sm font-semibold">1 บาท = กี่กีบ<input type="number" min="0.0001" max="999999" step="0.0001" value={value.rate || ""} required={value.visible || !allowUnset} onChange={event => onChange({ ...value, rate: Number(event.target.value) })} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3 tabular-nums" /></label>
    {allowUnset && <p className="text-pretty text-sm text-ink/65">เมื่อปิดเงินกีบและยังไม่มีอัตรา สามารถเว้นว่างไว้ได้</p>}
  </fieldset>;
}
const limit = (value: string, size: number) => [...value].slice(0, size).join("");
export function FscSettingsFields({ value, onChange, disabled }: {
  value: FscSettings; onChange: (value: FscSettings) => void; disabled?: boolean;
}) {
  return <fieldset disabled={disabled} className="space-y-4">
    <legend className="sr-only">รูปแบบบิลยางและคูปอง</legend>
    <label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={value.enabled} onChange={e => onChange({ ...value, enabled: e.target.checked })} className="focus-ring size-5 accent-leaf" />พิมพ์คูปองท้ายบิลหัวมันและมันแห้ง</label>
    <fieldset><legend className="mb-2 font-semibold text-balance">รูปแบบบิลยาง</legend><div className="grid gap-2 sm:grid-cols-3">
      {(["legacy", "normal", "choice"] as const).map((mode, i) => <label key={mode} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md border p-3", (value.mode ?? "legacy") === mode && "border-leaf bg-leaf/5")}>
        <input type="radio" name="rubberMode" value={mode} checked={(value.mode ?? "legacy") === mode} onChange={() => onChange({ ...value, mode, rate: value.rate ?? 1.5, notice: value.notice ?? DEFAULT_FSC_NOTICE })} />{["บิลเดิม", "non FSC", "non FSC & FSC"][i]}
      </label>)}
    </div></fieldset>
    {(value.mode ?? "legacy") !== "legacy" && <>
      <label className="block text-sm font-semibold">อัตรา FSC (บาท/กก.)<input type="number" min="0" max="9999" step="0.01" required value={value.rate ?? 1.5} onChange={e => onChange({ ...value, rate: e.target.valueAsNumber })} className="focus-ring mt-1 h-11 w-full rounded-md border px-3 tabular-nums" /></label>
      <fieldset><legend className="mb-2 font-semibold">กรอบชวนสมัครท้ายบิล non FSC</legend><div className="grid gap-2 sm:grid-cols-3">
        {(["calculate", "text", "hidden"] as const).map((mode, i) => <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border p-3">
          <input type="radio" name="fscPromotion" checked={(value.notice?.promotion?.mode ?? "calculate") === mode} onChange={() => onChange({ ...value, notice: { ...(value.notice ?? DEFAULT_FSC_NOTICE), promotion: { mode, text: value.notice?.promotion?.text ?? "" } } })} />{["คำนวณเงินเพิ่ม", "ข้อความเอง", "ไม่แสดงกรอบ"][i]}
        </label>)}
      </div></fieldset>
      {value.notice?.promotion?.mode === "text" && <label className="block text-sm font-semibold">ข้อความในกรอบ<textarea required rows={3} value={value.notice.promotion.text} onChange={e => onChange({ ...value, notice: { ...value.notice!, promotion: { mode: "text", text: limit(e.target.value, FSC_PROMOTION_TEXT_LIMIT) } } })} className="focus-ring mt-1 w-full rounded-md border p-2" /></label>}
      <div className="grid gap-4 md:grid-cols-2"><div className="space-y-3">
        {(Object.keys(DEFAULT_FSC_NOTICE) as Array<keyof typeof DEFAULT_FSC_NOTICE>).map((key, i) => <label key={key} className="block text-sm font-semibold">{["หัวประกาศ", "หัวข้อเตรียมเอกสาร", "รายการเอกสาร", "ข้อความลูกค้าใหม่", "ข้อความวันหมดเขต"][i]}<textarea rows={key === "documents" ? 8 : 2} value={(value.notice ?? DEFAULT_FSC_NOTICE)[key]} onChange={e => onChange({ ...value, notice: { ...(value.notice ?? DEFAULT_FSC_NOTICE), [key]: limit(e.target.value, FSC_NOTICE_LIMITS[key]) } })} className="focus-ring mt-1 w-full rounded-md border p-2" /></label>)}
      </div><div className="space-y-3 rounded-md border p-4 text-pretty" aria-label="ตัวอย่างประกาศ">
        {visibleFscNotice(value.notice ?? DEFAULT_FSC_NOTICE).map(key => <p key={key} className={cn("whitespace-pre-wrap", key === "headline" && "text-balance text-xl font-bold")}>{(value.notice ?? DEFAULT_FSC_NOTICE)[key]}</p>)}
      </div></div>
      <button type="button" className="focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold" onClick={() => onChange({ ...value, notice: DEFAULT_FSC_NOTICE, rate: 1.5 })}>คืนค่าข้อความและอัตราเริ่มต้น</button>
    </>}
  </fieldset>;
}
