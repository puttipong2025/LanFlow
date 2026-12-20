"use client";

import { useEffect, useRef, useState } from "react";

export default function AuthRecoveryDialog({ onReconnect }: { onReconnect: () => Promise<boolean> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={dialogRef} onCancel={(event) => event.preventDefault()} aria-labelledby="auth-recovery-title"
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-lg bg-white p-5 text-ink shadow-lg backdrop:bg-black/30">
      <h2 id="auth-recovery-title" className="font-semibold">ยังยืนยันตัวตนไม่ได้</h2>
      <p className="mt-2 text-sm">ข้อมูลที่กรอกยังอยู่ กรุณาเชื่อมต่อใหม่เพื่อทำรายการต่อ</p>
      <button type="button" disabled={checking} onClick={async () => {
        setChecking(true);
        try { await onReconnect(); } finally { setChecking(false); }
      }} className="focus-ring mt-4 min-h-11 rounded-md bg-leaf px-4 py-2 text-white disabled:opacity-50">
        {checking ? "กำลังตรวจสอบ…" : "ลองเชื่อมต่อใหม่"}
      </button>
    </dialog>
  );
}
