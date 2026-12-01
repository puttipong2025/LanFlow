"use client";
import { useId, useState } from "react";

export function BonusDecimalField({ label, value, change, readOnly = false, ariaInvalid, ariaDescribedBy }: { label: string; value: number; change?: (value: number) => void; readOnly?: boolean; ariaInvalid?: boolean; ariaDescribedBy?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  return <div><label className="block"><span className="mb-1 block text-sm font-semibold text-ink/70">{label}</span>
    <input type="text" inputMode="decimal" readOnly={readOnly} className="focus-ring h-11 w-full rounded-md border border-black/10 bg-white px-3 tabular-nums read-only:bg-slate-100 read-only:text-ink/70"
      aria-invalid={invalid || !!ariaInvalid} aria-describedby={[ariaDescribedBy, invalid ? errorId : undefined].filter(Boolean).join(" ") || undefined} value={draft ?? (Number.isFinite(value) ? value.toFixed(2) : "")} onFocus={() => {
        if(readOnly)return;
        if (draft !== null && !Number.isFinite(value)) return;
        setDraft(value === 0 || !Number.isFinite(value) ? "" : value.toFixed(2));
      }}
      onChange={e => setDraft(e.target.value)} onBlur={() => {
        if(readOnly)return;
        const raw = (draft ?? String(value)).trim();
        // Shift the decimal text before rounding; binary multiplication can move a half-cent below its boundary.
        const number = raw === "" ? 0 : /^[-+]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/.test(raw) ? Math.round(Number(`${raw.replaceAll(",", "")}e2`)) / 100 : Number.NaN;
        setInvalid(!Number.isFinite(number));
        change?.(Number.isFinite(number) ? number : Number.NaN);
        if (Number.isFinite(number)) setDraft(null);
      }} /></label>
    {invalid && <p id={errorId} role="alert" className="mt-1 text-pretty text-sm text-clay">กรอกตัวเลขให้ถูกต้อง</p>}
  </div>;
}
