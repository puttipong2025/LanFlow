"use client";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ModalShell } from "@/components/shared/ModalShell";
import { BranchSettingButton } from "./BranchSettingButton";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { authFetch } from "@/lib/auth-fetch";
import { parseFscSettings, rememberFscSettings, type FscSettings } from "@/lib/rubber-bills/fsc-settings";
import { DEFAULT_FSC_NOTICE, FSC_NOTICE_LIMITS, FSC_PROMOTION_TEXT_LIMIT } from "@/lib/rubber-bills/fsc-purchase";
import { cn } from "@/lib/cn";
import type { Location } from "@/types";

function limitNoticeText(value: string, maxCharacters: number) {
  return [...value].slice(0, maxCharacters).join("");
}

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
    const submitted = parseFscSettings(value);
    if (!submitted) { setError("กรุณาตรวจอัตราและข้อความค่าตั้งให้ครบถ้วน"); return; }
    flight.current = true; setBusy(true); setError(null);
    try {
      const response = await authFetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(submitted), signal: AbortSignal.timeout(15_000) });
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
        if (current.revision > submitted.revision && JSON.stringify({ ...current, revision: 0 }) === JSON.stringify({ ...submitted, revision: 0 })) { accept(current); return; }
        setValue(current); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาตรวจสอบค่าปัจจุบันก่อนบันทึกอีกครั้ง");
      } catch { setValue(null); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาอ่านค่าปัจจุบันก่อนลองใหม่"); }
    } finally { flight.current = false; setBusy(false); }
  }
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-50";
  const current = confirmed && confirmed.revision >= (location.fscSettings?.revision ?? 0) ? confirmed : location.fscSettings;
  return <><BranchSettingButton label="รูปแบบบิลยาง" branchName={location.name}
    enabled={current?.mode === "normal" || current?.mode === "choice"} open={open} disabled={!online} onClick={() => void show()} />
    {open && <ModalShell nativeModal closeOnEscape closeDisabled={busy} title="รูปแบบบิลยาง" subtitle={location.name} size="wide" onClose={() => setOpen(false)}>
      <form className="space-y-4" aria-busy={busy} onSubmit={e => { e.preventDefault(); void save(); }}>
        {busy && !value && <p role="status">กำลังโหลดค่าตั้ง...</p>}
        {value && <label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={value.enabled} disabled={busy || !online} onChange={e => setValue({ ...value, enabled: e.target.checked })} className="focus-ring size-5 accent-leaf" />พิมพ์คูปองท้ายบิลหัวมันและมันแห้ง</label>}

        {value && <>
          <fieldset disabled={busy}><legend className="mb-2 font-semibold text-balance">รูปแบบบิลยาง</legend><div className="grid gap-2 sm:grid-cols-3">
            {(["legacy", "normal", "choice"] as const).map((mode, i) => <label key={mode} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md border p-3", (value.mode ?? "legacy") === mode && "border-leaf bg-leaf/5")}>
              <input type="radio" name="rubberMode" value={mode} checked={(value.mode ?? "legacy") === mode} onChange={() => setValue({ ...value, mode, rate: value.rate ?? 1.5, notice: value.notice ?? DEFAULT_FSC_NOTICE })} />{["บิลเดิม", "non FSC", "non FSC & FSC"][i]}
            </label>)}
          </div></fieldset>
          {(value.mode ?? "legacy") !== "legacy" && <>
          <label className="block text-sm font-semibold">อัตรา FSC (บาท/กก.)<input type="number" min="0" max="9999" step="0.01" required disabled={busy} value={value.rate ?? 1.5} onChange={e => setValue({ ...value, rate: e.target.valueAsNumber })} className="focus-ring mt-1 h-11 w-full rounded-md border px-3 tabular-nums" /></label>
          <fieldset disabled={busy}><legend className="mb-2 font-semibold">กรอบชวนสมัครท้ายบิล non FSC</legend><div className="grid gap-2 sm:grid-cols-3">
            {(["calculate", "text", "hidden"] as const).map((mode, i) => <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border p-3">
              <input type="radio" name="fscPromotion" checked={(value.notice?.promotion?.mode ?? "calculate") === mode} onChange={() => setValue({ ...value, notice: { ...(value.notice ?? DEFAULT_FSC_NOTICE), promotion: { mode, text: value.notice?.promotion?.text ?? "" } } })} />{["คำนวณเงินเพิ่ม", "ข้อความเอง", "ไม่แสดงกรอบ"][i]}
            </label>)}
          </div></fieldset>
          {value.notice?.promotion?.mode === "text" && <label className="block text-sm font-semibold">ข้อความในกรอบ<textarea required rows={3} disabled={busy} value={value.notice.promotion.text} onChange={e => setValue({ ...value, notice: { ...value.notice!, promotion: { mode: "text", text: limitNoticeText(e.target.value, FSC_PROMOTION_TEXT_LIMIT) } } })} className="focus-ring mt-1 w-full rounded-md border p-2" /></label>}
          <div className="grid gap-4 md:grid-cols-2"><div className="space-y-3">
            {(Object.keys(DEFAULT_FSC_NOTICE) as Array<keyof typeof DEFAULT_FSC_NOTICE>).map((key, i) => <label key={key} className="block text-sm font-semibold">{["หัวประกาศ", "หัวข้อเตรียมเอกสาร", "รายการเอกสาร", "ข้อความลูกค้าใหม่", "ข้อความวันหมดเขต"][i]}<textarea disabled={busy} required rows={key === "documents" ? 8 : 2} value={(value.notice ?? DEFAULT_FSC_NOTICE)[key]} onChange={e => setValue({ ...value, notice: { ...(value.notice ?? DEFAULT_FSC_NOTICE), [key]: limitNoticeText(e.target.value, FSC_NOTICE_LIMITS[key]) } })} className="focus-ring mt-1 w-full rounded-md border p-2" /></label>)}
          </div><div className="space-y-3 rounded-md border p-4 text-pretty" aria-label="ตัวอย่างประกาศ">
            {Object.keys(DEFAULT_FSC_NOTICE).map(key => <p key={key} className={cn("whitespace-pre-wrap", key === "headline" && "text-balance text-xl font-bold")}>{(value.notice ?? DEFAULT_FSC_NOTICE)[key as keyof typeof DEFAULT_FSC_NOTICE]}</p>)}
          </div></div>
          <button type="button" className={button} disabled={busy} onClick={() => setValue({ ...value, notice: DEFAULT_FSC_NOTICE, rate: 1.5 })}>คืนค่าข้อความและอัตราเริ่มต้น</button>
          </>}
        </>}

        {!online && <p role="status" className="text-sm text-clay">เชื่อมต่ออินเทอร์เน็ตเพื่อบันทึก</p>}
        {error && <div role="alert"><p className="text-sm text-clay">{error}</p><button type="button" className={button} disabled={busy || !online} onClick={() => void show()}>อ่านค่าปัจจุบัน</button></div>}
        <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={() => setOpen(false)}>ยกเลิก</button><button type="submit" className={`${button} bg-commit text-white`} disabled={busy || !online || !value}>{busy ? "กำลังบันทึก..." : "บันทึก"}</button></div>
      </form>
    </ModalShell>}</>;
}
