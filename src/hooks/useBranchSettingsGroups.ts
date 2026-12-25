"use client";
import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authFetch } from "@/lib/auth-fetch";
import { parseBranchSettingsState, parseGroupCommand, type BranchSettingsState, type GroupCommand } from "@/lib/lanflow/branch-settings-groups";
import { rememberPurchaseUi } from "@/lib/lanflow/purchase-ui-cache";
import { rememberKipSettings } from "@/lib/currency/settings-cache";
import { rememberFscSettings } from "@/lib/rubber-bills/fsc-settings";

const endpoint = "/api/lanflow/admin/branch-settings-groups";
export function useBranchSettingsGroups(owner: string) {
  const cache = useQueryClient(), flight = useRef(false), key = `lanflow:branch-settings-command:${owner}`;
  const [pending, setPending] = useState<GroupCommand | null>(() => {
    try { return parseGroupCommand(JSON.parse(localStorage.getItem(key) ?? "null")); } catch { return null; }
  });
  const pendingRef = useRef(pending);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const read = useCallback(async () => {
    const response = await authFetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = await response.json().catch(() => null), state = parseBranchSettingsState(body);
    if (!response.ok || !state) throw Error(body?.error ?? "โหลดกลุ่มตั้งค่าสาขาไม่สำเร็จ");
    return state;
  }, []);
  const query = useQuery({ queryKey: ["branchSettingsGroups", owner], queryFn: read });
  function clear() {
    // Cleanup is optional after a definite receipt or rejection. A storage
    // failure must not turn a known server outcome back into an unknown write.
    try { localStorage.removeItem(key); } catch { /* Retained receipts can be checked again on a later load. */ }
    pendingRef.current = null; setPending(null);
  }
  function accept(state: BranchSettingsState) {
    for (const location of state.locations) {
      rememberPurchaseUi(owner, location.id, location.purchaseUi);
      rememberKipSettings(owner, location.id, location.kipSettings);
      rememberFscSettings(owner, location.id, location.fscSettings);
    }
    clear(); setError(null); setSaved(true);
    // An idempotent receipt may be older than another tab's current state.
    void query.refetch(); void cache.invalidateQueries({ queryKey: ["locations"] }).catch(() => {});
  }
  async function check(command: GroupCommand) {
    const response = await authFetch(`${endpoint}?requestId=${command.requestId}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw Error(body?.error ?? "ยังตรวจผลคำสั่งไม่ได้");
    if (body?.receipt === null) return false;
    const state = parseBranchSettingsState(body?.receipt?.state);
    if (!state || body.receipt.requestId !== command.requestId) throw Error("ยังตรวจผลคำสั่งไม่ได้");
    accept(state); return true;
  }
  async function run(command: GroupCommand, retry = false) {
    if (flight.current || pendingRef.current && !retry) return false;
    flight.current = true; setBusy(true); setError(null);
    try {
      const serialized = JSON.stringify(command);
      localStorage.setItem(key, serialized);
      if (localStorage.getItem(key) !== serialized) throw Error("เก็บคำสั่งก่อนบันทึกไม่สำเร็จ");
      pendingRef.current = command; setPending(command);
      const response = await authFetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: serialized, signal: AbortSignal.timeout(15_000) });
      const body = await response.json().catch(() => null), state = parseBranchSettingsState(body?.state);
      if (response.ok && state && body.requestId === command.requestId) { accept(state); return true; }
      if (response.status >= 400 && response.status < 500) {
        clear(); setError(body?.error ?? "บันทึกกลุ่มไม่สำเร็จ");
        void query.refetch(); return false;
      }
      throw Error("ยังยืนยันผลบันทึกไม่ได้");
    } catch (reason) {
      if (pendingRef.current) {
        try { if (await check(command)) return true; } catch { /* Keep exact command for explicit recovery. */ }
        setError("ยังยืนยันผลบันทึกไม่ได้ กรุณาตรวจผลคำสั่ง หรือลองคำสั่งเดิมอีกครั้ง");
      } else setError(reason instanceof Error ? reason.message : "เก็บคำสั่งไม่สำเร็จ");
      return false;
    } finally { flight.current = false; setBusy(false); }
  }
  async function recover(retry = false) {
    const command = pendingRef.current;
    if (!command || flight.current) return false;
    if (retry) return run(command, true);
    flight.current = true; setBusy(true); setError(null);
    try {
      if (await check(command)) return true;
      setError("ยังไม่พบผลบันทึก สามารถลองคำสั่งเดิมอีกครั้งได้"); return false;
    } catch { setError("ยังตรวจผลคำสั่งไม่ได้ กรุณาลองตรวจอีกครั้ง"); return false; }
    finally { flight.current = false; setBusy(false); }
  }
  return { ...query, busy, error, pending, saved, run, recover, clearError: () => setError(null) };
}
