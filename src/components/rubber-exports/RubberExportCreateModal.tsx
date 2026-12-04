"use client";
import { usePurchaseCopy } from "@/lib/purchase-product-context";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { ModalShell } from "@/components/shared/ModalShell";
import { RubberExportLoadingModal } from "@/components/rubber-exports/RubberExportLoadingModal";
import type {
  RubberExportAvailableBill,
  RubberExportPreview,
} from "@/types/rubber-exports";
import { formatRubberAge, RUBBER_EXPORT_PRICE_FORMULAS } from "@/lib/rubber-exports/rubber-export-presentation";

export type RubberExportPreviewDisplay = Pick<
  RubberExportPreview,
  "itemCount" | "originalWeightTotal" | "rubberValueTotal" | "averagePrice"
  | "averageAgeHours" | "oldestAgeHours" | "estimatedAgeItemCount"
>;

function number(value: number) {
  return value.toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function RubberExportCreateModal({
  availableBills,
  mode = "create",
  initialSelectedIds = [],
  initialPreview = null,
  onPreview,
  onSubmit,
  onClose,
}: {
  availableBills: RubberExportAvailableBill[];
  mode?: "create" | "edit";
  initialSelectedIds?: string[];
  initialPreview?: RubberExportPreviewDisplay | null;
  onPreview: (reportItemIds: string[], signal?: AbortSignal) => Promise<RubberExportPreview>;
  onSubmit: (reportItemIds: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const copy = usePurchaseCopy();

  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelectedIds);
  const [preview, setPreview] = useState<RubberExportPreviewDisplay | null>(initialPreview);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewRequest = useRef(0);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewController = useRef<AbortController | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewController.current?.abort();
  }, []);

  async function changeSelection(reportItemIds: string[]) {
    const request = ++previewRequest.current;
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewController.current?.abort();
    setSelectedIds(reportItemIds);
    setPreview(null);
    setError(null);
    if (reportItemIds.length === 0) {
      setError("กรุณาเลือกอย่างน้อย 1 บิล");
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    previewController.current = controller;
    previewTimer.current = setTimeout(() => {
      void onPreview(reportItemIds, controller.signal).then((nextPreview) => {
        if (request === previewRequest.current && !controller.signal.aborted) setPreview(nextPreview);
      }).catch((caught) => {
        if (request === previewRequest.current && !controller.signal.aborted) {
          setError(caught instanceof Error ? caught.message : "โหลดตัวอย่างรายการไม่สำเร็จ");
        }
      }).finally(() => {
        if (request === previewRequest.current && !controller.signal.aborted) setLoading(false);
      });
    }, 250);
  }

  function toggle(reportItemId: string) {
    const next = selectedIds.includes(reportItemId)
      ? selectedIds.filter((id) => id !== reportItemId)
      : [...selectedIds, reportItemId];
    void changeSelection(next);
  }

  return (
    <>
      <ModalShell
        title={mode === "edit" ? copy("แก้รายการส่งออกยาง") : copy("สร้างรายการส่งออกยาง")}
        subtitle={mode === "edit"
          ? "เลือกรายการใหม่ทั้งชุด บิลที่ติ๊กออกจะถูกปลดล็อกเมื่อบันทึก"
          : "เลือกบิลที่ต้องการจองสำหรับรายการนี้"}
        onClose={onClose}
        closeDisabled={creating}
        size="wide"
      >
        <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-ink/70">
            เลือกแล้ว {selectedIds.length} จาก {availableBills.length} บิล
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={selectedIds.length === availableBills.length}
              onClick={() => void changeSelection(availableBills.map((bill) => bill.reportItemId))}
              className="focus-ring rounded-md bg-river px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              เลือกทั้งหมด
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => void changeSelection([])}
              className="focus-ring rounded-md bg-actionSecondary px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              ล้างที่เลือก
            </button>
          </div>
        </div>

        <div className="max-h-[45vh] overflow-auto rounded-md border border-black/10">
          <table className="min-w-full whitespace-nowrap text-sm">
            <thead className="sticky top-0 bg-mint">
              <tr>
                <th className="w-12 px-3 py-2 text-center">เลือก</th>
                <th className="px-3 py-2 text-left">วันที่บิล</th>
                <th className="px-3 py-2 text-left">เลขบิล</th>
                <th className="px-3 py-2 text-left">ลูกค้า</th>
                <th className="px-3 py-2 text-right">น้ำหนักสุทธิ</th>
                <th className="px-3 py-2 text-right">{copy("มูลค่ายาง")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {availableBills.map((bill) => (
                <tr key={bill.reportItemId}>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(bill.reportItemId)}
                      onChange={() => toggle(bill.reportItemId)}
                      aria-label={`เลือกบิล ${bill.billNo}`}
                      className="h-4 w-4 accent-leaf"
                    />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{bill.billDate}</td>
                  <td className="whitespace-nowrap px-3 py-2">{bill.billNo}</td>
                  <td className="px-3 py-2">{bill.customerName}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{number(bill.netWeight)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{number(bill.rubberValueAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {loading && <div className="flex items-center gap-2 text-sm text-ink/60"><Loader2 className="animate-spin" size={16} /> กำลังคำนวณตัวอย่างรายการ...</div>}
        {error && <div className="rounded-md bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}

        {preview && (
          <>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">จำนวนบิล</div><div className="font-bold tabular-nums">{preview.itemCount}</div></div>
              <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">น้ำหนักสุทธิรวม</div><div className="font-bold tabular-nums">{number(preview.originalWeightTotal)} กก.</div></div>
              <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">{copy("มูลค่ายางรวม")}</div><div className="font-bold tabular-nums">฿{number(preview.rubberValueTotal)}</div></div>
              <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ราคาจากบิล/กก.</div><div className="font-bold tabular-nums">฿{number(preview.averagePrice)}</div></div>
              <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">อายุเฉลี่ยถ่วงน้ำหนัก</div><div className="font-bold tabular-nums">{formatRubberAge(preview.averageAgeHours)}</div></div>
              <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">อายุมากที่สุด</div><div className="font-bold tabular-nums">{formatRubberAge(preview.oldestAgeHours)}</div></div>
            </div>
            <p className="text-pretty text-xs text-ink/60">{RUBBER_EXPORT_PRICE_FORMULAS[0]}</p>
            {preview.estimatedAgeItemCount > 0 && (
              <p className="text-pretty text-xs font-semibold text-amber-800">
                มีอายุประมาณการ {preview.estimatedAgeItemCount.toLocaleString("th-TH")} บิล
              </p>
            )}
          </>
        )}

        <div className="modal-actions flex justify-end gap-2">
          <button type="button" disabled={creating} onClick={onClose} className="focus-ring rounded-md bg-actionSecondary px-4 py-2 font-semibold text-white hover:bg-actionSecondary/90 disabled:opacity-50">ยกเลิก</button>
          <button
            type="button"
            disabled={!preview || loading || creating}
            onClick={() => {
              if (selectedIds.length === 0 || submitLockRef.current) return;
              submitLockRef.current = true;
              setCreating(true);
              void onSubmit(selectedIds)
                .catch((caught) => {
                  setError(caught instanceof Error ? caught.message : "บันทึกรายการส่งออกไม่สำเร็จ");
                })
                .finally(() => {
                  submitLockRef.current = false;
                  setCreating(false);
                });
            }}
            className="focus-ring inline-flex items-center gap-2 rounded-md bg-commit px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {creating && <Loader2 size={16} className="animate-spin" />}
            {mode === "edit" ? "บันทึกการแก้" : "ยืนยันสร้างฉบับร่าง"}
          </button>
        </div>
        </div>
      </ModalShell>
      {creating && (
        <RubberExportLoadingModal
          title={mode === "edit" ? "กำลังแก้รายการ" : "กำลังสร้างฉบับร่าง"}
          message={mode === "edit"
            ? "ระบบกำลังแทนที่รายการและปลดล็อกบิลที่เอาออก"
            : copy("ระบบกำลังจองบิลและอัปเดตตารางส่งออกยาง")}
        />
      )}
    </>
  );
}
