import { useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import { isSelfNameUpdateResult, parseProfileName } from "@/lib/admin-profile-name";

export function SuperAdminNameForm({ userId, name, busy, onBusyChange, onSaved }: {
  userId: string; name: string; busy: boolean; onBusyChange: (busy: boolean) => void; onSaved: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const [savedName, setSavedName] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const normalizedName = parseProfileName(draft);
  return <form className="space-y-3" aria-busy={busy} onSubmit={async event => {
    event.preventDefault();
    if (busy || lock.current || !normalizedName) return;
    lock.current = true;
    onBusyChange(true); setError(null); setSaved(false);
    try {
      const response = await authFetch("/api/lanflow/admin/self-name", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: normalizedName }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.errorMessage === "string" && data.errorMessage ? data.errorMessage : "บันทึกชื่อไม่สำเร็จ");
      if (!isSelfNameUpdateResult(data, userId, normalizedName)) throw new Error("ระบบไม่ตอบกลับชื่อบัญชีตามที่บันทึก");
      onSaved(data.name); setDraft(data.name); setSavedName(data.name); setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "บันทึกชื่อไม่สำเร็จ");
    } finally { lock.current = false; onBusyChange(false); }
  }}>
    <h3 className="font-bold text-ink">ชื่อบัญชี Super Admin</h3>
    <label className="grid gap-1 text-sm font-semibold">ชื่อบัญชี
      <input required maxLength={200} value={draft} disabled={busy} aria-invalid={!!error} aria-describedby={error ? "self-name-error" : undefined}
        onChange={event => { setDraft(event.target.value); setError(null); setSaved(false); }} className="focus-ring h-10 rounded-md border border-black/15 px-3" />
    </label>
    {error && <p id="self-name-error" role="alert" className="text-sm text-rose-700">{error}</p>}
    {saved && <p role="status" className="text-sm text-leaf">บันทึกชื่อแล้ว</p>}
    <button type="submit" disabled={busy || !normalizedName || normalizedName === savedName} className="focus-ring h-10 rounded-md bg-commit px-3 text-sm font-bold text-white disabled:opacity-50">{busy ? "กำลังบันทึก..." : "บันทึกชื่อบัญชี"}</button>
  </form>;
}
