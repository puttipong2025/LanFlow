"use client";
import { purchaseProductLabel } from "@/lib/purchase-product";

import { useCallback, useEffect, useRef, useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { BranchSettingButton } from "./BranchSettingButton";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { authFetch } from "@/lib/auth-fetch";
import { cn } from "@/lib/cn";
import { DEFAULT_PURCHASE_UI, parsePurchaseUi, type PurchaseUi } from "@/lib/lanflow/purchase-ui";
import { rememberPurchaseUi } from "@/lib/lanflow/purchase-ui-cache";
import type { Location } from "@/types";

export function BranchProductSettings({ location, owner }: { location: Location; owner: string }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmed, setConfirmed] = useState<PurchaseUi | null>(null);
  const current = confirmed && confirmed.revision >= (location.purchaseUi?.revision ?? 0)
    ? confirmed : location.purchaseUi ?? DEFAULT_PURCHASE_UI;
  const segments = (["rubber", "cassava", "dried_cassava"] as const)
    .map(product => ({ label: purchaseProductLabel(product), enabled: current[product] === true }));
  const products = segments.filter(segment => segment.enabled).map(segment => segment.label);
  return <div className="mt-1 space-y-2">
    <BranchSettingButton label="จัดการสินค้า" branchName={location.name} enabled={products.length > 0}
      segments={segments} statusText={products.length ? products.join(" · ") : "ซ่อนสินค้าทั้งหมด"}
      open={open} disabled={!online} onClick={() => setOpen(true)}
      title={online ? `จัดการสินค้า ${location.name}` : "เชื่อมต่ออินเทอร์เน็ตเพื่อจัดการสินค้า"}
    />
    {saved && <p role="status" className="text-pretty text-sm text-ink/65">บันทึกแล้ว การแสดงผลจะเปลี่ยนเมื่อโหลดหน้าใหม่</p>}
    {open && <ProductSettingsDialog location={location} online={online} onClose={() => setOpen(false)} onSaved={value => {
      rememberPurchaseUi(owner, location.id, value); setConfirmed(value); setSaved(true); setOpen(false);
    }} />}
  </div>;
}

function ProductSettingsDialog({ location, online, onClose, onSaved }: {
  location: Location; online: boolean; onClose: () => void; onSaved: (value: PurchaseUi) => void;
}) {
  const [value, setValue] = useState<PurchaseUi | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const endpoint = `/api/lanflow/admin/locations/${location.id}/purchase-ui`;
  const read = useCallback(async () => {
    const response = await authFetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const data = await response.json().catch(() => null);
    const current = parsePurchaseUi(data?.purchaseUi);
    if (!response.ok || !current) throw new Error(data?.error ?? "โหลดการแสดงสินค้าไม่สำเร็จ");
    return current;
  }, [endpoint]);
  useEffect(() => {
    let active = true;
    void read().then(current => { if (active) setValue(current); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "โหลดไม่สำเร็จ"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [read]);

  async function reload() {
    setLoading(true); setError(null);
    try { setValue(await read()); }
    catch (reason) { setValue(null); setError(reason instanceof Error ? reason.message : "โหลดไม่สำเร็จ"); }
    finally { setLoading(false); }
  }

  async function save() {
    if (!value || !online || savingRef.current) return;
    savingRef.current = true; setSaving(true); setError(null);
    try {
      const response = await authFetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value), signal: AbortSignal.timeout(15_000) });
      const data = await response.json().catch(() => null);
      const receipt = parsePurchaseUi(data?.purchaseUi);
      if (response.ok && receipt) { onSaved(receipt); return; }
      if (response.status === 409) {
        setValue(null); setValue(await read());
        setError("ค่าตั้งเปลี่ยนแล้ว แสดงค่าปัจจุบันให้ตรวจสอบก่อนเลือกและบันทึกอีกครั้ง");
      } else if (response.status < 500) {
        setError(data?.error ?? "บันทึกไม่สำเร็จ");
        if (response.status === 403 || response.status === 404) setValue(null);
      } else throw new Error("ยังยืนยันผลบันทึกไม่ได้");
    } catch {
      // A lost response can follow a committed transaction. Read, never replay
      // the write with a newly fetched revision on the user's behalf.
      try {
        const current = await read();
        if (current.rubber === value.rubber && current.cassava === value.cassava && Boolean(current.dried_cassava) === Boolean(value.dried_cassava)) { onSaved(current); return; }
        setValue(current); setError("ยังยืนยันผลบันทึกไม่ได้ แสดงค่าปัจจุบันให้ตรวจสอบก่อนบันทึกอีกครั้ง");
      } catch { setValue(null); setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาอ่านค่าปัจจุบันก่อนลองใหม่"); }
    } finally { savingRef.current = false; setSaving(false); }
  }

  return <ModalShell title="จัดการสินค้า" subtitle={`${location.name} · ${location.code}`} size="compact"
    nativeModal closeOnEscape closeDisabled={saving} onClose={onClose}>
    <form className="space-y-4" aria-busy={loading || saving} onSubmit={event => { event.preventDefault(); void save(); }}>
      <p id="purchase-ui-help" className="text-pretty text-sm text-ink/65">เลือกสินค้าที่แสดงในสาขานี้ ซ่อนทั้งหมดได้ โดยงานเดิมและข้อมูลการเงินยังคงอยู่ การเปลี่ยนมีผลเมื่อโหลดหน้าใหม่</p>
      {loading ? <div role="status" className="space-y-2"><div aria-hidden="true" className="h-12 rounded-md bg-field" /><p className="text-pretty text-sm">กำลังโหลดค่าปัจจุบัน...</p></div>
        : value && <fieldset disabled={saving || !online} aria-describedby="purchase-ui-help" className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">แสดงสินค้า</legend>
          {(["rubber", "cassava", "dried_cassava"] as const).map(product => <label key={product} className={cn("flex min-h-11 items-center gap-3 rounded-md border px-3 py-2 text-sm font-semibold", value[product] ? "border-river/30 bg-field" : "border-black/10")}>
            <input type="checkbox" className="focus-ring size-5 accent-river" checked={value[product] === true}
              onChange={event => setValue({ ...value, [product]: event.target.checked })} />{purchaseProductLabel(product)}
          </label>)}
        </fieldset>}
      {!online && <p role="status" className="text-pretty text-sm text-clay">เชื่อมต่ออินเทอร์เน็ตเพื่อบันทึกค่าตั้ง</p>}
      {error && <div role="alert" className="space-y-2"><p className="text-pretty text-sm text-clay">{error}</p>
        <button type="button" disabled={loading || saving || !online} onClick={() => void reload()} className="focus-ring min-h-11 rounded-md border border-black/15 px-3 text-sm font-semibold">อ่านค่าปัจจุบัน</button></div>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={saving} onClick={onClose} className="focus-ring min-h-11 rounded-md border border-black/15 px-4 text-sm font-semibold disabled:opacity-50">ยกเลิก</button>
        <button type="submit" disabled={!value || loading || saving || !online} className="focus-ring min-h-11 rounded-md bg-commit px-4 text-sm font-bold text-white disabled:opacity-50">{saving ? "กำลังบันทึก..." : "บันทึก"}</button>
      </div>
    </form>
  </ModalShell>;
}
