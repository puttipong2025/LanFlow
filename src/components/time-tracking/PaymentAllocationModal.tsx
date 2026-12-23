"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useAuthContext } from "@/components/AuthProvider";
import { CountryFlag } from "@/components/currency/CountryFlag";
import { billPayment, type CurrencyMode, type CurrencyPayment } from "@/lib/currency/payment";
import { ModalShell } from "@/components/shared/ModalShell";
import { useDashboardBranchSummaries } from "@/hooks/useDashboardOverview";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { cn } from "@/lib/cn";
import { formatPayrollCurrency } from "@/lib/time-tracking/format";
import { TIME_TRACKING_OFFLINE_MESSAGE } from "./policy";
import {
  derivePaymentAmounts,
  deriveRecommendedPaymentAmounts,
  parseCanonicalPaymentAmount,
  resolveDefaultPaymentLocationId,
  type PaymentAllocationInput,
  type PaymentChannel,
} from "@/lib/time-tracking/payment-allocation";
import type { Location } from "@/types";

function formatCalculatedAt(value: string | null | undefined) {
  if (!value) return null;
  try {
    return formatBangkokDateTime(value);
  } catch {
    return null;
  }
}

export type PaymentAllocationModalProps = {
  locations: Location[];
  paymentAmount: number;
  amountLabel: string;
  primaryLocationId?: string | null;
  onClose: () => void;
  onSubmit: (payment: PaymentAllocationInput, comment: string) => Promise<boolean>;
  mode?: "change" | "approve" | "create";
  returnFocusElement?: HTMLElement | null;
  expectedPaymentRevision?: number;
  blockedReason?: string | null;
};

