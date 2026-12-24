"use client";
import { useEffect, useRef, useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { authFetch } from "@/lib/auth-fetch";
import { validSpacing } from "@/lib/rubber-bills/receipt-spacing";
import { DEFAULT_SPACING, parseReceiptSpacing } from "@/lib/rubber-bills/receipt-spacing-settings";
import { cachedReceiptSpacing, readReceiptSpacing, rememberReceiptSpacing, RECEIPT_SPACING_ENDPOINT } from "@/lib/rubber-bills/receipt-spacing-client";

export function ReceiptSpacingSettings({ owner }: { owner: string }) {
  const online = useOnlineStatus(), flight = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(DEFAULT_SPACING), [draft, setDraft] = useState("40");
  const [error, setError] = useState(""), [status, setStatus] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setConfirmed(cachedReceiptSpacing(owner));
    const controller = new AbortController();
    const refresh = () => { if (!open && navigator.onLine) void readReceiptSpacing(owner, controller.signal).then(setConfirmed).catch(() => {}); };
    refresh(); window.addEventListener("focus", refresh); window.addEventListener("online", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); };
  }, [owner, open]);
  function close() { setOpen(false); trigger.current?.focus(); }
  async function show() {
    if (flight.current) return;
    flight.current = true; setOpen(true); setBusy(true); setReady(false); setError(""); setStatus("");
    try {
      const current = await readReceiptSpacing(owner);
      setConfirmed(current); setDraft(String(current.spacingMm)); setReady(true);
    } catch (e) { setError(e instanceof Error ? e.message : "อ่านระยะห่างไม่สำเร็จ"); }
    finally { flight.current = false; setBusy(false); }
  }
  async function save() {
    const spacingMm = draft.trim() ? Number(draft) : NaN;
    if (!ready || !online || flight.current || !validSpacing(spacingMm)) return;
    flight.current = true; setBusy(true); setError("");
    const submitted = { spacingMm, revision: confirmed.revision };
    try {
      const response = await authFetch(RECEIPT_SPACING_ENDPOINT, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submitted), signal: AbortSignal.timeout(10_000) });
      const data = await response.json().catch(() => null), current = parseReceiptSpacing(data?.settings);
      if (response.ok && current) {
        const accepted = rememberReceiptSpacing(owner, current);
        setConfirmed(accepted); close(); setStatus("บันทึกระยะห่างทุกสาขาแล้ว"); return;
      }
      if (response.status === 409) {
        const current = await readReceiptSpacing(owner); setConfirmed(current); setDraft(String(current.spacingMm));
        setError("ค่าตั้งเปลี่ยนแล้ว กรุณาตรวจสอบก่อนบันทึกอีกครั้ง");
      } else if (response.status >= 400 && response.status < 500) {
        setError(data?.error ?? "บันทึกไม่สำเร็จ");
        if (response.status === 403) setReady(false);
      } else throw new Error("Unknown write result");
    } catch {
      try {
        const current = await readReceiptSpacing(owner); setConfirmed(current); setDraft(String(current.spacingMm));
        if (current.revision === submitted.revision + 1 && current.spacingMm === submitted.spacingMm) {
          close(); setStatus("บันทึกระยะห่างทุกสาขาแล้ว");
        } else setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาตรวจค่าปัจจุบันก่อนบันทึกอีกครั้ง");
      } catch { setReady(false); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาอ่านค่าปัจจุบัน"); }
    } finally { flight.current = false; setBusy(false); }
  }
  const mm = draft.trim() ? Number(draft) : NaN, valid = validSpacing(mm);
  const button = "focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:opacity-45";
  return <section className="mb-4 rounded-md border border-black/10 bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">ระยะเว้นหลังลายเซ็น</h3><p className="text-sm text-ink/65">ทุกสาขา · {confirmed.spacingMm} มม.</p></div>
      <button ref={trigger} type="button" className={button} disabled={!online} aria-haspopup="dialog" onClick={() => void show()}>ปรับความห่าง</button></div>
    {status && <p role="status" className="mt-2 text-sm text-leaf">{status}</p>}
    {open && <ModalShell nativeModal closeOnEscape closeDisabled={busy} title="ระยะเว้นหลังลายเซ็น" subtitle="ใช้ร่วมกันทุกสาขา" onClose={close}>
      <form onSubmit={e => { e.preventDefault(); void save(); }} className="space-y-4" aria-busy={busy}>
        {ready && <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-3"><label className="block font-semibold" htmlFor="receipt-spacing-mm">ระยะห่างถึงข้อความขอบคุณ</label>
            <div className="flex items-center gap-2">
              <button type="button" className={button} disabled={busy || !valid || mm <= 10} aria-label="ลด 1 มิลลิเมตร" onClick={() => setDraft(String(mm - 1))}>−</button>
              <input id="receipt-spacing-mm" type="number" inputMode="numeric" min={10} max={50} step={1} required disabled={busy} value={draft} onChange={e => setDraft(e.target.value)}
                aria-describedby="receipt-spacing-hint" className="focus-ring h-12 min-w-0 flex-1 rounded-md border px-2 text-center text-xl tabular-nums" />
              <span>มม.</span><button type="button" className={button} disabled={busy || !valid || mm >= 50} aria-label="เพิ่ม 1 มิลลิเมตร" onClick={() => setDraft(String(mm + 1))}>+</button>
            </div>
            <input type="range" aria-label="ปรับระยะห่างเป็นมิลลิเมตร" min={10} max={50} step={1} value={valid ? mm : confirmed.spacingMm} disabled={busy} onChange={e => setDraft(e.target.value)} className="focus-ring min-h-11 w-full accent-leaf" />
            <p id="receipt-spacing-hint" className="text-sm text-ink/65">10–50 มม. · ค่าที่บันทึก {confirmed.spacingMm} มม.</p>
            {!valid && <p role="alert" className="text-sm text-danger">กรอกจำนวนเต็มตั้งแต่ 10 ถึง 50 มม.</p>}
            <p className="text-sm text-ink/65">ใช้กับบิลยางทุกรูปแบบ บิลหัวมัน บิลมันแห้ง และใบรับโอนจากสาขา</p>
          </div>
          <section aria-label="ตัวอย่างท้ายบิล" className="rounded-md bg-field p-4 text-center">
            <h4 className="mb-4 text-sm font-semibold">ตัวอย่างท้ายบิล</h4><div className="bg-white p-4">
              <div className="flex justify-between gap-4 text-sm"><span className="flex-1 border-t border-ink pt-1">ผู้ขาย</span><span className="flex-1 border-t border-ink pt-1">ผู้รับซื้อ</span></div>
              <div style={{ height: (valid ? mm : confirmed.spacingMm) * 2.8 }} className="my-1 flex items-center justify-center border-y border-dashed border-leaf/50 bg-leaf/10 text-leaf" aria-live="polite">{valid ? mm : confirmed.spacingMm} มม.</div>
              <p className="text-sm font-bold">ขอบคุณที่ใช้บริการค่ะ</p>
            </div>
          </section>
        </div>}
        {busy && !ready && <p role="status">กำลังอ่านค่าปัจจุบัน...</p>}
        {error && <div role="alert"><p className="text-danger">{error}</p><button type="button" className={button} disabled={busy || !online} onClick={() => void show()}>อ่านค่าปัจจุบัน</button></div>}
        {!online && <p role="status">เชื่อมต่ออินเทอร์เน็ตเพื่อบันทึก</p>}
        <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={close}>ยกเลิก</button>
          <button type="submit" disabled={busy || !online || !ready || !valid || mm === confirmed.spacingMm} className={button + " bg-commit text-white"}>{busy ? "กำลังดำเนินการ..." : "บันทึกทุกสาขา"}</button></div>
      </form>
    </ModalShell>}
  </section>;
}
