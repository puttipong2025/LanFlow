import { useMasterLifetime } from "@/hooks/useMasterLifetime";
import { useRef, useState } from "react";

export function useMasterSubmission<T>(save: (value: T) => Promise<unknown>) {
  const alive = useMasterLifetime();
  const busyRef = useRef(false);
  const pending = useRef<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  async function submit(value: T) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    pending.current ??= value;
    try {
      await save(pending.current);
      if (!alive.current) return;
      pending.current = null;
      setUncertain(false);
    } catch (cause) {
      if (!alive.current) return;
      const code = cause && typeof cause === "object" && "code" in cause ? String(cause.code) : "";
      const definite = /^(22|23|40|42|P0)/.test(code);
      if (definite) pending.current = null;
      setUncertain(!definite);
      setError((cause instanceof Error ? cause.message : "บันทึกไม่สำเร็จ")
        + (definite ? "" : " — ยังไม่ทราบผล กดตรวจผลอีกครั้งเพื่อใช้คำสั่งเดิม"));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return { busy, error, uncertain, locked: busy || uncertain, submit };
}
