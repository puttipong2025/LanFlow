"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

type AlertDialogProps = {
  open: boolean;
  title: string;
  description: string;
  cancelLabel?: string | null;
  busy?: boolean;
  confirmDisabled?: boolean;
  confirmClassName?: string;
  cancelClassName?: string;
  onCancel: () => void;
  onClosed?: () => void;
  children?: ReactNode;
} & (
  | { confirmLabel: string; onConfirm: () => void }
  | { confirmLabel: null; onConfirm?: never }
);

export function AlertDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "ยกเลิก",
  busy = false,
  confirmDisabled = false,
  confirmClassName,
  cancelClassName,
  onCancel,
  onConfirm,
  onClosed,
  children,
}: AlertDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasBusyRef = useRef(busy);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const wasBusy = wasBusyRef.current;
    wasBusyRef.current = busy;
    const dialog = dialogRef.current;
    if (
      !wasBusy
      || busy
      || !open
      || !dialog?.open
      || dialog.contains(document.activeElement)
    ) return;
    (cancelButtonRef.current ?? confirmButtonRef.current)?.focus();
  }, [busy, open]);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClose={() => {
        previousFocusRef.current?.focus();
        previousFocusRef.current = null;
        onClosed?.();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-black/10 bg-white p-0 text-ink shadow-xl backdrop:bg-ink/50"
    >
      <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <h3 id={titleId} className="text-balance text-lg font-bold">
          {title}
        </h3>
        <p id={descriptionId} className="mt-2 text-pretty text-sm text-ink/70">
          {description}
        </p>
        {children}
        <div className="mt-5 flex justify-end gap-2">
          {cancelLabel && (
            <button
              autoFocus
              ref={(button) => {
                cancelButtonRef.current = button;
                if (button) button.autofocus = true;
              }}
              type="button"
              disabled={busy}
              onClick={onCancel}
              className={cn("focus-ring rounded-md border border-black/10 bg-actionSecondary/90 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50", cancelClassName)}
            >
              {cancelLabel}
            </button>
          )}
          {confirmLabel && (
            <button
              autoFocus={!cancelLabel}
              ref={(button) => {
                confirmButtonRef.current = button;
                if (button) button.autofocus = !cancelLabel;
              }}
              type="button"
              disabled={busy || confirmDisabled}
              onClick={onConfirm}
              className={cn(
                "focus-ring inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-50",
                confirmClassName ?? "bg-clay",
              )}
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
