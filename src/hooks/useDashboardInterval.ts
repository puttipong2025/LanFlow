"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { isDashboardInterval } from "@/lib/dashboard-freshness";
import { isNetworkCancellation } from "@/lib/network-abort";

const INTERVAL_API = "/api/lanflow/dashboard/config/interval";

async function readMinutes(response: Response) {
  await assertApiResponse(response);
  const data = await response.json();
  if (!isDashboardInterval(data?.intervalMinutes)) throw new Error("ข้อมูลรอบคำนวณไม่ถูกต้อง");
  return data.intervalMinutes;
}

export function useDashboardInterval(enabled: boolean, refreshing: boolean) {
  const [minutes, setMinutes] = useState<number | "" | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);

  // The interval is global. Only changes to connectivity or access invalidate an edit.
  useLayoutEffect(() => {
    setMinutes(null);
    setFailed(false);
    setSaving(false);
    if (!enabled) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    void authFetch(INTERVAL_API, { cache: "no-store", signal })
      .then(readMinutes)
      .then(value => { if (!signal.aborted) setMinutes(value); })
      .catch(() => { if (!signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      request.current = null;
    };
  }, [enabled, attempt]);

  const valid = isDashboardInterval(minutes);
  const canSave = enabled && valid && !refreshing && !saving;
  async function save() {
    const signal = request.current?.signal;
    if (!canSave || !signal || signal.aborted) return;
    setSaving(true);
    try {
      const saved = await readMinutes(await authFetch(INTERVAL_API, {
        method: "PUT", signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intervalMinutes: minutes }),
      }));
      if (signal.aborted) return;
      if (saved !== minutes) throw new Error("ระบบยังไม่ยืนยันรอบคำนวณที่บันทึก");
      toast.success("บันทึกรอบคำนวณ Dashboard แล้ว");
    } catch (error) {
      if (!signal.aborted && !isNetworkCancellation(error)) {
        toast.error(error instanceof Error ? error.message : "บันทึกรอบคำนวณไม่สำเร็จ");
      }
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  return { minutes, setMinutes, valid, canSave, saving, save, failed, retry: () => setAttempt(n => n + 1) };
}
