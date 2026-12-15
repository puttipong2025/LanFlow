import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ModalShell } from "@/components/shared/ModalShell";
import { BranchSettingButton } from "./BranchSettingButton";
import { authFetch } from "@/lib/auth-fetch";
import { cn } from "@/lib/cn";
import { parseKipSettings } from "@/lib/currency/settings";
import { rememberKipSettings } from "@/lib/currency/settings-cache";
import type { KipSettings } from "@/lib/currency/payment";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import type { Location } from "@/types";

export function BranchKipSettings({ location, owner }: { location: Location; owner: string }) {
  const [open, setOpen] = useState(false), [value, setValue] = useState<KipSettings | null>(null);
  const [confirmed, setConfirmed] = useState<KipSettings | null>(null);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const flight = useRef(false), online = useOnlineStatus(), cache = useQueryClient();
  const endpoint = `/api/lanflow/admin/locations/${location.id}/kip-settings`;
  async function read() {
    const response = await authFetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(15_000) }), data = await response.json().catch(() => null);
    const settings = parseKipSettings(data?.settings);
    if (!response.ok || !settings) throw new Error(data?.error ?? "โหลดค่าตั้งไม่สำเร็จ");
    rememberKipSettings(owner, location.id, settings); setConfirmed(settings); return settings;
  }
  function accept(settings: KipSettings) {
    rememberKipSettings(owner, location.id, settings); setConfirmed(settings); setValue(settings); setOpen(false);
    void cache.invalidateQueries({ queryKey: ["locations"] }).catch(() => {});
  }
  async function show() { if (flight.current) return; flight.current = true; setBusy(true); setValue(null); setError(null); setOpen(true); try { setValue(await read()); } catch (reason) { setError(reason instanceof Error ? reason.message : "โหลดค่าตั้งไม่สำเร็จ"); } finally { flight.current = false; setBusy(false); } }
  async function save() {
    if (flight.current || !online || !value) return; flight.current = true; setBusy(true); setError(null);
    try {
      const response = await authFetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value), signal: AbortSignal.timeout(15_000) });
      const data = await response.json().catch(() => null), settings = parseKipSettings(data?.settings);
      if (response.ok && settings) { accept(settings); return; }
      if (response.status === 409) {
        setValue(null);
        try { setValue(await read()); setError("ค่าตั้งเปลี่ยนแล้ว กรุณาตรวจค่าปัจจุบันก่อนบันทึกอีกครั้ง"); }
        catch { setError("ค่าตั้งเปลี่ยนแล้ว แต่โหลดค่าปัจจุบันไม่สำเร็จ กรุณาอ่านค่าปัจจุบันก่อนบันทึกใหม่"); }
      } else if (!response.ok && response.status < 500) {
        setError(data?.error ?? "บันทึกค่าตั้งไม่สำเร็จ");
        if (response.status === 403 || response.status === 404) setValue(null);
      } else throw new Error("ยังยืนยันผลบันทึกไม่ได้");
    } catch {
      // A lost response may follow a commit. Read back; never replay the write.
      try {
        const current = await read();
        if (current.revision > value.revision && current.visible === value.visible && current.rate === value.rate) { accept(current); return; }
        setValue(current); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาตรวจค่าปัจจุบันก่อนบันทึกอีกครั้ง");
      } catch { setValue(null); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาอ่านค่าปัจจุบันก่อนบันทึกใหม่"); }
    }
    finally { flight.current = false; setBusy(false); }
  }
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
  const current = confirmed && confirmed.revision >= (location.kipSettings?.revision ?? 0) ? confirmed : location.kipSettings;
  return <><BranchSettingButton label="จัดการ UI เงินกีบและอัตรา" branchName={location.name}
    enabled={current?.visible === true} open={open} onClick={() => void show()} />
    {open && <ModalShell nativeModal closeOnEscape closeDisabled={busy} title="ตั้งค่าเงินกีบ" subtitle={location.name} size="compact" onClose={() => setOpen(false)}>
      <form className="space-y-4" aria-busy={busy} onSubmit={event => { event.preventDefault(); void save(); }}>
        {value && <><label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" disabled={busy} checked={value.visible} onChange={event => setValue({ ...value, visible: event.target.checked })} className="size-5 accent-leaf" />แสดง UI เงินกีบทั้งหมด</label>
        <label className="block text-sm font-semibold">1 บาท = กี่กีบ<input type="number" min="0.0001" max="999999" step="0.0001" value={value.rate || ""} required disabled={busy} onChange={event => setValue({ ...value, rate: Number(event.target.value) })} className="focus-ring mt-1 min-h-11 w-full rounded-md border border-black/15 px-3 tabular-nums" /></label>
        <p className="text-pretty text-sm text-ink/65">มีผลเมื่อโหลดหน้าใหม่ รายการเดิมคงอัตราที่บันทึกไว้</p></>}
        {error && <div role="alert"><p className="text-pretty text-sm text-clay">{error}</p><button type="button" className={button} disabled={busy || !online} onClick={() => void show()}>อ่านค่าปัจจุบัน</button></div>}
        <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={() => setOpen(false)}>ยกเลิก</button><button type="submit" className={cn(button, "bg-commit text-white")} disabled={busy || !online || !value}>{busy ? "กำลังบันทึก..." : "บันทึก"}</button></div>
      </form>
    </ModalShell>}</>;
}
