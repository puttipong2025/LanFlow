"use client";

import type { PhoneCountry } from "@/lib/phone";

export function PhoneCountrySelect({ id, value, onChange, disabled }: {
  id: string; value: PhoneCountry; onChange: (country: PhoneCountry) => void; disabled?: boolean;
}) {
  return <label htmlFor={id} className="grid gap-1 text-sm font-semibold">
    ประเทศของเบอร์โทร
    <select id={id} value={value} disabled={disabled} onChange={event => onChange(event.target.value as PhoneCountry)}
      className="focus-ring h-11 w-full rounded-md border border-black/15 bg-white px-3 text-ink disabled:opacity-60">
      <option value="TH">ไทย (+66)</option>
      <option value="LA">ลาว (+856)</option>
    </select>
  </label>;
}
