"use client";

import { useEffect, useRef, useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { Camera, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { parseCashCountOcrResponse } from "@/lib/cash-count-validation";

export type BankCapture = { file: File; evidenceId: string; amount: number; confirmed: boolean };

export function BankBalanceCapture({ sessionId, slotId, label, value, onChange, onBusy, onRemove }: {
  sessionId: string; slotId: string; label: string; value: BankCapture | null; onChange: (value: BankCapture | null) => void;
  onBusy: (busy: boolean) => void;
  onRemove: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const request = useRef(0);
  const cameraRequest = useRef(0);
  const capturePending = useRef(false);
  const [camera, setCamera] = useState(false);
  const [media, setMedia] = useState<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [takingPhoto, setTakingPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => () => { request.current++; cameraRequest.current++; stream.current?.getTracks().forEach((track) => track.stop()); }, []);
  useEffect(() => {
    if (video.current) video.current.srcObject = media;
  }, [media]);

  function stopCamera() {
    cameraRequest.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setMedia(null); setCameraReady(false); setCamera(false);
  }
  function closeCamera() { stopCamera(); onBusy(!value); }
  async function openCamera() {
    const run = ++cameraRequest.current;
    setError(null); setCameraReady(false); onBusy(true);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError(!window.isSecureContext ? "เปิดกล้องได้ผ่าน HTTPS เท่านั้น กรุณาเปิดเว็บไซต์ผ่านลิงก์ที่ปลอดภัย" : "เบราว์เซอร์นี้เปิดกล้องไม่ได้ กรุณาเปิดเว็บไซต์ใน Chrome หรือ Safari รุ่นปัจจุบัน");
      onBusy(!value); return;
    }
    setCamera(true);
    try {
      let current: MediaStream;
      try {
        current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      } catch (cause) {
        if (run !== cameraRequest.current) return;
        if (!(cause instanceof DOMException) || cause.name !== "OverconstrainedError") throw cause;
        current = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (run !== cameraRequest.current) { current.getTracks().forEach((track) => track.stop()); return; }
      stream.current = current; setMedia(current);
    } catch (cause) {
      if (run !== cameraRequest.current) return;
      stopCamera(); onBusy(!value); setError(cameraErrorMessage(cause));
    }
  }
  useEffect(() => {
    if (!value) return;
    const url = URL.createObjectURL(value.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);
  async function capture() {
    if (!video.current || !cameraReady || busy || capturePending.current) return;
    if (!stream.current?.active || video.current.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      stopCamera(); onBusy(!value); setError("กล้องหยุดทำงาน กรุณาเปิดกล้องแล้วถ่ายใหม่"); return;
    }
    const cameraRun = cameraRequest.current;
    capturePending.current = true; setTakingPhoto(true);
    let file: File;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.current.videoWidth; canvas.height = video.current.videoHeight;
      const context = canvas.getContext("2d");
      if (!canvas.width || !canvas.height || !context) throw new Error("camera frame unavailable");
      context.drawImage(video.current, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (cameraRun !== cameraRequest.current) return;
      if (!blob) throw new Error("camera image unavailable");
      file = new File([blob], "bank-balance.jpg", { type: "image/jpeg" });
    } catch {
      if (cameraRun === cameraRequest.current) setError("ถ่ายรูปไม่สำเร็จ กรุณาลองถ่ายอีกครั้ง");
      return;
    } finally { capturePending.current = false; setTakingPhoto(false); }
    const run = ++request.current;
    stopCamera(); onChange(null); setBusy(true); onBusy(true); setError(null);
    let readable = false;
    try {
      const form = new FormData(); form.set("image", file); form.set("sessionId", sessionId); form.set("slotId", slotId);
      const response = await authFetch("/api/lanflow/cash-counts/ocr", { method: "POST", body: form });
      await assertApiResponse(response);
      const result = parseCashCountOcrResponse(await response.json());
      if (!result) throw new Error("ผลอ่านยอดไม่ถูกต้อง กรุณาถ่ายใหม่");
      if (run === request.current) onChange({ file, evidenceId: result.evidenceId, amount: result.amount, confirmed: false });
      readable = true;
    } catch (cause) {
      if (run === request.current) setError(cause instanceof Error ? cause.message : "อ่านยอดไม่สำเร็จ กรุณาถ่ายใหม่");
    } finally {
      if (run === request.current) { setBusy(false); onBusy(!readable); }
    }
  }
  const button = "focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-river px-3 text-sm font-semibold text-white disabled:opacity-50";
  return <section className="mt-4 space-y-3 rounded-lg border border-black/10 p-4">
    <h3 className="text-balance font-bold tabular-nums">{label} = {value ? `${value.amount.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท` : "ยังไม่อ่านยอด"}</h3>
    <p className="text-pretty text-sm text-ink/65">ถ่ายบัญชีเดียวให้เห็นยอดชัดเจน ยอดอ่านอย่างเดียว หากอ่านผิดให้ถ่ายใหม่</p>
    {value && <><div className="flex flex-wrap items-start gap-4">
      {/* Local camera blob only; never an external image URL. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {preview && <img src={preview} alt="รูปยอดบัญชีที่ถ่าย" className="max-h-64 max-w-full rounded-md object-contain" />}
    </div><label className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm font-semibold", value.confirmed ? "border-leaf bg-mint/45 text-leaf" : "border-river/30 bg-river/5 text-ink")}>
      <input type="checkbox" className="focus-ring size-5 shrink-0 accent-leaf" checked={value.confirmed} onChange={(event) => onChange({ ...value, confirmed: event.target.checked })} />ยอดตรงกับรูป
    </label></>}
    <div className="flex flex-wrap gap-2"><button className={button} type="button" disabled={busy} onClick={() => void openCamera()}><Camera size={18} aria-hidden="true" />{busy ? "กำลังอ่านยอด…" : value || error ? "ถ่ายใหม่" : "ถ่ายยอดบัญชี"}</button>
      <button className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-clay px-3 text-sm font-semibold text-white" type="button" aria-label={`ลบ${label}`} onClick={onRemove}><Trash2 size={18} aria-hidden="true" />ลบ</button></div>
    {error && <p role="alert" className="text-pretty text-sm text-clay">{error}</p>}
    {camera && <ModalShell title="ถ่ายยอดบัญชี" onClose={closeCamera} nativeModal renderInPortal closeOnEscape>
      <div className="relative overflow-hidden rounded-lg bg-black">
        <video ref={video} autoPlay playsInline muted aria-label="ภาพจากกล้องสำหรับถ่ายยอดบัญชี" onPlaying={() => setCameraReady(Boolean(video.current?.videoWidth))} className="block h-[min(60dvh,32rem)] w-full object-contain" />
        {!cameraReady && <p role="status" className="absolute inset-x-0 top-4 text-center text-sm text-white">กำลังเปิดกล้อง… หากมีคำขอสิทธิ์ กรุณากดอนุญาต</p>}
        <button type="button" className={cn(button, "absolute bottom-4 left-1/2 -translate-x-1/2 shadow-lg")} disabled={!cameraReady || takingPhoto || busy} onClick={() => void capture()}><Camera size={18} aria-hidden="true" />{takingPhoto ? "กำลังถ่าย…" : "ถ่ายรูป"}</button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-clay">{error}</p>}
    </ModalShell>}
  </section>;
}

function cameraErrorMessage(cause: unknown) {
  const name = cause instanceof DOMException ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "ยังไม่ได้รับอนุญาตให้ใช้กล้อง กรุณาอนุญาตกล้องสำหรับเว็บไซต์นี้ในเบราว์เซอร์และการตั้งค่าอุปกรณ์ แล้วลองใหม่";
  if (name === "NotFoundError") return "ไม่พบกล้องที่พร้อมใช้งาน กรุณาตรวจสอบกล้องของอุปกรณ์ แล้วลองใหม่";
  if (name === "NotReadableError" || name === "AbortError") return "เริ่มกล้องไม่ได้ กรุณาปิดแอปหรือแท็บอื่นที่ใช้กล้อง แล้วลองใหม่";
  if (name === "OverconstrainedError") return "กล้องไม่รองรับการตั้งค่านี้ กรุณาลองใหม่หรือตรวจสอบกล้องของอุปกรณ์";
  return "เปิดกล้องไม่สำเร็จ กรุณาลองใหม่หรือตรวจสอบการตั้งค่ากล้องของอุปกรณ์";
}
