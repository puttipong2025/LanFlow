"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Send } from "lucide-react";
import { toast } from "sonner";

import { ModalShell } from "@/components/shared/ModalShell";
import type { TelegramConfig } from "@/lib/telegram-badge";
import { authFetch } from "@/lib/auth-fetch";
import { isNetworkCancellation } from "@/lib/network-abort";
import { formatBangkokDateTime } from "@/lib/bangkok-date";

type EditableConfig = TelegramConfig & { botToken: string };

function parseError(payload: unknown, fallback: string) {
  if (
    payload &&
    typeof payload === "object" &&
    "errorMessage" in payload &&
    typeof payload.errorMessage === "string"
  ) {
    return payload.errorMessage;
  }
  return fallback;
}

export function TelegramBadgeConfigModal({
  onClose,
}: {
  onClose: () => void;
}) {
  const [config, setConfig] = useState<EditableConfig | null>(null);
  const [busyAction, setBusyAction] = useState<"save" | "test" | null>(null);
  const [loadError, setLoadError] = useState("");
  const actionLockRef = useRef(false);

  useEffect(() => {
    let active = true;
    void authFetch("/api/lanflow/telegram-badge/config", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(parseError(payload, "โหลดการตั้งค่าไม่สำเร็จ"));
        }
        if (active) setConfig({ ...payload, botToken: "" });
      })
      .catch((error) => {
        if (active) {
          setLoadError(
            error instanceof Error ? error.message : "โหลดการตั้งค่าไม่สำเร็จ",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  function patchConfig(patch: Partial<EditableConfig>) {
    setConfig((current) => (current ? { ...current, ...patch } : current));
  }

  async function saveConfig() {
    if (!config) throw new Error("ยังโหลดการตั้งค่าไม่สำเร็จ");
    const response = await authFetch("/api/lanflow/telegram-badge/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        enabled: config.enabled,
        chatId: config.chatId,
        startTime: config.startTime,
        endTime: config.endTime,
        intervalMinutes: config.intervalMinutes,
        botToken: config.botToken,
      }),
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(parseError(payload, "บันทึกการตั้งค่าไม่สำเร็จ"));
    }
    setConfig({ ...payload, botToken: "" });
  }

  async function handleSave() {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyAction("save");
    try {
      await saveConfig();
      toast.success("บันทึกการแจ้งเตือน Telegram แล้ว");
    } catch (error) {
      if (!isNetworkCancellation(error)) {
        toast.error(
          error instanceof Error ? error.message : "บันทึกการตั้งค่าไม่สำเร็จ",
        );
      }
    } finally {
      actionLockRef.current = false;
      setBusyAction(null);
    }
  }

  async function handleTest() {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyAction("test");
    try {
      await saveConfig();
      const response = await authFetch("/api/lanflow/telegram-badge/test", {
        method: "POST",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(parseError(payload, "ส่งข้อความทดสอบไม่สำเร็จ"));
      }
      toast.success("ส่งข้อความทดสอบแล้ว");
    } catch (error) {
      if (!isNetworkCancellation(error)) {
        toast.error(
          error instanceof Error ? error.message : "ส่งข้อความทดสอบไม่สำเร็จ",
        );
      }
    } finally {
      actionLockRef.current = false;
      setBusyAction(null);
    }
  }
  function handleClose() { if (!actionLockRef.current) onClose(); }

  return (
    <ModalShell
      title="ตั้งค่าการแจ้งเตือน Telegram" subtitle="เตือนรับ–จ่ายสุทธิสะสมต่ำกว่าเกณฑ์กลุ่มเงิน"
      onClose={handleClose}
      nativeModal
      closeOnEscape
      closeDisabled={busyAction !== null}
    >
      {loadError ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {loadError}
        </div>
      ) : !config ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink/60">
          <LoaderCircle className="animate-spin" size={18} />
          กำลังโหลดการตั้งค่า
        </div>
      ) : (
        <div className="space-y-5">
          <label className="flex items-center justify-between gap-4 rounded-md border border-black/10 bg-field p-4">
            <span>
              <span className="block text-sm font-bold text-ink">
                เปิดใช้การแจ้งเตือน
              </span>
              <span className="block text-xs text-ink/60">
                เมื่อเปิด ระบบจะเริ่มตรวจรอบแรกหลัง 10 นาที
              </span>
            </span>
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(event) => patchConfig({ enabled: event.target.checked })}
              className="h-5 w-5 accent-leaf"
            />
          </label>

          <h3 className="text-sm font-bold text-ink">Telegram</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-semibold text-ink">
              Bot Token
              <input
                type="password"
                autoComplete="new-password"
                value={config.botToken}
                onChange={(event) => patchConfig({ botToken: event.target.value })}
                placeholder={
                  config.tokenConfigured
                    ? "ตั้งค่าแล้ว — เว้นว่างเพื่อใช้ Token เดิม"
                    : "Token จาก BotFather"
                }
                className="focus-ring mt-1 h-10 w-full rounded-md border border-black/15 bg-white px-3 font-normal"
              />
            </label>
            <label className="space-y-1 text-sm font-semibold text-ink">
              Chat ID
              <input
                type="text"
                value={config.chatId}
                onChange={(event) => patchConfig({ chatId: event.target.value })}
                placeholder="เช่น -1001234567890"
                className="focus-ring mt-1 h-10 w-full rounded-md border border-black/15 bg-white px-3 font-normal"
              />
            </label>
          </div>

          <h3 className="text-sm font-bold text-ink">ตารางเวลา</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="text-sm font-semibold text-ink">
              เวลาเริ่ม
              <input
                type="time"
                value={config.startTime}
                onChange={(event) => patchConfig({ startTime: event.target.value })}
                className="focus-ring mt-1 h-10 w-full rounded-md border border-black/15 bg-white px-3 font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-ink">
              เวลาสิ้นสุด
              <input
                type="time"
                value={config.endTime}
                onChange={(event) => patchConfig({ endTime: event.target.value })}
                className="focus-ring mt-1 h-10 w-full rounded-md border border-black/15 bg-white px-3 font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-ink">
              ระยะห่าง (นาที)
              <input
                type="number"
                min={10}
                max={240}
                step={1}
                value={config.intervalMinutes}
                onChange={(event) =>
                  patchConfig({ intervalMinutes: Number(event.target.value) })
                }
                className="focus-ring mt-1 h-10 w-full rounded-md border border-black/15 bg-white px-3 font-normal"
              />
            </label>
          </div>

          <p className="rounded-md bg-field p-4 text-sm text-ink/70">
            ใช้กลุ่มสาขาและเกณฑ์เดียวกับการแจ้งเตือนเงินต่ำกว่าเกณฑ์ในแอป
            ตั้งค่าเกณฑ์ได้ในจัดการระบบ · การตั้งค่าแจ้งเตือน · เงินต่ำกว่าเกณฑ์
          </p>
          <p className="text-xs text-ink/60">
            ส่งชื่อสาขา รับ–จ่ายสุทธิสะสม เกณฑ์ขั้นต่ำ และเวลาข้อมูล
            เฉพาะสาขาที่ข้อมูลพร้อมและยอดต่ำกว่าเกณฑ์ โดยเตือนซ้ำตามรอบที่ตั้งไว้
            หากไม่มีสาขาเข้าเงื่อนไขจะไม่ส่งข้อความ
          </p>

          <section className="rounded-md border border-black/10 bg-field p-4">
            <h3 className="text-sm font-bold text-ink">ผลการทำงานล่าสุด</h3>
            <dl className="mt-2 grid gap-2 text-xs text-ink/65 sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-ink/80">ส่งสำเร็จล่าสุด</dt>
                <dd>
                  {config.lastSuccessAt
                    ? formatBangkokDateTime(config.lastSuccessAt)
                    : "ยังไม่มี"}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-ink/80">ตรวจล่าสุด</dt>
                <dd>
                  {config.lastAttemptAt
                    ? formatBangkokDateTime(config.lastAttemptAt)
                    : "ยังไม่มี"}
                </dd>
              </div>
              {config.lastError && (
                <div className="sm:col-span-2">
                  <dt className="font-semibold text-red-700">ข้อผิดพลาดล่าสุด</dt>
                  <dd className="text-red-700">{config.lastError}</dd>
                </div>
              )}
            </dl>
          </section>

          <div className="modal-actions flex flex-col-reverse gap-2 border-t border-black/10 pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={handleClose}
              disabled={busyAction !== null}
              className="focus-ring rounded-md bg-actionSecondary px-4 py-2 text-sm font-semibold text-white hover:bg-actionSecondary/90 disabled:opacity-50"
            >
              ปิด
            </button>
            <button
              type="button"
              onClick={handleTest}
              disabled={busyAction !== null}
              className="focus-ring flex items-center justify-center gap-2 rounded-md bg-telegram px-4 py-2 text-sm font-semibold text-white hover:bg-telegram/90 disabled:opacity-50"
            >
              {busyAction === "test" ? (
                <LoaderCircle className="animate-spin" size={16} />
              ) : (
                <Send size={16} />
              )}
              ทดสอบการส่ง
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={busyAction !== null}
              className="focus-ring flex items-center justify-center gap-2 rounded-md bg-commit px-4 py-2 text-sm font-semibold text-white hover:bg-commit/90 disabled:opacity-50"
            >
              {busyAction === "save" && (
                <LoaderCircle className="animate-spin" size={16} />
              )}
              บันทึก
            </button>
          </div>
        </div>
      )}
    </ModalShell>
  );
}
