"use client";

import { useId, useRef, useState } from "react";

import { ModalShell } from "@/components/shared/ModalShell";
import { formatPayrollCurrency } from "@/lib/time-tracking/format";
import { isPayrollNote, PAYROLL_NOTE_ERROR } from "@/lib/time-tracking/validation";
import type { Location } from "@/types";

export function ExpenseLocationChangeModal({
  locations,
  paymentAmount,
  amountLabel,
  primaryLocationId,
  currentLocationId,
  blockedReason,
  onClose,
  onSubmit,
}: {
  locations: Location[];
  paymentAmount: number;
  amountLabel: string;
  primaryLocationId?: string | null;
  currentLocationId?: string | null;
  blockedReason?: string | null;
  onClose: () => void;
  onSubmit: (locationId: string | null, comment: string) => Promise<boolean>;
}) {
  const fieldId = useId();
  const submitting = useRef(false);
  const orderedLocations = [...locations].sort((a, b) =>
    a.id === primaryLocationId ? -1 : b.id === primaryLocationId ? 1 : 0
  );
  const initialLocationId = currentLocationId && locations.some((item) => item.id === currentLocationId)
    ? currentLocationId
    : primaryLocationId && locations.some((item) => item.id === primaryLocationId)
      ? primaryLocationId
      : locations[0]?.id ?? "";
  const [locationId, setLocationId] = useState(initialLocationId);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validComment = isPayrollNote(comment);
  const missingLocation = locationId !== "" && locationId !== "__central_outside_system__"
    && !locations.some(item => item.id === locationId);
  const warning = blockedReason || (missingLocation ? "สาขาที่เลือกไม่พร้อมใช้งาน กรุณาเลือกวิธีจ่ายใหม่" : error);
  const disabled = saving || !!blockedReason || missingLocation || !locationId || !validComment;

  async function submit() {
    if (disabled || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      const success = await onSubmit(locationId === "__central_outside_system__" ? null : locationId, comment);
      if (!success) setError("บันทึกวิธีจ่ายไม่สำเร็จ กรุณาลองใหม่");
    } catch (submitError) {
      console.error("Failed to change expense location:", submitError);
      setError(submitError instanceof Error ? submitError.message : "บันทึกวิธีจ่ายไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <ModalShell
      title="เลือกวิธีจ่าย"
      onClose={onClose}
      nativeModal
      closeOnEscape
      closeDisabled={saving}
      size="compact"
    >
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }} aria-busy={saving}>
        <div className="mt-5 rounded-lg border border-mint bg-mint/30 px-3 py-3">
          <p className="text-pretty text-xs font-semibold text-ink/60">{amountLabel}</p>
          <p className="mt-1 tabular-nums text-lg font-bold text-ink">{formatPayrollCurrency(paymentAmount)}</p>
        </div>
        <label className="mt-4 block text-sm font-semibold text-ink" htmlFor={`${fieldId}-location`}>วิธีจ่าย</label>
        <select
          id={`${fieldId}-location`}
          value={missingLocation ? "" : locationId}
          onChange={(event) => setLocationId(event.target.value)}
          disabled={saving}
          className="mt-2 w-full rounded-md border border-black/15 bg-white px-3 py-2"
        >
          <option value="" disabled>เลือกวิธีจ่าย</option>
          {orderedLocations.map((location) => (
            <option key={location.id} value={location.id}>{location.name}{location.id === primaryLocationId ? " (สาขาหลัก)" : ""}</option>
          ))}
          <option value="__central_outside_system__">จ่ายนอกระบบ (ไม่เพิ่มรับ–จ่าย)</option>
        </select>
        {locationId === "__central_outside_system__" && <p className="mt-2 text-pretty text-xs text-ink/65">ชำระส่วนต่างนอกระบบ ไม่สร้างรายการรับ–จ่ายของสาขา</p>}
        <label className="mt-4 block text-sm font-semibold text-ink" htmlFor={`${fieldId}-comment`}>
          หมายเหตุ (ถ้ามี)
        </label>
        <textarea
          id={`${fieldId}-comment`}
          aria-invalid={!validComment}
          aria-describedby={validComment ? undefined : `${fieldId}-comment-error`}
          rows={3}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          disabled={saving}
          className="mt-2 w-full rounded-md border border-black/15 px-3 py-2"
        />
        {!validComment && <p id={`${fieldId}-comment-error`} role="alert" className="mt-1 text-sm text-danger">{PAYROLL_NOTE_ERROR}</p>}
        {warning && <p role="alert" className="mt-3 text-sm font-semibold text-danger">{warning}</p>}
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-md bg-actionSecondary px-4 py-2 text-sm font-bold text-white hover:bg-actionSecondary/90"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={disabled}
            className="rounded-md bg-commit px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก..." : "อนุมัติ"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
