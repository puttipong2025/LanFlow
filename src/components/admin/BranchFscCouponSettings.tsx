"use client";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ModalShell } from "@/components/shared/ModalShell";
import { BranchSettingButton } from "./BranchSettingButton";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { authFetch } from "@/lib/auth-fetch";
import { parseFscSettings, rememberFscSettings, type FscSettings } from "@/lib/rubber-bills/fsc-settings";
import type { Location } from "@/types";

export function BranchFscCouponSettings({ location, owner }: { location: Location; owner: string }) {
  const [open, setOpen] = useState(false), [value, setValue] = useState<FscSettings | null>(null);
  const [confirmed, setConfirmed] = useState<FscSettings | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const flight = useRef(false), online = useOnlineStatus(), cache = useQueryClient();
  const endpoint = `/api/lanflow/admin/locations/${location.id}/fsc-coupon`;
  async function read() {
    const response = await authFetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const data = await response.json().catch(() => null), current = parseFscSettings(data?.settings);
    if (!response.ok || !current) throw new Error(data?.error ?? "โหลดค่าตั้งไม่สำเร็จ");
    rememberFscSettings(owner, location.id, current); setConfirmed(current); return current;
  }
  function accept(current: FscSettings) {
    rememberFscSettings(owner, location.id, current); setConfirmed(current); setValue(current); setOpen(false);
    void cache.invalidateQueries({ queryKey: ["locations"] }).catch(() => {});
  }
  async function show() {
    if (flight.current) return; flight.current = true; setBusy(true); setOpen(true); setValue(null); setError(null);
    try { setValue(await read()); } catch (e) { setError(e instanceof Error ? e.message : "โหลดค่าตั้งไม่สำเร็จ"); }
    finally { flight.current = false; setBusy(false); }
  }
  async function save() {
    if (!value || !online || flight.current) return;
    flight.current = true; setBusy(true); setError(null);
    try {
      const response = await authFetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value), signal: AbortSignal.timeout(15_000) });
      const data = await response.json().catch(() => null), current = parseFscSettings(data?.settings);
      if (response.ok && current) { accept(current); return; }
      if (response.status === 409) {
        setValue(null); setValue(await read()); setError("ค่าตั้งเปลี่ยนแล้ว กรุณาตรวจสอบก่อนบันทึกอีกครั้ง");
      } else if (!response.ok && response.status < 500) {
        setError(data?.error ?? "บันทึกไม่สำเร็จ");
        if (response.status === 403 || response.status === 404) setValue(null);
      } else throw new Error("ยังยืนยันผลบันทึกไม่ได้");
    } catch {
      // Reconcile a possibly committed write without replaying it.
      try {
        const current = await read();
        if (current.revision > value.revision && current.enabled === value.enabled) { accept(current); return; }
        setValue(current); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาตรวจสอบค่าปัจจุบันก่อนบันทึกอีกครั้ง");
      } catch { setValue(null); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาอ่านค่าปัจจุบันก่อนลองใหม่"); }
    } finally { flight.current = false; setBusy(false); }
  }
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
  const current = confirmed && confirmed.revision >= (location.fscSettings?.revision ?? 0) ? confirmed : location.fscSettings;
  return <><BranchSettingButton label="จัดการคูปอง FSC" branchName={location.name}
    enabled={current?.enabled === true} open={open} disabled={!online} onClick={() => void show()} />
    {open && <ModalShell nativeModal closeOnEscape closeDisabled={busy} title="คูปองรับเงิน FSC" subtitle={location.name} size="compact" onClose={() => setOpen(false)}>
      <form className="space-y-4" aria-busy={busy} onSubmit={e => { e.preventDefault(); void save(); }}>
        {busy && !value && <p role="status">กำลังโหลดค่าตั้ง...</p>}
        {value && <label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={value.enabled} disabled={busy || !online} onChange={e => setValue({ ...value, enabled: e.target.checked })} className="focus-ring size-5 accent-leaf" />พิมพ์คูปองท้ายบิลทุกครั้ง</label>}
        <p className="text-pretty text-sm text-ink/65">ใช้กับบิลรับซื้อยาง หัวมัน และมันแห้ง แสดงเงินเพิ่มสองสิทธิ์จากน้ำหนักสุทธิ โดยยอดจ่ายจริงคงเดิม มีผลเมื่อโหลดหน้าใหม่</p>
        {!online && <p role="status" className="text-sm text-clay">เชื่อมต่ออินเทอร์เน็ตเพื่อบันทึก</p>}
        {error && <div role="alert"><p className="text-sm text-clay">{error}</p><button type="button" className={button} disabled={busy || !online} onClick={() => void show()}>อ่านค่าปัจจุบัน</button></div>}
        <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={() => setOpen(false)}>ยกเลิก</button><button type="submit" className={`${button} bg-commit text-white`} disabled={busy || !online || !value}>{busy ? "กำลังบันทึก..." : "บันทึก"}</button></div>
      </form>
    </ModalShell>}</>;
}