export function PaymentAllocationModal({
  locations,
  paymentAmount,
  amountLabel,
  primaryLocationId,
  onClose,
  onSubmit,
  mode = "change",
  returnFocusElement,
  expectedPaymentRevision,
  blockedReason,
}: PaymentAllocationModalProps) {
  const fieldId = useId();
  const submitting = useRef(false);
  const preserveTransferAmount = useRef(false);
  const { profile } = useAuthContext();
  const online = useOnlineStatus();
  const ownerUserId = profile?.id ?? "";
  const [channel, setChannel] = useState<PaymentChannel | null>(null);
  const requestId = useRef<string | null>(null);
  const [cashOnly, setCashOnly] = useState(false);
  const [cashMode, setCashMode] = useState<CurrencyMode | null>(null);
  const [reviewedRate, setReviewedRate] = useState<string | null>(null);
  const [cashBaht, setCashBaht] = useState("");
  const [locationId, setLocationId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [badTransferInput, setBadTransferInput] = useState(false);
  const [transferEnabled, setTransferEnabled] = useState(false);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const branchSummaries = useDashboardBranchSummaries(ownerUserId, online, { autoFetch: false });
  const { refetch: refetchBranchSummaries } = branchSummaries;
  const branchSummaryByLocation = useMemo(
    () => new Map((branchSummaries.data ?? []).map((summary) => [summary.locationId, summary])),
    [branchSummaries.data],
  );
  const orderedLocations = useMemo(() => [...locations].sort((a, b) =>
    a.id === primaryLocationId ? -1 : b.id === primaryLocationId ? 1 : 0
  ), [locations, primaryLocationId]);
  const selectedBranchSummary = branchSummaryByLocation.get(locationId);
  const selectedNetCashFlow = selectedBranchSummary?.summary?.netCashFlow;
  const hasUsableNetCashFlow = typeof selectedNetCashFlow === "number"
    && Number.isFinite(selectedNetCashFlow);
  const calculatedAtText = formatCalculatedAt(selectedBranchSummary?.calculatedAt);
  const recommendedTransfer = String(deriveRecommendedPaymentAmounts(
    paymentAmount,
    hasUsableNetCashFlow ? selectedNetCashFlow : null,
  ).transferAmount);
  const dataIsStale = Boolean(
    hasUsableNetCashFlow
    && (selectedBranchSummary?.snapshotStatus !== "ready"
      || selectedBranchSummary?.isOverdue
      || !online
      || branchSummaries.isFetching
      || branchSummaries.isError),
  );
  const unavailableSummaryMessage = branchSummaries.isFetching
    ? "กำลังโหลดรับ–จ่ายสุทธิ ระหว่างนี้ระบบแนะนำโอนเต็มจำนวน"
    : branchSummaries.isError
      ? "โหลดรับ–จ่ายสุทธิไม่ได้ ระบบแนะนำโอนเต็มจำนวนและยังดำเนินการต่อได้"
      : selectedBranchSummary?.snapshotStatus === "failed"
        ? "คำนวณรับ–จ่ายสุทธิไม่สำเร็จ ระบบแนะนำโอนเต็มจำนวนและยังดำเนินการต่อได้"
        : selectedBranchSummary?.snapshotStatus && selectedBranchSummary.snapshotStatus !== "ready"
          ? "รับ–จ่ายสุทธิกำลังอัปเดต ระหว่างนี้ระบบแนะนำโอนเต็มจำนวน"
          : "ยังไม่มีรับ–จ่ายสุทธิของสาขานี้ ระบบแนะนำโอนเต็มจำนวน";
  const parsedTransfer = transferEnabled ? parseCanonicalPaymentAmount(transferAmount || "0") : 0;
  const invalidTransfer = channel === "branch_and_transfer" && (
    badTransferInput || parsedTransfer === null || parsedTransfer > paymentAmount
  );
  const amounts = !invalidTransfer && parsedTransfer !== null
    ? derivePaymentAmounts(paymentAmount, parsedTransfer)
    : null;
  const selectedLocation = locations.find((location) => location.id === locationId);
  const invalidLocation = channel === "branch_and_transfer" && !selectedLocation;
  const settings = selectedLocation?.kipSettings;
  const rateKey = settings?.visible && settings.rate ? `${locationId}:${settings.rate}:${settings.revision}` : null;
  let cashPayment: CurrencyPayment | undefined;
  let cashError: string | null = null;
  if (cashOnly && cashMode && cashMode !== "baht") {
    try {
      if (!settings?.visible || !settings.rate) throw new Error("สาขานี้ยังไม่พร้อมจ่ายกีบ กรุณาเลือกจ่ายบาท");
      cashPayment = { ...billPayment(cashMode, paymentAmount, cashMode === "mixed" && cashBaht === "" ? NaN : Number(cashBaht), settings.rate, 5000), rateRevision: settings.revision };
    } catch (reason) { cashError = reason instanceof Error ? reason.message : "กรุณาตรวจยอดเงิน"; }
  }
  const mustReviewRate = cashOnly && cashMode !== null && cashMode !== "baht"
    && rateKey !== null && rateKey !== reviewedRate;
  const invalidCash = cashOnly && (!cashMode || Boolean(cashError) || mustReviewRate);
  const title = mode === "change" ? "เปลี่ยนวิธีจ่าย" : "เลือกวิธีจ่าย";
  const submitLabel = mode === "change" ? "บันทึก" : mode === "approve" ? "อนุมัติ" : "สร้างและอนุมัติ";

  useEffect(() => {
    if (!online || !ownerUserId) return;
    const timer = window.setTimeout(() => void refetchBranchSummaries(), 0);
    return () => window.clearTimeout(timer);
  }, [online, ownerUserId, refetchBranchSummaries]);

  useEffect(() => {
    if (!transferEnabled || channel !== "branch_and_transfer" || !locationId || preserveTransferAmount.current) return;
    if (transferAmount === recommendedTransfer) return;
    setTransferAmount(recommendedTransfer);
  }, [channel, locationId, recommendedTransfer, transferAmount, transferEnabled]);

  function applyTransferRecommendation(nextLocationId: string) {
    const summary = branchSummaryByLocation.get(nextLocationId);
    const nextTransfer = String(deriveRecommendedPaymentAmounts(
      paymentAmount,
      summary?.summary?.netCashFlow,
    ).transferAmount);
    preserveTransferAmount.current = false;
    setBadTransferInput(false);
    setTransferAmount(nextTransfer);
  }

  function selectChannel(nextChannel: PaymentChannel) {
    setChannel(nextChannel);
    setTransferEnabled(false);
    setBadTransferInput(false);
    setTransferAmount("");
    preserveTransferAmount.current = false;
    setError(null);
    setLocationId(nextChannel === "outside_system" ? "" : resolveDefaultPaymentLocationId(
      locations.map((location) => location.id),
      primaryLocationId,
    ));
  }

  async function submit() {
    if (blockedReason || !online || !channel || submitting.current || invalidCash) return;
    if (invalidTransfer) return;
    if (invalidLocation) {
      setError("กรุณาเลือกสาขาที่จ่ายส่วนต่าง");
      return;
    }
    // A retry must send the same amount even if branch totals refresh.
    if (transferEnabled) preserveTransferAmount.current = true;
    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      const commandId = mode === "approve" ? undefined : (requestId.current ??= crypto.randomUUID());
      const success = await onSubmit({
        channel,
        ...(cashPayment ? { currencyPayment: cashPayment } : {}),
        ...(commandId ? { requestId: commandId } : {}),
        expectedPaymentRevision,
        expenseLocationId: channel === "branch_and_transfer" ? locationId : null,
        transferAmount: channel === "branch_and_transfer" ? (transferEnabled ? transferAmount || "0" : "0") : null,
        expectedSourceAmount: paymentAmount,
      }, comment);
      if (!success) setError("บันทึกวิธีจ่ายไม่สำเร็จ กรุณาลองใหม่");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "บันทึกวิธีจ่ายไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <ModalShell title={title} onClose={onClose} nativeModal closeOnEscape closeDisabled={saving} size="compact" returnFocusElement={returnFocusElement}>
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }} aria-busy={saving}>
        <div className="mt-5 rounded-lg border border-mint bg-mint/30 px-3 py-3">
          <p className="text-pretty text-xs font-semibold text-ink/60">{amountLabel}</p>
          <p className="mt-1 tabular-nums text-lg font-bold text-ink">{formatPayrollCurrency(paymentAmount)}</p>
        </div>

        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-ink">วิธีจ่าย</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {([
              ["branch_and_transfer", "โอนเงิน (฿) หรือจ่ายสด (฿)", "กำหนดยอดโอน แล้วให้สาขาจ่ายส่วนต่าง"],
              ["cash", "จ่ายสด กีบ (₭) หรือบาท (฿)", "จ่ายสดบาท กีบ หรือผสม"],
              ["outside_system", "จ่ายนอกระบบ", "ไม่สร้างรายการโอนและไม่ลงรับ-จ่าย"],
            ] as const).map(([value, label, description]) => (
              <label key={value} className={`cursor-pointer rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-river/30 ${(value === "cash" ? cashOnly : channel === value && !cashOnly) ? "border-river bg-river/10" : "border-black/15 bg-white hover:border-river/40"}`}>
                <input
                  type="radio"
                  name={`${fieldId}-channel`}
                  value={value}
                  checked={value === "cash" ? cashOnly : channel === value && !cashOnly}
                  onChange={() => { selectChannel(value === "cash" ? "branch_and_transfer" : value); setCashOnly(value === "cash"); setCashMode(null); setCashBaht(""); }}
                  disabled={saving}
                  className="sr-only"
                />
                <span className="block text-sm font-bold text-ink">{value === "cash" && <span aria-hidden="true" className="mr-2 inline-flex gap-1"><CountryFlag country="la" /><CountryFlag country="th" /></span>}{label}</span>
                <span className="mt-1 block text-pretty text-xs text-ink/65">{description}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {channel === "branch_and_transfer" && (
          <div className="mt-4 space-y-4 rounded-lg border border-black/10 bg-mint/20 p-3">
            <div>
              <label className="block text-sm font-semibold text-ink" htmlFor={`${fieldId}-location`}>สาขาที่จ่ายส่วนต่าง</label>
              <select
                id={`${fieldId}-location`}
                value={selectedLocation?.id ?? ""}
                onChange={(event) => {
                  const nextLocationId = event.target.value;
                  setLocationId(nextLocationId);
                  setCashMode(null); setCashBaht("");
                  if (transferEnabled && nextLocationId !== locationId) applyTransferRecommendation(nextLocationId);
                  setError(null);
                }}
                disabled={saving}
                className="focus-ring mt-2 w-full rounded-md border border-black/15 bg-white px-3 py-2"
                required
              >
                <option value="">เลือกสาขา</option>
                {orderedLocations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}{location.id === primaryLocationId ? " (สาขาหลัก)" : ""}</option>
                ))}
              </select>
              {invalidLocation && locationId && <p role="status" className="mt-2 text-sm text-clay">สาขาที่เลือกไม่พร้อมใช้งานแล้ว กรุณาเลือกสาขาใหม่</p>}
            </div>
            {!cashOnly && locationId && (
              <div
                aria-live="polite"
                className={cn(
                  "rounded-md border p-3",
                  dataIsStale ? "border-amber/40 bg-amber/10" : "border-black/10 bg-white",
                )}
              >
                <p className="text-pretty text-xs font-semibold text-ink/60">รับ–จ่ายสุทธิของสาขา</p>
                <p className="mt-1 tabular-nums text-lg font-bold text-ink">
                  {hasUsableNetCashFlow ? formatPayrollCurrency(selectedNetCashFlow) : "—"}
                </p>
                <p className="mt-1 text-pretty text-xs text-ink/60">
                  {hasUsableNetCashFlow
                    ? dataIsStale
                      ? `${selectedBranchSummary?.isOverdue ? "ข้อมูลอัปเดตล่าช้า" : "ข้อมูลอาจไม่สด"}${calculatedAtText ? ` · ล่าสุด ${calculatedAtText}` : ""}`
                      : calculatedAtText
                        ? `ข้อมูลล่าสุด ${calculatedAtText}`
                        : "ข้อมูลพร้อมใช้"
                    : unavailableSummaryMessage}
                </p>
              </div>
            )}
            {!cashOnly && !transferEnabled && (
              <button
                type="button"
                disabled={saving || invalidLocation}
                onClick={() => {
                  applyTransferRecommendation(locationId);
                  setTransferEnabled(true);
                  setError(null);
                }}
                className="focus-ring rounded-md bg-success px-4 py-2 text-sm font-bold text-white hover:bg-success/90 disabled:opacity-50"
              >
                สร้างรายการโอน
              </button>
            )}
            {!cashOnly && transferEnabled && <div>
              <label className="block text-sm font-semibold text-ink" htmlFor={`${fieldId}-transfer`}>ยอดโอนเงิน</label>
              <input
                id={`${fieldId}-transfer`}
                autoFocus
                type="number"
                inputMode="decimal"
                min="0"
                max={paymentAmount}
                step="0.01"
                value={transferAmount}
                aria-invalid={invalidTransfer}
                aria-describedby={invalidTransfer ? `${fieldId}-transfer-error` : undefined}
                onInput={(event) => {
                  // A number input exposes both incomplete numbers and empty fields as "".
                  setBadTransferInput(event.currentTarget.validity.badInput);
                }}
                onFocus={() => {
                  if (parseCanonicalPaymentAmount(transferAmount) === 0) {
                    preserveTransferAmount.current = true;
                    setTransferAmount("");
                  }
                }}
                onBlur={(event) => {
                  if (!event.currentTarget.validity.badInput && transferAmount.trim() === "") {
                    preserveTransferAmount.current = true;
                    setTransferAmount("0");
                  }
                }}
                onChange={(event) => {
                  preserveTransferAmount.current = true;
                  setTransferAmount(event.target.value);
                  setError(null);
                }}
                disabled={saving}
                className="focus-ring mt-2 w-full rounded-md border border-black/15 bg-white px-3 py-2 tabular-nums"
                required
              />
              {invalidTransfer && <p id={`${fieldId}-transfer-error`} className="mt-1 text-sm text-danger">
                ยอดโอนต้องอยู่ระหว่าง 0 ถึงยอดรายการ และมีทศนิยมไม่เกิน 2 ตำแหน่ง
              </p>}
              <p className="mt-1 text-pretty text-xs text-ink/60">
                ค่าแนะนำจากรับ–จ่ายสุทธิ แก้ไขได้ไม่เกิน {formatPayrollCurrency(paymentAmount)}
              </p>
            </div>}
            {!cashOnly && amounts && (
              <dl className="grid grid-cols-2 gap-2 rounded-md bg-white p-3 text-sm">
                <div><dt className="text-ink/60">ยอดโอน</dt><dd className="mt-1 tabular-nums font-bold text-river">{formatPayrollCurrency(amounts.transferAmount)}</dd></div>
                <div><dt className="text-ink/60">สาขาจ่ายส่วนต่าง</dt><dd className="mt-1 tabular-nums font-bold text-clay">{formatPayrollCurrency(amounts.branchPaidAmount)}</dd></div>
              </dl>
            )}
          </div>
        )}

        {cashOnly && selectedLocation && <section className="mt-4 space-y-3" aria-label="จ่ายสด">
          <div className="flex flex-wrap gap-2">
            {(["baht", "mixed", "kip"] as const).map((value) => <button key={value} type="button" aria-pressed={cashMode === value}
              disabled={saving || (value !== "baht" && (!settings?.visible || !settings.rate))}
              onClick={() => {
                if (cashMode === value) return;
                setCashBaht("");
                setCashMode(value);
                setReviewedRate(rateKey);
                setError(null);
              }}
              className={cn("focus-ring min-h-11 rounded-md border px-4 py-2 text-sm font-semibold disabled:opacity-50", cashMode === value ? "border-river bg-river/10" : "border-black/15")}>
              {value === "baht" ? "จ่ายบาท" : value === "mixed" ? "จ่ายผสม" : "จ่ายกีบ"}
            </button>)}
          </div>
          {(!settings?.visible || !settings.rate) && <p className="text-sm text-ink/65">สาขานี้ยังไม่พร้อมจ่ายกีบ สามารถจ่ายบาทได้</p>}
          {cashMode === "mixed" && <label className="block text-sm font-semibold">ยอดจ่ายบาท<input type="number" inputMode="decimal" min="0" max={paymentAmount} step="0.01" value={cashBaht} disabled={saving}
            onChange={(event) => setCashBaht(event.target.value)} className="focus-ring mt-2 w-full rounded-md border px-3 py-2" /></label>}
          {cashMode && cashMode !== "baht" && <p className="text-sm">อัตรา 1 บาท = {settings?.rate.toLocaleString("th-TH")} กีบ</p>}
          {cashMode === "baht" && <p className="font-bold">จ่ายจริง {formatPayrollCurrency(paymentAmount)}</p>}
          {cashPayment && <div aria-live="polite" className="rounded-md bg-mint/30 p-3">
            <p className="font-bold">จ่ายจริง {formatPayrollCurrency(cashPayment.baht)} และ {cashPayment.kip.toLocaleString("th-TH")} กีบ</p>
            <details className="mt-2 text-sm"><summary>รายละเอียดการแปลงและปัดเศษ</summary><p>ก่อนปัด {cashPayment.kipBeforeRounding.toLocaleString("th-TH")} กีบ · ส่วนต่าง {cashPayment.roundingDifference.toLocaleString("th-TH")} กีบ</p></details>
          </div>}
          {mustReviewRate && <div className="space-y-2 rounded-md border border-amber/40 p-3">
            <p role="status" className="text-sm font-semibold text-ink">อัตรากีบของสาขาเปลี่ยนแล้ว กรุณาตรวจยอดจ่ายใหม่</p>
            <button type="button" disabled={saving || !online || !cashPayment}
              className="focus-ring min-h-11 rounded-md border border-amber/40 px-4 text-sm font-semibold disabled:opacity-50"
              onClick={() => { setReviewedRate(rateKey); setError(null); }}>
              ใช้ยอดตามอัตราใหม่
            </button>
          </div>}
          {cashError && <p role="alert" className="text-sm text-danger">{cashError}</p>}
        </section>}

        <label className="mt-4 block text-sm font-semibold text-ink" htmlFor={`${fieldId}-comment`}>หมายเหตุ (ถ้ามี)</label>
        <textarea id={`${fieldId}-comment`} rows={3} value={comment} onChange={(event) => setComment(event.target.value)} disabled={saving} className="focus-ring mt-2 w-full rounded-md border border-black/15 px-3 py-2" />
        {(blockedReason || error) && <p role="alert" className="mt-3 text-pretty text-sm font-semibold text-danger">{blockedReason || error}</p>}
        {!online && <p role="status" className="mt-3 text-sm font-semibold text-clay">{TIME_TRACKING_OFFLINE_MESSAGE}</p>}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={saving} className="focus-ring rounded-md bg-actionSecondary px-4 py-2 text-sm font-bold text-white hover:bg-actionSecondary/90">ยกเลิก</button>
          <button type="submit" disabled={!!blockedReason || !online || saving || invalidCash || !channel || invalidLocation || invalidTransfer} className={cn("focus-ring rounded-md px-4 py-2 text-sm font-bold text-white disabled:opacity-50", "bg-commit hover:bg-commit/90")}>
            {saving ? "กำลังบันทึก..." : submitLabel}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
