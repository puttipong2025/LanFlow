"use client";
import { useState } from "react";
import { useBranchSettingsGroups } from "@/hooks/useBranchSettingsGroups";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { BranchSettingButton } from "./BranchSettingButton";
import { BranchProductSettings } from "./BranchProductSettings";
import { BranchKipSettings } from "./BranchKipSettings";
import { BranchFscCouponSettings } from "./BranchFscCouponSettings";
import { BranchSettingsGroupDialog, type GroupEditor } from "./BranchSettingsGroupDialog";
import type { BranchSettingsGroup } from "@/lib/lanflow/branch-settings-groups";
import { purchaseProductLabel } from "@/lib/purchase-product";

const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
export function BranchSettingsGroups({ owner }: { owner: string }) {
  const control = useBranchSettingsGroups(owner), online = useOnlineStatus();
  const [editor, setEditor] = useState<GroupEditor | null>(null);
  const state = control.data;
  const disabled = !online || control.busy || !!control.pending || control.isFetching;
  function edit(group: BranchSettingsGroup | null, kind: GroupEditor["kind"]) {
    if (!state || disabled) return;
    control.clearError(); setEditor({ state: structuredClone(state), groupId: group?.id ?? crypto.randomUUID(), kind });
  }
  if (control.isPending) return <p role="status" className="text-pretty text-sm text-ink/60">กำลังโหลดกลุ่มตั้งค่าสาขา...</p>;
  if (!state || control.isError) return <div role="alert"><p className="text-pretty text-sm text-clay">โหลดกลุ่มตั้งค่าสาขาไม่สำเร็จ</p><button className={button} onClick={() => void control.refetch()}>ลองโหลดอีกครั้ง</button></div>;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold text-balance text-ink">กลุ่มตั้งค่าสาขา</h3><button className={button} disabled={disabled || !state.locations.some(l => l.active)} onClick={() => edit(null, "create")}>＋ สร้างกลุ่ม</button></div>
    {control.pending && <div className="space-y-2 rounded-md border border-black/10 bg-field p-3"><p role="status" className="text-pretty text-sm">มีคำสั่งที่ยังไม่ยืนยันผล กรุณาตรวจผลก่อนแก้ค่าตั้งเพิ่มเติม</p><div className="flex flex-wrap gap-2"><button className={button} disabled={control.busy || !online} onClick={() => void control.recover()}>ตรวจผลคำสั่งค้าง</button><button className={button} disabled={control.busy || !online} onClick={() => void control.recover(true)}>ลองคำสั่งเดิมอีกครั้ง</button></div></div>}
    {control.error && !editor && <p role="alert" className="text-pretty text-sm text-clay">{control.error}</p>}
    {control.saved && <p role="status" className="text-pretty text-sm text-ink/60">บันทึกค่ากลุ่มแล้ว การแสดงผลในพื้นที่ทำงานจะใช้ค่าใหม่เมื่อโหลดหน้าใหม่</p>}
    {state.groups.length === 0 ? <p className="text-pretty text-sm text-ink/60">ยังไม่มีกลุ่ม เลือกสร้างกลุ่มเพื่อใช้ค่าตั้งร่วมกัน</p> : <div className="grid items-start gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {state.groups.map(group => {
        const name = `กลุ่ม ${group.number}`, settings = group.settings;
        const segments = (["rubber", "cassava", "dried_cassava"] as const).map(product => ({ label: purchaseProductLabel(product), enabled: settings.purchaseUi[product] === true }));
        const products = segments.filter(segment => segment.enabled).map(segment => segment.label);
        return <article key={group.id} className="rounded-md border border-black/10 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold text-balance">{name}</h4><div className="flex gap-2"><button className={button} disabled={disabled} onClick={() => edit(group, "members")}>แก้ไขกลุ่ม</button><button className={button} disabled={disabled} onClick={() => edit(group, "delete")}>ลบ</button></div></div>
          <p className="mt-1 text-pretty text-sm text-ink/60">{group.locationIds.map(id => { const l = state.locations.find(l => l.id === id); return `${l?.name ?? id}${l && !l.active ? " (ปิดใช้งาน)" : ""}`; }).join(", ")}</p>
          <BranchSettingButton label="จัดการสินค้า" branchName={name} enabled={products.length > 0} statusText={products.length ? products.join(" · ") : "ซ่อนสินค้าทั้งหมด"} open={false} disabled={disabled}
            segments={segments} onClick={() => edit(group, "products")} />
          <div className="flex flex-wrap"><BranchSettingButton label="จัดการ UI เงินกีบและอัตรา" branchName={name} enabled={settings.kipSettings.visible} open={false} disabled={disabled} onClick={() => edit(group, "kip")} />
            <BranchSettingButton label="รูปแบบบิลยาง" branchName={name} enabled={settings.fscSettings.mode === "normal" || settings.fscSettings.mode === "choice"} open={false} disabled={disabled} onClick={() => edit(group, "fsc")} /></div>
        </article>;
      })}
    </div>}
    <section className="space-y-3 border-t border-black/10 pt-4"><div><h3 className="font-bold text-balance">ยังไม่จัดกลุ่ม</h3><p className="mt-1 text-pretty text-sm text-ink/60">ใช้ค่าตั้งเดิมและจัดการแยกรายสาขา</p></div>
      <div className="grid items-start gap-2 sm:grid-cols-2 lg:grid-cols-3">{state.locations.filter(l => l.groupId === null).map(location => <article key={location.id} className="rounded-md border border-black/10 p-3"><h4 className="font-semibold text-balance">{location.name}</h4><p className="text-sm text-ink/60">{location.code} · {location.active ? "ใช้งาน" : "ปิดใช้งาน"}</p>
        {location.active && <fieldset disabled={control.busy || !!control.pending}><legend className="sr-only">ตั้งค่า {location.name}</legend><BranchProductSettings location={location} owner={owner} onSaved={() => { void control.refetch(); }} /><BranchKipSettings location={location} owner={owner} onSaved={() => { void control.refetch(); }} /><BranchFscCouponSettings location={location} owner={owner} onSaved={() => { void control.refetch(); }} /></fieldset>}
      </article>)}</div>
      {!state.locations.some(l => l.groupId === null) && <p className="text-pretty text-sm text-ink/60">จัดกลุ่มครบทุกสาขาแล้ว</p>}
    </section>
    {editor && <BranchSettingsGroupDialog editor={editor} control={control} online={online} onClose={() => setEditor(null)} />}
  </div>;
}
