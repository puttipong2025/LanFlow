"use client";
import { usePurchaseCopy } from "@/lib/purchase-product-context";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Share2 } from "lucide-react";
import { ModalShell } from "@/components/shared/ModalShell";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { cn } from "@/lib/cn";
import { rubberExportPaymentLabel } from "@/lib/rubber-exports/payment-presentation";
import { RubberExportLoadingModal } from "@/components/rubber-exports/RubberExportLoadingModal";
import { RubberExportWeightEditor } from "@/components/rubber-exports/RubberExportWeightEditor";
import {
  calculateExternalWorkTransferAmount,
  calculatePurchaseCostIncludingWork,
  calculateRubberExportItemPricePerKg,
  calculateWeightLossPercent,
  calculateWorkTotal,
  hasTwoDecimalPrecision,
  isValidCurrentWeight,
} from "@/lib/rubber-exports/calculations";
import type {
  RubberExportDetails,
  RubberExportExpenseDestination,
  RubberExportEditValues,
} from "@/types/rubber-exports";
import { formatRubberAge, RUBBER_EXPORT_PRICE_FORMULAS } from "@/lib/rubber-exports/rubber-export-presentation";

function number(value: number | null | undefined) {
  return value == null ? "—" : value.toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function nullableNumber(value: string) {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function validWorkRateInput(value: string) {
  return /^0\.\d{1,2}$/.test(value);
}

function dateTime(value: string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

function expenseDestinationLabel(destination: RubberExportExpenseDestination | null | undefined) {
  if (destination === "branch") return "ลงรับ-จ่าย";
  if (destination === "external") return "ลงโอนเงิน";
  if (destination === "off_system") return "จ่ายนอกระบบ";
  return "—";
}

export function RubberExportDetailModal({
  details,
  canVerify,
  shareBusy,
  sharing,
  onSave,
  onVerify,
  onShare,
  onClose,
}: {
  details: RubberExportDetails;
  canVerify: boolean;
  shareBusy: boolean;
  sharing: boolean;
  onSave: (values: RubberExportEditValues) => Promise<void>;
  onVerify: (destination: RubberExportExpenseDestination, values: {
    currentWeight: number | null;
    workRate: number | null;
    otherOperatingCost: number;
  }) => Promise<void>;
  onShare: () => void;
  onClose: () => void;
}) {
  const copy = usePurchaseCopy();

  const [currentWeightInput, setCurrentWeightInput] = useState(String(details.currentWeight ?? 0));
  const [workRateInput, setWorkRateInput] = useState(
    details.workRate == null || details.workRate === 0 ? "0.0" : String(details.workRate)
  );
  const [workRateError, setWorkRateError] = useState<string | null>(null);
  const [destination, setDestination] = useState<"branch" | "external">("branch");
  const [otherCost, setOtherCost] = useState(details.otherOperatingCost);
  const [otherCostBlank, setOtherCostBlank] = useState(false);
  const [weightEntryInvalid, setWeightEntryInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [showVerify, setShowVerify] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const saveLockRef = useRef(false), verifyLockRef = useRef(false);
  const isDraft = details.status === "draft";
  useEffect(() => {
    if (!isDraft) setCurrentWeightInput(String(details.currentWeight ?? 0));
  }, [isDraft, details.currentWeight]);
  const currentWeight = nullableNumber(currentWeightInput);
  const workRate = nullableNumber(workRateInput);
  const weightValid = isValidCurrentWeight(details.originalWeightTotal, currentWeight);
  const workTotal = useMemo(
    () => calculateWorkTotal(details.originalWeightTotal, workRate, otherCost),
    [details.originalWeightTotal, workRate, otherCost]
  );
  const externalTransferAmount = calculateExternalWorkTransferAmount(workTotal);
  const purchaseCost = calculatePurchaseCostIncludingWork(
    details.rubberValueTotal,
    workTotal,
    currentWeight,
    details.originalWeightTotal,
  );
  const lossPercent = useMemo(
    () => currentWeight === null
      ? null
      : calculateWeightLossPercent(details.originalWeightTotal, currentWeight),
    [currentWeight, details.originalWeightTotal]
  );
  const values = { currentWeight, workRate, otherOperatingCost: otherCost };
  const workInputsValid = hasTwoDecimalPrecision(otherCost)
    && otherCost >= 0
    && (!isDraft || validWorkRateInput(workRateInput))
    && (workRate === null || (workRate >= 0 && workTotal !== null));
  const verifyDisabledReason = !canVerify
    ? "รอผู้มีสิทธิ์ตรวจสอบรายการในสาขานี้"
    : !weightValid
      ? "กรุณากรอกน้ำหนักปัจจุบันให้ถูกต้อง"
      : !workInputsValid
        ? "กรุณากรอกค่าทำงานและค่าใช้จ่ายให้ถูกต้อง"
        : workRate === null
          ? "กรุณากรอกค่าทำงาน"
          : null;

  async function verify(destination: RubberExportExpenseDestination) {
    if (verifyLockRef.current) return; verifyLockRef.current = true;
    setVerifyError(null); setVerifying(true);
    try {
      await onVerify(destination, values);
      setShowVerify(false);
    } catch (error) {
      setVerifyError(error instanceof Error ? error.message : "ตรวจสอบรายการไม่สำเร็จ");
    } finally { verifyLockRef.current = false; setVerifying(false); }
  }

  return (
    <>
      <ModalShell
        title={details.exportNo}
        subtitle={`${details.locationName} · ${details.status === "draft" ? "ฉบับร่าง" : "ยืนยันข้อมูลแล้ว"}`}
        onClose={onClose}
        closeDisabled={saving || verifying}
        size="wide"
      >
        <div className="space-y-5">
        {details.reportLockNo && (
          <div className="rounded-md bg-amber/20 px-4 py-3 text-sm font-semibold text-amber-900">
            รายการนี้ถูกล็อกโดยรายงาน {details.reportLockNo}
          </div>
        )}
        {details.receiptBillNo && (
          <div className="rounded-md bg-mint px-4 py-3 text-pretty text-sm font-semibold text-ink">
            รับเข้าแล้วที่ {details.receiptLocationName} · {details.receiptBillNo}
          </div>
        )}
        {details.soldOutAt && (
          <div className="rounded-md bg-amber px-4 py-3 text-pretty text-sm font-semibold text-white">
            ขายออกแล้ว · {details.soldOutByName || "—"} · <span className="tabular-nums">{dateTime(details.soldOutAt)}</span>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">น้ำหนักสุทธิรวม</div><div className="font-bold tabular-nums">{number(details.originalWeightTotal)} กก.</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">{copy("มูลค่ายางรวม")}</div><div className="font-bold tabular-nums">฿{number(details.rubberValueTotal)}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ราคาจากบิล/กก.</div><div className="font-bold tabular-nums">฿{number(details.averagePrice)}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ต้นทุนรวมค่าดำเนินการ</div><div className="font-bold tabular-nums">{purchaseCost.total === null ? "—" : `฿${number(purchaseCost.total)}`}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ราคาปัจจุบัน/กก.</div><div className="font-bold tabular-nums">{purchaseCost.average === null ? "—" : `฿${number(purchaseCost.average)}`}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">น้ำหนักปัจจุบัน</div><div className="font-bold tabular-nums">{number(currentWeight)} กก.</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">น้ำหนักลดลง (%)</div><div className="font-bold tabular-nums">{lossPercent === null ? "—" : `${number(lossPercent)}%`}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ค่าทำงานต่อกิโลกรัม</div><div className="font-bold tabular-nums">{workRate === null ? "—" : `฿${number(workRate)}`}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ค่าดำเนินการอื่น</div><div className="font-bold tabular-nums">฿{number(otherCost)}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">ค่าทำงานและค่าดำเนินการรวม</div><div className="font-bold tabular-nums">{workTotal === null ? "—" : `฿${number(workTotal)}`}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">อายุเฉลี่ยถ่วงน้ำหนัก</div><div className="font-bold tabular-nums">{formatRubberAge(details.averageAgeHours)}</div></div>
          <div className="rounded-md bg-field p-3"><div className="text-xs text-ink/60">อายุมากที่สุด</div><div className="font-bold tabular-nums">{formatRubberAge(details.oldestAgeHours)}</div></div>
        </div>

        <div className="space-y-1 text-pretty text-xs text-ink/60">
          {RUBBER_EXPORT_PRICE_FORMULAS.map((formula) => <p key={formula}>{formula}</p>)}
        </div>

        <p className="text-pretty text-xs text-ink/55">
          {copy("คำนวณอายุยาง ณ")}<span className="tabular-nums">{dateTime(details.ageCalculatedAt)}</span>
          {Boolean(details.estimatedAgeItemCount) && ` · มีอายุประมาณการ ${details.estimatedAgeItemCount} บิล`}
        </p>

        <RubberExportWeightEditor details={details} canAdjust={canVerify} busy={saving || verifying || showVerify} value={currentWeightInput}
          onChange={setCurrentWeightInput} onInvalidChange={setWeightEntryInvalid} onBusyChange={setSaving} onSave={onSave} />
        <fieldset disabled={saving || verifying || showVerify} className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-ink/70">ค่าทำงาน/กก.</span>
            <input
              type="text"
              inputMode="decimal"
              value={workRateInput}
              readOnly={!isDraft}
              aria-invalid={workRateError ? true : undefined}
              aria-describedby={workRateError ? "rubber-export-work-rate-error" : undefined}
              onFocus={(event) => {
                if (isDraft && parseFloat(event.currentTarget.value) === 0) {
                  setWorkRateInput("");
                }
                setWorkRateError(null);
              }}
              onBlur={() => {
                if (!isDraft || validWorkRateInput(workRateInput)) return;
                setWorkRateInput("0.0");
                setWorkRateError("ค่าทำงาน/กก. ต้องพิมพ์ทศนิยม 1–2 ตำแหน่ง ตั้งแต่ 0.0 ถึง 0.99");
              }}
              onChange={(event) => {
                setWorkRateInput(event.currentTarget.value);
                setWorkRateError(null);
              }}
              className="focus-ring h-11 w-full rounded-md border border-black/10 px-3 read-only:bg-slate-100"
            />
            {workRateError && (
              <span id="rubber-export-work-rate-error" role="alert" className="mt-1 block text-sm font-semibold text-red-600">
                {workRateError}
              </span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-ink/70">ค่าดำเนินการอื่น</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={otherCostBlank ? "" : otherCost}
              readOnly={!isDraft}
              onFocus={(event) => {
                if (isDraft && parseFloat(event.currentTarget.value) === 0) {
                  setOtherCostBlank(true);
                }
              }}
              onBlur={() => setOtherCostBlank(false)}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setOtherCostBlank(value === "");
                setOtherCost(Math.max(0, Number(value || 0)));
              }}
              className="focus-ring h-11 w-full rounded-md border border-black/10 px-3 read-only:bg-slate-100"
            />
          </label>
        </fieldset>

        <p className="text-xs text-ink/55">
          ค่าทำงานและค่าดำเนินการรวม = น้ำหนักสุทธิรวม × ค่าทำงาน/กก. + ค่าดำเนินการอื่น
        </p>

        <div className="overflow-x-auto rounded-md border border-black/10">
          <table className="min-w-full whitespace-nowrap text-sm">
            <thead className="bg-mint/50">
              <tr><th className="px-3 py-2 text-left">วันที่บิล</th><th className="px-3 py-2 text-left">เลขบิล</th><th className="px-3 py-2 text-left">ลูกค้า</th><th className="px-3 py-2 text-right">น้ำหนักสุทธิ</th><th className="px-3 py-2 text-right">ราคาเฉลี่ย/กก.</th><th className="px-3 py-2 text-right">{copy("มูลค่ายาง")}</th><th className="px-3 py-2 text-right">{copy("อายุยาง")}</th></tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {details.items.map((item) => {
                const pricePerKg = calculateRubberExportItemPricePerKg(
                  item.rubberValueAmount,
                  item.netWeight,
                );
                return <tr key={item.id}>
                  <td className="px-3 py-2">{item.billDate}</td>
                  <td className="px-3 py-2">{item.billNo}</td>
                  <td className="px-3 py-2">{item.customerName}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{number(item.netWeight)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {pricePerKg === null ? "—" : `฿${number(pricePerKg)}`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{number(item.rubberValueAmount)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatRubberAge(item.ageHours)}
                    {item.ageIsEstimated && <div className="text-xs text-amber-800">ประมาณการ</div>}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>

        <section className="rounded-md border border-black/10 bg-sand p-4" aria-labelledby="rubber-export-audit-title">
          <h3 id="rubber-export-audit-title" className="text-balance font-bold text-ink">ประวัติรายการ</h3>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink/60">ผู้สร้างรายการ</dt>
              <dd className="font-semibold text-ink">{details.createdByName || "—"} · <span className="tabular-nums">{dateTime(details.createdAt)}</span></dd>
            </div>
            <div>
              <dt className="text-ink/60">ผู้รับรอง</dt>
              <dd className="font-semibold text-ink">{details.verifiedByName || "—"} · <span className="tabular-nums">{dateTime(details.verifiedAt)}</span></dd>
            </div>
            <div>
              <dt className="text-ink/60">ปลายทางค่าใช้จ่าย</dt>
              <dd className="font-semibold text-ink">{details.payment ? rubberExportPaymentLabel(details).method : expenseDestinationLabel(details.expenseDestination)}</dd>
            </div>
            {details.hasWorkTransfer && (
              <div>
                <dt className="text-ink/60">รายการโอนค่าทำงาน</dt>
                <dd className="font-semibold text-river">สร้างรายการรอโอนอัตโนมัติแล้ว</dd>
              </div>
            )}
            <div>
              <dt className="text-ink/60">สถานะขาย</dt>
              <dd className="font-semibold text-ink">
                {details.soldOutAt
                  ? <>ขายออกแล้ว · {details.soldOutByName || "—"} · <span className="tabular-nums">{dateTime(details.soldOutAt)}</span></>
                  : "—"}
              </dd>
            </div>
          </dl>
        </section>

        <div className="modal-actions flex flex-wrap justify-end gap-2">
          {details.status === "verified" && (
            <button
              type="button"
              onClick={onShare}
              disabled={shareBusy || saving || verifying}
              aria-label={copy(`แชร์ PDF รายการส่งออกยาง ${details.exportNo}`)}
              className="focus-ring inline-flex items-center gap-2 rounded-md bg-ink px-4 py-2 font-semibold text-white disabled:opacity-50"
            >
              {sharing
                ? <Loader2 size={16} className="animate-spin" />
                : <Share2 size={16} />}
              {sharing ? "กำลังสร้าง PDF" : "แชร์ PDF"}
            </button>
          )}
          {isDraft && (
            <button
              type="button"
              disabled={saving || verifying || showVerify || weightEntryInvalid || (currentWeight !== null && !weightValid) || !workInputsValid}
              onClick={() => {
                if (saveLockRef.current) return; saveLockRef.current = true;
                setSaveError(null);
                setSaving(true);
                void onSave(values)
                  .catch((error) => {
                    setSaveError(error instanceof Error ? error.message : "บันทึกฉบับร่างไม่สำเร็จ");
                  })
                  .finally(() => { saveLockRef.current = false; setSaving(false); });
              }}
              className="focus-ring inline-flex items-center gap-2 rounded-md bg-commit px-4 py-2 font-semibold text-white hover:bg-commit/90 disabled:opacity-50"
            >
              {saving && <Loader2 size={16} className="animate-spin" />} บันทึกร่าง
            </button>
          )}
          {isDraft && (
            <button
              type="button"
              disabled={Boolean(verifyDisabledReason) || saving || verifying}
              title={verifyDisabledReason ?? "ตรวจสอบรายการ"}
              onClick={() => {
                if (!verifyDisabledReason) setShowVerify(true);
              }}
              className="focus-ring rounded-md bg-commit px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {canVerify ? "ยืนยันข้อมูล" : "รอผู้รับรอง"}
            </button>
          )}
        </div>

        {isDraft && verifyDisabledReason && (
          <p className="text-pretty text-right text-sm font-semibold text-ink/60">{verifyDisabledReason}</p>
        )}

        {isDraft && saveError && (
          <p role="alert" className="text-pretty text-right text-sm font-semibold text-red-600">{saveError}</p>
        )}

        <AlertDialog open={isDraft && showVerify && workTotal === 0}
          title="ยืนยันข้อมูล REX — ไม่มียอดจ่าย"
          description={`${details.exportNo} · รายการนี้มีค่าทำงานและค่าดำเนินการอื่นรวม 0 บาท เมื่อยืนยันแล้วจะไม่สร้างรายการรอยืนยันจ่ายในรับ–จ่ายหรือรายการโอนเงิน และจะไม่หักยอดเงินสาขา กรุณาตรวจสอบข้อมูลให้ถูกต้องก่อนยืนยัน`}
          confirmLabel="ยืนยัน" cancelLabel="ยกเลิก" busy={verifying}
          confirmClassName="bg-commit hover:bg-commit/90" cancelClassName="bg-actionSecondary/90 text-white"
          onConfirm={() => void verify("branch")} onCancel={() => setShowVerify(false)}>
          {verifyError && <p role="alert" className="mt-3 text-pretty text-sm text-danger">{verifyError}</p>}
        </AlertDialog>
        {isDraft && showVerify && workTotal !== 0 && (
          <ModalShell
            role="alertdialog"
            nativeModal closeOnEscape
            title="ยืนยันปลายทางค่าใช้จ่าย"
            subtitle={`${details.exportNo} · ยอดค่าทำงาน ฿${number(workTotal)}`}
            onClose={() => setShowVerify(false)}
            closeDisabled={verifying}
            size="compact"
          >
            <p className="text-pretty text-sm font-semibold text-ink/70">
              เลือกปลายทางที่ถูกต้อง เมื่อยืนยันแล้วจะแก้ไขรายการนี้ไม่ได้
            </p>
            {verifyError && (
              <p role="alert" className="mt-3 text-pretty text-sm font-semibold text-red-600">{verifyError}</p>
            )}
            {verifying && (
              <p role="status" className="mt-3 inline-flex items-center gap-2 text-pretty text-sm font-semibold text-ink/70">
                <Loader2 size={16} className="animate-spin motion-reduce:animate-none" />
                กำลังยืนยันรายการ
              </p>
            )}
            <div className="mt-4 grid gap-2">
              <button
                type="button"
                aria-label="ลงรับ-จ่าย"
                aria-describedby="rubber-export-branch-destination-description"
                disabled={verifying}
                onClick={() => setDestination("branch")} aria-pressed={destination === "branch"}
                className={cn("focus-ring w-full rounded-md border bg-field p-3 text-left text-ink disabled:opacity-50", destination === "branch" ? "border-commit" : "border-black/10")}
              >
                <span className="block font-bold">ลงรับ-จ่าย</span>
                <span id="rubber-export-branch-destination-description" className="mt-1 block text-pretty text-xs text-ink/65">
                  {workTotal !== null && workTotal > 0
                    ? "สร้างรายการรอยืนยันจ่ายในรับ-จ่ายของสาขานี้ ยังไม่หักเงินจนยืนยันจ่าย"
                    : "ยอด 0 บาท จึงไม่สร้างรายการในรับ-จ่าย"}
                </span>
              </button>
              <button
                type="button"
                aria-label="ลงโอนเงิน"
                aria-describedby="rubber-export-transfer-destination-description"
                disabled={verifying}
                onClick={() => setDestination("external")} aria-pressed={destination === "external"}
                className={cn("focus-ring w-full rounded-md border bg-field p-3 text-left text-ink disabled:opacity-50", destination === "external" ? "border-commit" : "border-black/10")}
              >
                <span className="block font-bold">ลงโอนเงิน</span>
                <span id="rubber-export-transfer-destination-description" className="mt-1 block text-pretty text-xs text-ink/65">
                  {externalTransferAmount > 0
                    ? <>สร้างรายการโอนเงินรอดำเนินการ ยอดหลังตัดเศษ <strong className="tabular-nums text-ink">฿{number(externalTransferAmount)}</strong></>
                    : "ยอดหลังตัดเศษเป็น 0 บาท จึงไม่สร้างรายการโอนเงิน"}
                </span>
              </button>
            </div>
            <div className="modal-actions mt-4 flex justify-end gap-2">
              <button type="button" disabled={verifying} onClick={() => setShowVerify(false)} className="focus-ring rounded-md bg-actionSecondary/90 px-4 py-2 font-semibold text-white disabled:opacity-50">ยกเลิก</button>
              <button type="button" disabled={verifying} onClick={() => void verify(destination)} className="focus-ring rounded-md bg-commit px-4 py-2 font-semibold text-white hover:bg-commit/90 disabled:opacity-50">ยืนยัน</button>
            </div>
          </ModalShell>
        )}
        </div>
      </ModalShell>
      {saving && (
        <RubberExportLoadingModal
          title="กำลังบันทึกฉบับร่าง"
          message={copy("ระบบกำลังบันทึกข้อมูลและอัปเดตตารางส่งออกยาง")}
        />
      )}
    </>
  );
}
