"use client";
import { useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { FscSettingsFields, KipSettingsFields, ProductSettingsFields } from "./BranchSettingsFields";
import { buildGroupCommand, parseBranchSettings, UNGROUPED_SETTINGS_ID, type BranchSettings, type BranchSettingsState } from "@/lib/lanflow/branch-settings-groups";
import type { useBranchSettingsGroups } from "@/hooks/useBranchSettingsGroups";
import { cn } from "@/lib/cn";

export type GroupEditor = { state: BranchSettingsState; groupId: string; kind: "create" | "members" | "products" | "kip" | "fsc" | "delete" };
const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
export function BranchSettingsGroupDialog({ editor, control, online, onClose }: {
  editor: GroupEditor; control: ReturnType<typeof useBranchSettingsGroups>; online: boolean; onClose: () => void;
}) {
  const [baseline, setBaseline] = useState(editor.state);
  const group = baseline.groups.find(g => g.id === editor.groupId), creating = editor.kind === "create";
  const ungrouped = editor.groupId === UNGROUPED_SETTINGS_ID;
  const [members, setMembers] = useState(ungrouped ? baseline.locations.filter(l => l.groupId === null).map(l => l.id) : group?.locationIds ?? []);
  const [settings, setSettings] = useState<BranchSettings | null>(() => structuredClone(group?.settings ?? baseline.ungrouped.settings));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const locked = control.busy || reloading, disabled = locked || !!control.pending || !online;
  const selecting = creating || editor.kind === "members";
  const title = { create: "สร้างกลุ่มตั้งค่าสาขา", delete: "ลบกลุ่มตั้งค่าสาขา", members: "แก้ไขสมาชิกกลุ่ม", products: "จัดการสินค้า", kip: "ตั้งค่าเงินกีบ", fsc: "รูปแบบบิลยาง" }[editor.kind];
  const label = ungrouped ? "ยังไม่จัดกลุ่ม" : group ? `กลุ่ม ${group.number}` : "กลุ่มใหม่";
  async function reload() {
    setReloading(true);
    try {
      const result = await control.refetch();
      if (!result.data || result.error) { setFieldError("โหลดค่าปัจจุบันไม่สำเร็จ ร่างเดิมยังอยู่"); return; }
      setBaseline(result.data);
      if (creating || ungrouped) {
        if (ungrouped) setMembers(result.data.locations.filter(l => l.groupId === null).map(l => l.id));
        else setMembers(ids => ids.filter(id => result.data.locations.some(l => l.id === id && l.groupId === null)));
        setSettings(structuredClone(result.data.ungrouped.settings));
      } else {
        const current = result.data.groups.find(g => g.id === editor.groupId);
        setMembers(current?.locationIds ?? []); setSettings(current?.settings ?? null);
      }
      control.clearError(); setFieldError("แสดงค่าปัจจุบันแล้ว กรุณาตรวจสมาชิกและค่าตั้งก่อนยืนยันอีกครั้ง");
    } finally { setReloading(false); }
  }
  async function save() {
    if (disabled) return;
    if (!ungrouped && members.some(id => !baseline.locations.some(l => l.id === id && (l.active || group?.locationIds.includes(id)) && (!l.groupId || l.groupId === editor.groupId)))) {
      setFieldError("กรุณาโหลดค่าปัจจุบันและตรวจสาขาที่ปิดใช้งานหรืออยู่ในกลุ่มอื่น"); return;
    }
    if (editor.kind !== "delete" && (!settings || !parseBranchSettings(settings) || !ungrouped && !members.length)) {
      setFieldError("เลือกสมาชิกที่พร้อมใช้งานและตรวจค่าตั้งให้ครบถ้วน"); return;
    }
    const command = buildGroupCommand(baseline, editor.groupId, editor.kind === "delete" ? [] : members, editor.kind === "delete" ? null : settings, editor.kind === "delete" ? "delete" : "save");
    if (await control.run(command)) onClose();
  }
  return <ModalShell nativeModal role={editor.kind === "delete" ? "alertdialog" : "dialog"} closeOnEscape closeDisabled={locked} title={title} subtitle={label} size="wide" onClose={onClose}>
    <form className="space-y-4" aria-busy={locked} onSubmit={event => { event.preventDefault(); void save(); }}>
      {editor.kind === "delete" ? <p className="text-pretty">สมาชิกทุกสาขาจะกลับไปอยู่ใน “ยังไม่จัดกลุ่ม” และเปลี่ยนมาใช้ค่าปัจจุบันของการ์ดนั้น ยืนยันลบ {label} หรือไม่?</p> : <>
        {selecting && <fieldset disabled={disabled} className="space-y-2"><legend className="mb-2 font-semibold">สาขาในกลุ่ม</legend>
          <div className="grid gap-2 sm:grid-cols-2">
          {baseline.locations.map(location => {
            const other = baseline.groups.find(g => g.id === location.groupId && g.id !== editor.groupId);
            return <label key={location.id} className="flex min-h-11 items-center gap-3 rounded-md border border-black/10 p-3 text-sm">
              <input type="checkbox" className="size-5 accent-leaf" checked={!other && members.includes(location.id)} disabled={!!other || !location.active && (!members.includes(location.id) || group?.locationIds.includes(location.id))} onChange={event => {
                setMembers(ids => event.target.checked ? [...ids, location.id] : ids.filter(id => id !== location.id));
              }} />
              <span className="min-w-0 text-pretty">{location.name}{!location.active && " (ปิดใช้งาน)"}{other && <span className="block text-xs text-ink/60">อยู่ในกลุ่ม {other.number}</span>}</span>
            </label>;
          })}
          </div>
        </fieldset>}
        {(creating || editor.kind === "members") && <div className="rounded-md border border-black/10 bg-field p-3 text-sm">
          <p className="text-pretty">{creating ? "เริ่มร่างจากค่าปัจจุบันของยังไม่จัดกลุ่ม ตรวจและปรับทั้งสามส่วนก่อนสร้างกลุ่ม" : "สาขาที่เพิ่มจะใช้ค่าของกลุ่มนี้ สาขาที่ถอดออกจะรับค่าปัจจุบันของยังไม่จัดกลุ่ม"}</p>
          <p className="mt-1 text-pretty">สมาชิกหลังยืนยัน: {baseline.locations.filter(l => members.includes(l.id)).map(l => l.name).join(", ") || "ยังไม่ได้เลือก"}</p>
          {settings && <p className="mt-1 text-pretty">เงินกีบ: {settings.kipSettings.visible ? "เปิด" : "ปิด"} · อัตรา {settings.kipSettings.rate || "ยังไม่ตั้ง"} · บิลยาง: {({ legacy: "บิลเดิม", normal: "non FSC", choice: "non FSC & FSC" })[settings.fscSettings.mode ?? "legacy"]}</p>}
        </div>}
        {settings && (creating || editor.kind === "products") && <section className="space-y-3 rounded-md border border-black/10 p-3"><h3 className="font-semibold text-balance">จัดการสินค้า</h3><ProductSettingsFields value={settings.purchaseUi} disabled={disabled} onChange={purchaseUi => setSettings({ ...settings, purchaseUi })} /></section>}
        {settings && (creating || editor.kind === "kip") && <section className="space-y-3 rounded-md border border-black/10 p-3"><h3 className="font-semibold text-balance">เงินกีบและอัตรา</h3><KipSettingsFields value={settings.kipSettings} disabled={disabled} allowUnset onChange={kipSettings => setSettings({ ...settings, kipSettings })} /></section>}
        {settings && (creating || editor.kind === "fsc") && <section className="space-y-3 rounded-md border border-black/10 p-3"><h3 className="font-semibold text-balance">รูปแบบบิลยาง</h3><FscSettingsFields value={settings.fscSettings} disabled={disabled} onChange={fscSettings => setSettings({ ...settings, fscSettings })} /></section>}
      </>}
      {!online && <p role="status" className="text-pretty text-sm text-clay">เชื่อมต่ออินเทอร์เน็ตเพื่อบันทึกกลุ่ม</p>}
      {(fieldError || control.error) && <p role="alert" className="text-pretty text-sm text-clay">{control.error ?? fieldError}</p>}
      {control.pending ? <div className="flex flex-wrap gap-2"><button type="button" disabled={locked || !online} className={button} onClick={() => void control.recover().then(done => { if (done) onClose(); })}>ตรวจผลคำสั่งค้าง</button><button type="button" disabled={locked || !online} className={button} onClick={() => void control.recover(true).then(done => { if (done) onClose(); })}>ลองคำสั่งเดิมอีกครั้ง</button></div>
        : (control.error || fieldError) && <button type="button" disabled={locked || !online} className={button} onClick={() => void reload()}>โหลดค่าปัจจุบัน</button>}
      <div className="flex justify-end gap-2"><button type="button" disabled={locked} className={button} onClick={onClose}>ยกเลิก</button><button type="submit" disabled={disabled || editor.kind !== "delete" && (!settings || !ungrouped && !members.length)} className={cn(button, editor.kind === "delete" ? "bg-danger text-white" : "bg-commit text-white")}>{locked ? "กำลังบันทึก..." : editor.kind === "delete" ? "ยืนยันลบกลุ่ม" : creating ? "ยืนยันสร้างกลุ่ม" : "ยืนยันบันทึก"}</button></div>
    </form>
  </ModalShell>;
}
