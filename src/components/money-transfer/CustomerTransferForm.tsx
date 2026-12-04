"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileImage,
  Loader2,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import Swal from "sweetalert2";
import type { Customer, MoneyTransfer, MoneyTransferSlip, MoneyTransferItem, Profile } from "@/types";
import { formatCurrency } from "@/lib/format";
import { authFetch } from "@/lib/auth-fetch";
import { SlipRow, type OcrSlipResult } from "./SlipRow";
import { SlipValidationSummary } from "./SlipValidationSummary";
import { focusFirstSlipIssue, validateMoneyTransferSlips, type SlipValidationIssue } from "./slip-validation";
import { formatBangkokDateTime, normalizeBangkokDateTime } from "@/lib/bangkok-date";
import { ItemPicker } from "./ItemPicker";
import { deriveMoneyTransferStatus, sumMoneyTransferSlips } from "@/lib/money-transfers/state";

export function CustomerTransferForm({
  locationId,
  online,
  profile,
  customers,
  editTransfer,
  submitting,
  onSave,
  onCancel,
}: {
  locationId: string;
  online: boolean;
  profile: Profile;
  customers: Customer[];
  editTransfer: MoneyTransfer | null;
  submitting: boolean;
  onSave: (transfer: MoneyTransfer) => void;
  onCancel: () => void;
}) {
  // ── Selected items (Child 2) ──
  const [selectedItems, setSelectedItems] = useState<MoneyTransferItem[]>(
    editTransfer?.items ?? []
  );

  // ── Slips (Child 1) ──
  const [slips, setSlips] = useState<MoneyTransferSlip[]>(
    editTransfer?.slips ?? []
  );
  const [slipUploading, setSlipUploading] = useState(false);
  const [validationIssues, setValidationIssues] = useState<SlipValidationIssue[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const slipFileRef = useRef<HTMLInputElement>(null);

  // ── Sections ──
  const [showItemPicker, setShowItemPicker] = useState(false);

  // ── Computed ──
  const totalFromItems = useMemo(
    () => selectedItems.reduce((sum, i) => sum + i.amount, 0),
    [selectedItems]
  );
  const totalFromSlips = useMemo(
    () => sumMoneyTransferSlips(slips),
    [slips]
  );
  const [isBranchPayingRemaining, setIsBranchPayingRemaining] = useState(
    editTransfer?.transferStatus === "branch_and_transfer"
  );

  const customerNameFromItems = selectedItems[0]?.customerName ?? null;
  const [manualCustomerSearch, setManualCustomerSearch] = useState(editTransfer?.customerName ?? customerNameFromItems ?? "");
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(editTransfer?.customerId ?? null);
  const customerNameEditedRef = useRef(false);

  useEffect(() => {
    customerNameEditedRef.current = false;
    if (!editTransfer) {
      setManualCustomerSearch("");
      setSelectedCustomerId(null);
    } else {
      setManualCustomerSearch(editTransfer.customerName ?? "");
      setSelectedCustomerId(editTransfer.customerId ?? null);
    }
  }, [editTransfer]);

  useEffect(() => {
    setIsBranchPayingRemaining(editTransfer?.transferStatus === "branch_and_transfer");
  }, [editTransfer?.id, editTransfer?.transferStatus]);

  const computedStatus = useMemo(() => deriveMoneyTransferStatus({
    amountDue: totalFromItems,
    amountPaid: totalFromSlips,
    branchPaysRemaining: isBranchPayingRemaining,
  }), [totalFromSlips, totalFromItems, isBranchPayingRemaining]);

  useEffect(() => {
    if (editTransfer || customerNameEditedRef.current) return;
    setManualCustomerSearch(customerNameFromItems ?? "");
    const matchingCustomers = customers.filter((customer) => customer.mainName.trim() === customerNameFromItems?.trim());
    setSelectedCustomerId(matchingCustomers.length === 1 ? matchingCustomers[0].id : null);
  }, [customerNameFromItems, customers, editTransfer]);
  const matchingCustomer = useMemo(() => customers.find((customer) => customer.id === selectedCustomerId) ?? null, [customers, selectedCustomerId]);
  const customerName = manualCustomerSearch.trim() || null;
  const bankAccounts = useMemo(() => {
    const current = matchingCustomer ? [...(matchingCustomer.bankAccounts ?? [])].sort((a, b) => (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0)) : [];
    if (selectedCustomerId === editTransfer?.customerId && editTransfer?.accountNumber) {
      const persisted = {
        id: `persisted:${editTransfer.id}`, accountNumber: editTransfer.accountNumber,
        accountName: editTransfer.accountName ?? null,
        bankName: editTransfer.bankName ?? "", isPrimary: false,
      };
      return [persisted, ...current.filter((account) => account.accountNumber !== persisted.accountNumber)];
    }
    return current;
  }, [editTransfer, matchingCustomer, selectedCustomerId]);

  const defaultAccount = bankAccounts[0] ?? null;
  const [selectedAccountNumber, setSelectedAccountNumber] = useState<string | null>(editTransfer?.accountNumber ?? null);
  const preserveEmptyAccount = selectedCustomerId === editTransfer?.customerId && !editTransfer?.accountNumber && selectedAccountNumber === null;
  useEffect(() => {
    if (matchingCustomer) {
      const exists = bankAccounts.some(a => a.accountNumber === selectedAccountNumber);
      if (!exists && defaultAccount && !preserveEmptyAccount) {
        setSelectedAccountNumber(defaultAccount.accountNumber);
      } else if (!exists && (!defaultAccount || preserveEmptyAccount)) {
        setSelectedAccountNumber(null);
      }
    } else if (!selectedCustomerId) {
      setSelectedAccountNumber(null);
    }
  }, [matchingCustomer, selectedCustomerId, selectedAccountNumber, bankAccounts, defaultAccount, preserveEmptyAccount]);

  const bankAccount = useMemo(() => bankAccounts.find(a => a.accountNumber === selectedAccountNumber) ?? null, [bankAccounts, selectedAccountNumber]);

  const handleCopyBankAccount = useCallback(async () => {
    if (!selectedAccountNumber) return;
    try {
      await navigator.clipboard.writeText(selectedAccountNumber);
      Swal.fire({
        icon: "success",
        title: "คัดลอกเลขบัญชีแล้ว",
        toast: true,
        position: "top-end",
        showConfirmButton: false,
        timer: 3000
      });
    } catch (err) {
      console.error("Failed to copy", err);
    }
  }, [selectedAccountNumber]);

  // ── Handler: Add slip from OCR ──
  const handleSlipUpload = useCallback(
    async (files: FileList) => {
      if (!online) {
        void Swal.fire({
          icon: "warning",
          title: "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น",
          confirmButtonColor: "#4f6f65",
          confirmButtonText: "ตกลง"
        });
        return;
      }
      setSlipUploading(true);
      for (const file of Array.from(files)) {
        try {
          const formData = new FormData();
          formData.append("image", file);
          const res = await authFetch("/api/lanflow/ocr-slip", { method: "POST", body: formData });
          if (!res.ok) {
            const err = await res.json().catch(() => ({ error: "Unknown" }));
            throw new Error(err.error || `HTTP ${res.status}`);
          }
          const result: OcrSlipResult = await res.json();
          const newSlip: MoneyTransferSlip = {
            id: crypto.randomUUID(),
            inputMethod: "ocr",
            amount: result.amount ?? 0,
            referenceNumber: result.reference_number ?? null,
            fee: result.fee ?? 0,
            senderName: result.sender_name ?? null,
            receiverName: result.receiver_name ?? null,
            transactionDate: normalizeBangkokDateTime(result.transaction_date),
            slipImageUrl: null,
            sortOrder: 0,
          };
          setSlips((prev) => [...prev, { ...newSlip, sortOrder: prev.length }]);
        } catch (err) {
          console.error("Slip OCR failed:", err);
          setFormError(err instanceof Error ? err.message : "อ่านข้อมูลสลิปไม่สำเร็จ");
        }
      }
      setSlipUploading(false);
    },
    [online]
  );

  // ── Handler: Add slip manually ──
  const addEmptySlip = useCallback(() => {
    if (!online) {
      void Swal.fire({
        icon: "warning",
        title: "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น",
        confirmButtonColor: "#4f6f65",
        confirmButtonText: "ตกลง"
      });
      return;
    }
    const newSlip: MoneyTransferSlip = {
      id: crypto.randomUUID(),
      inputMethod: "manual",
      amount: 0,
      referenceNumber: null,
      fee: 0,
      senderName: null,
      receiverName: null,
      transactionDate: null,
      slipImageUrl: null,
      sortOrder: 0,
    };
    setSlips((prev) => [...prev, { ...newSlip, sortOrder: prev.length }]);
  }, [online]);

  const updateSlip = useCallback((id: string, field: keyof MoneyTransferSlip, value: any) => {
    setSlips((prev) => prev.map((s) => (s.id === id ? { ...s, [field]: value } : s)));
    setValidationIssues((current) => current.filter((issue) => issue.slipId !== id || issue.field !== field));
  }, []);

  const removeSlip = useCallback((id: string) => {
    setSlips((prev) => prev.filter((s) => s.id !== id));
    setValidationIssues((current) => current.filter((issue) => issue.slipId !== id));
  }, []);

  // ── Handler: Save ──
  const handleSubmit = useCallback(() => {
    if (submitting) return;
    setFormError(null);
    if (!online) {
      void Swal.fire({
        icon: "warning",
        title: "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น",
        confirmButtonColor: "#4f6f65",
        confirmButtonText: "ตกลง"
      });
      return;
    }
    if (!customerName || (selectedItems.length === 0 && slips.length === 0)) {
      setFormError("กรุณาระบุชื่อลูกค้าและเพิ่มรายการหรือสลิปก่อนบันทึก");
      return;
    }

    const issues = validateMoneyTransferSlips(slips);
    setValidationIssues(issues);
    if (issues.length > 0) {
      focusFirstSlipIssue(issues);
      return;
    }

    const transfer: MoneyTransfer = {
      id: editTransfer?.id ?? crypto.randomUUID(),
      clientTempId: editTransfer?.clientTempId ?? crypto.randomUUID(),
      idempotencyKey: editTransfer?.idempotencyKey ?? `mt:${crypto.randomUUID()}`,
      locationId,
      customerId: selectedCustomerId,
      customerName: customerName ?? null,
      accountNumber: bankAccount?.accountNumber ?? null,
      accountName: bankAccount?.accountName ?? null,
      bankName: bankAccount?.bankName ?? null,
      netAmountToPay: totalFromItems,
      transferType: "customer",
      transportCost: 0,
      transportStaffId: null,
      transportStaffName: null,
      targetLocationId: null,
      targetLocationName: null,
      transferStatus: computedStatus,
      branchPaidAmount: computedStatus === "branch_and_transfer" ? totalFromItems - totalFromSlips : 0,
      syncStatus: "pending",
      recordStatus: "active",
      revisionNo: editTransfer?.revisionNo ?? 0,
      createdByName: profile.name,
      createdByPhone: profile.phone,
      slips,
      items: selectedItems,
    };
    onSave(transfer);
  }, [
    editTransfer,
    locationId,
    selectedCustomerId,
    customerName,
    bankAccount,
    totalFromItems,
    profile,
    slips,
    selectedItems,
    onSave,
    computedStatus,
    totalFromSlips,
    online,
    submitting,
  ]);

  const slipErrors = useMemo(() => {
    const result = new Map<string, Partial<Record<SlipValidationIssue["field"], string>>>();
    validationIssues.forEach((issue) => {
      if (!issue.slipId) return;
      result.set(issue.slipId, { ...result.get(issue.slipId), [issue.field]: issue.message });
    });
    return result;
  }, [validationIssues]);

  return (
    <div className="space-y-5">
      {formError && <p role="alert" className="rounded-md border border-clay/25 bg-clay/10 px-4 py-3 text-sm font-semibold text-ink/80">{formError}</p>}
      <SlipValidationSummary issues={validationIssues} />
      {/* Parent summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-black/5 bg-field/40 p-3 overflow-visible relative">
          <p className="text-xs font-semibold text-ink/50">ลูกค้า</p>
          <div className="relative mt-1">
            <input
              value={manualCustomerSearch}
              onChange={(e) => {
                customerNameEditedRef.current = true;
                setManualCustomerSearch(e.target.value);
                setSelectedCustomerId(null);
                setShowCustomerDropdown(true);
              }}
              onFocus={() => setShowCustomerDropdown(true)}
              onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 200)}
              className="w-full rounded bg-white px-2 py-1 text-sm font-bold text-ink border border-black/10 focus:outline-none focus:border-river"
              placeholder="พิมพ์หรือค้นหาชื่อลูกค้า..."
            />
            {showCustomerDropdown && (
              <div className="absolute left-0 top-full z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-black/10 bg-white py-1 shadow-lg">
                {customers
                  .filter((c) => c.mainName.toLowerCase().includes(manualCustomerSearch.toLowerCase()))
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="w-full px-3 py-2 text-left text-sm hover:bg-field/50 text-ink"
                      onClick={() => {
                        customerNameEditedRef.current = true;
                        setSelectedCustomerId(c.id);
                        setManualCustomerSearch(c.mainName);
                        setShowCustomerDropdown(false);
                      }}
                    >
                      {c.mainName}
                    </button>
                  ))}
                {customers.filter((c) => c.mainName.toLowerCase().includes(manualCustomerSearch.toLowerCase())).length === 0 && (
                  <div className="px-3 py-2 text-sm text-ink/40">ไม่พบในทะเบียน — ใช้ชื่อที่พิมพ์ได้</div>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="rounded-lg border border-black/5 bg-field/40 p-3">
          <p className="text-xs font-semibold text-ink/50">เลขบัญชี</p>
          {bankAccounts.length > 0 ? (
            <div className="flex gap-2">
              <select
                value={selectedAccountNumber || ""}
                onChange={(e) => setSelectedAccountNumber(e.target.value || null)}
                className="mt-1 w-full rounded border border-black/10 bg-white px-2 py-1 text-sm font-bold font-mono text-ink focus:border-river focus:outline-none"
              >
                {selectedCustomerId === editTransfer?.customerId && !editTransfer?.accountNumber && <option value="">— ไม่ระบุบัญชี —</option>}
                {bankAccounts.map(a => (
                  <option key={a.accountNumber} value={a.accountNumber}>
                    {a.isPrimary ? "[หลัก] " : ""}{a.bankName} - {a.accountNumber} {a.accountName ? `(${a.accountName})` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleCopyBankAccount}
                disabled={!selectedAccountNumber}
                className="mt-1 flex items-center justify-center rounded bg-actionSecondary px-2 py-1 font-semibold text-white hover:bg-actionSecondary/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                title="คัดลอกเลขบัญชี"
              >
                <Copy size={16} />
                คัดลอก
              </button>
            </div>
          ) : (
            <p className="mt-1 text-sm font-mono font-bold text-ink/30">—</p>
          )}
        </div>
        <div className="rounded-lg border border-black/5 bg-field/40 p-3">
          <p className="text-xs font-semibold text-ink/50">ผู้สร้างรายการ</p>
          <p className="mt-1 text-sm font-semibold text-ink">{profile.name} · {profile.phone}</p>
        </div>
        <div className="rounded-lg border border-black/5 bg-field/40 p-3">
          <p className="text-xs font-semibold text-ink/50">วันเวลาสร้าง</p>
          <p className="mt-1 text-sm font-semibold text-ink">
            {formatBangkokDateTime(new Date())}
          </p>
        </div>
      </div>

      {/* ── Net Amount Summary ── */}
      <div className="rounded-lg border border-river/20 bg-river/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-ink/70">ยอดสุทธิที่ต้องจ่ายลูกค้า</span>
          <span className="text-2xl font-bold text-river">{formatCurrency(totalFromItems)}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-ink/50">ยอดสลิปรวม: {formatCurrency(totalFromSlips)}</span>
          {computedStatus === "paid" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-leaf/10 px-2 py-0.5 text-xs font-bold text-leaf">
              <CheckCircle2 size={12} /> จ่ายครบ
            </span>
          )}
          {computedStatus === "overpaid" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-clay/10 px-2 py-0.5 text-xs font-bold text-clay">
              <AlertCircle size={12} /> ชำระเกิน — ยอดเกิน {formatCurrency(Math.abs(totalFromItems - totalFromSlips))}
            </span>
          )}
          {computedStatus === "partial" && (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber/20 px-2 py-0.5 text-xs font-bold text-amber">
                <AlertCircle size={12} /> ค้างจ่าย — ยอดไม่ครบ {formatCurrency(Math.abs(totalFromItems - totalFromSlips))}
              </span>
              <button
                type="button"
                onClick={() => setIsBranchPayingRemaining(true)}
                className="ml-auto rounded-md bg-river px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-river/90 hover:-translate-y-0.5 transition-all focus:outline-none focus:ring-2 focus:ring-river/50"
              >
                🏢 สาขาจ่ายส่วนต่าง
              </button>
            </>
          )}
          {computedStatus === "branch_and_transfer" && (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-leaf/10 px-2 py-0.5 text-xs font-bold text-leaf">
                <CheckCircle2 size={12} /> โอน+สาขาจ่าย (สาขาจ่าย {formatCurrency(Math.abs(totalFromItems - totalFromSlips))})
              </span>
              <button
                type="button"
                onClick={() => setIsBranchPayingRemaining(false)}
                className="ml-auto rounded-md bg-clay px-2 py-1 text-[10px] font-bold text-white transition-colors hover:bg-clay/90"
              >
                ยกเลิกสาขาจ่าย
              </button>
            </>
          )}
          {computedStatus === "pending" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber/20 px-2 py-0.5 text-xs font-bold text-amber">
              <AlertCircle size={12} /> รอโอน
            </span>
          )}
          {computedStatus === "advance_payment" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/20 px-2 py-0.5 text-xs font-bold text-purple-600">
              <Banknote size={12} /> จ่ายล่วงหน้า
            </span>
          )}
        </div>
      </div>

      {/* ═══ Child 2: Selected Bills/Tickets ═══ */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-bold text-ink">
            <Banknote size={16} className="mr-1.5 inline-block text-leaf" />
            รายการบิลที่เลือก ({selectedItems.length})
          </h4>
          <button
            type="button"
            onClick={() => setShowItemPicker(!showItemPicker)}
            className="focus-ring flex items-center gap-1.5 rounded-md bg-leaf px-3 py-2 text-sm font-semibold text-white hover:bg-leaf/90"
          >
            {showItemPicker ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {showItemPicker ? "ซ่อนรายการ" : "เลือกบิลยาง / ใบชั่ง"}
          </button>
        </div>

        {/* Selected items table */}
        {selectedItems.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-black/10">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-black/5 bg-field/30 text-left text-xs font-bold text-ink/50">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">ประเภท</th>
                  <th className="px-3 py-2">ลูกค้า</th>
                  <th className="px-3 py-2 text-right">ยอดเงิน (฿)</th>
                  <th className="px-3 py-2 text-center">ลบ</th>
                </tr>
              </thead>
              <tbody>
                {selectedItems.map((item, idx) => (
                  <tr key={item.id} className="border-b border-black/5">
                    <td className="px-3 py-2 font-mono text-ink/40">{idx + 1}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${item.sourceType === "rubber_bill" ? "bg-leaf/10 text-leaf" : "bg-river/10 text-river"}`}>
                        {item.sourceType === "rubber_bill" ? "บิลรับซื้อ" : "ใบชั่ง"}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold">{item.customerName ?? "—"}</td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-river">{formatCurrency(item.amount)}</td>
                    <td className="px-3 py-2 text-center">
                      <button type="button" onClick={() => setSelectedItems((prev) => prev.filter((i) => i.id !== item.id))} className="inline-flex h-10 items-center gap-1 rounded-md bg-danger px-2 text-xs font-semibold text-white hover:bg-danger/90">
                        <Trash2 size={14} />
                        ลบ
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Item picker */}
        {showItemPicker && (
          <ItemPicker
            locationId={locationId}
            selectedItems={selectedItems}
            onSelect={(item) => setSelectedItems((prev) => [...prev, item])}
            onDeselect={(sourceId) => setSelectedItems((prev) => prev.filter((i) => i.sourceId !== sourceId))}
          />
        )}
      </div>

      {/* ═══ Child 1: Slips ═══ */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-bold text-ink">
            <FileImage size={16} className="mr-1.5 inline-block text-river" />
            สลิปโอนเงิน ({slips.length})
          </h4>
          <div className="flex gap-2">
            <button type="button" onClick={addEmptySlip} disabled={submitting || !online} title={online ? undefined : "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น"} className="focus-ring flex items-center gap-1.5 rounded-md bg-leaf px-3 py-2 text-sm font-semibold text-white hover:bg-leaf/90 disabled:cursor-not-allowed disabled:opacity-50">
              <Plus size={14} /> เพิ่มเอง
            </button>
            <button
              type="button"
              onClick={() => slipFileRef.current?.click()}
              disabled={submitting || !online || slipUploading}
              title={online ? undefined : "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น"}
              className="focus-ring flex items-center gap-1.5 rounded-md bg-river px-3 py-2 text-sm font-semibold text-white hover:bg-river/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {slipUploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              อ่านสลิป
            </button>
            <input
              ref={slipFileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              disabled={submitting || !online}
              onChange={(e) => {
                if (e.target.files) handleSlipUpload(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        {slips.length > 0 && (
          <div className="space-y-3">
            {slips.map((slip, idx) => (
              <SlipRow
                key={slip.id}
                slip={slip}
                index={idx}
                errors={slipErrors.get(slip.id)}
                onUpdate={updateSlip}
                onRemove={removeSlip}
              />
            ))}
          </div>
        )}

        {slips.length === 0 && (
          <p className="rounded-lg border border-dashed border-black/10 bg-field/30 py-6 text-center text-sm text-ink/40">
            ยังไม่มีสลิป — กด &quot;อ่านสลิป&quot; เพื่ออัปโหลดรูป หรือ &quot;เพิ่มเอง&quot;
          </p>
        )}
      </div>

      {/* ── Actions ── */}
      <div className="flex items-center justify-between border-t border-black/5 pt-4">
        <button type="button" onClick={onCancel} disabled={submitting} className="focus-ring rounded-md bg-actionSecondary px-4 py-2 text-sm font-semibold text-white hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-50">
          ยกเลิก
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || slipUploading || !online}
          title={online ? undefined : "โอนเงินใช้ได้เมื่อออนไลน์เท่านั้น"}
          className="focus-ring flex items-center gap-1.5 rounded-md bg-commit px-5 py-2 text-sm font-semibold text-white hover:bg-commit/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          {submitting ? "กำลังบันทึก..." : "บันทึก"}
        </button>
      </div>
    </div>
  );
}
