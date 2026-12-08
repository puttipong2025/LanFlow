"use client";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Smartphone, CreditCard, ShieldCheck, Check, Copy, Star } from "lucide-react";
import type { Customer, CustomerContact, CustomerBankAccount, CustomerFarm } from "@/types";
import { makeClientTempId, makeIdempotencyKey, todayInputValue } from "@/lib/format";
import { cn } from "@/lib/cn";
import { ModalShell } from "@/components/shared/ModalShell";
import type { MasterWrite } from "@/lib/master-data";
import { useMasterSubmission } from "@/hooks/useMasterSubmission";
import { CustomerFarmFields } from "./CustomerFarmFields";
// Sub-component Modal for Adding/Editing Customer details
type CustomerModalProps = {
  customer: Customer | null;
  locationId: string;
  online: boolean;
  onClose: () => void;
  onSave: (customer: MasterWrite<Customer>) => Promise<unknown>;
};

export function CustomerModal({
  customer,
  locationId,
  online,
  onClose,
  onSave
}: CustomerModalProps) {
  const [mainName, setMainName] = useState(customer?.mainName ?? "");

  const [identity] = useState(() => { const id = makeClientTempId('cust'); return { id, key: makeIdempotencyKey('create', id) }; });
  const legacyMemberId = customer?.legacyMemberId ?? '';
  const submission = useMasterSubmission(onSave);
  const [fscStatus, setFscStatus] = useState(customer?.fscStatus ?? "no");
  const [customerClass, setCustomerClass] = useState<Customer["class"]>(customer?.class ?? "สาขานี้จ่าย");
  
  // Repeatable field groups
  const [contacts, setContacts] = useState<CustomerContact[]>(customer?.contacts ?? []);
  const [bankAccounts, setBankAccounts] = useState<CustomerBankAccount[]>(customer?.bankAccounts ?? []);
  const [farms, setFarms] = useState<CustomerFarm[]>(customer?.farms ?? []);

  // 1. Phone Contacts handlers
  function addContactRow() {
    setContacts(prev => [...prev, { id: makeClientTempId("contact"), phone: "" }]);
  }
  function removeContactRow(id: string) {
    setContacts(prev => prev.filter(c => c.id !== id));
  }
  function updateContactRow(id: string, phone: string) {
    setContacts(prev => prev.map(c => c.id === id ? { ...c, phone } : c));
  }

  // 2. Bank Accounts handlers
  function addBankRow() {
    const isFirst = bankAccounts.length === 0;
    setBankAccounts(prev => [...prev, { id: makeClientTempId("bank"), bankName: "ธ.ก.ส.", accountNumber: "", accountName: "", isPrimary: isFirst }]);
  }
  function removeBankRow(id: string) {
    setBankAccounts(prev => {
      const updated = prev.filter(b => b.id !== id);
      // If we removed the primary, auto-promote the first remaining
      if (updated.length > 0 && !updated.some(b => b.isPrimary)) {
        updated[0] = { ...updated[0], isPrimary: true };
      }
      return updated;
    });
  }
  function updateBankRow(id: string, patch: Partial<Omit<CustomerBankAccount, "id">>) {
    setBankAccounts(prev => prev.map(b => b.id === id ? { ...b, ...patch } : b));
  }
  function setPrimaryBank(id: string) {
    setBankAccounts(prev => prev.map(b => ({ ...b, isPrimary: b.id === id })));
  }
  const [copiedBankId, setCopiedBankId] = useState<string | null>(null);
  function copyAccountNumber(id: string, num: string) {
    navigator.clipboard.writeText(num);
    setCopiedBankId(id);
    setTimeout(() => setCopiedBankId(null), 1500);
  }

  // 3. Farm Details handlers
  function addFarmRow() {
    setFarms(prev => [...prev, { id: makeClientTempId("farm"), ownerName: "", address: "", cardNumber: "" }]);
  }
  function removeFarmRow(id: string) {
    setFarms(prev => prev.filter(f => f.id !== id));
  }
  function updateFarmRow(id: string, patch: Partial<Omit<CustomerFarm, "id">>) {
    setFarms(prev => prev.map(f => f.id === id ? { ...f, ...patch } : f));
  }

  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submission.busy) return;
    if (!online) {
      toast.error("บันทึกข้อมูลลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }

    const errors: string[] = [];

    if (!mainName.trim()) {
      errors.push("กรุณากรอกชื่อหลัก");
    }

    const filledContacts = contacts.filter(c => c.phone.trim() !== "");
    filledContacts.forEach((c, idx) => {
      const digits = c.phone.replace(/\D/g, "");
      if (digits.length < 9 || digits.length > 10) {
        errors.push(`เบอร์โทรรายการที่ ${idx + 1} ("${c.phone}") ต้องเป็นตัวเลข 9-10 หลัก`);
      }
    });

    const filledFarms = farms.filter(f => f.ownerName.trim() !== "" || f.address.trim() !== "" || f.cardNumber.trim() !== "");
    filledFarms.forEach((f, idx) => {
      if (f.cardNumber.trim() !== "") {
        const digits = f.cardNumber.replace(/\D/g, "");
        if (digits.length !== 13) {
          errors.push(`เลขบัตรประชาชนฟาร์มรายการที่ ${idx + 1} ("${f.cardNumber}") ต้องเป็นตัวเลข 13 หลัก (ปัจจุบัน ${digits.length} หลัก)`);
        }
      }
    });

    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }

    setValidationErrors([]);

    const clientTempId = customer?.clientTempId ?? identity.id;
    const timestampId = customer?.legacyRecId ?? new Date().getTime().toString();
    const cleanMemberId = legacyMemberId.trim();

    void submission.submit({
      id: customer?.id ?? clientTempId,
      clientTempId,
      legacyRecId: timestampId,
      legacyMemberId: cleanMemberId || undefined,
      class: customerClass,
      mainName: mainName.trim(),
      fscStatus,
      startingPointsDate: customer?.startingPointsDate ?? todayInputValue(),
      defaultLocationId: customer ? customer.defaultLocationId : locationId,
      syncStatus: customer?.syncStatus ?? "pending",
      idempotencyKey: customer?.idempotencyKey ?? identity.key,
      revisionNo: customer?.revisionNo ?? 0,
      requestId: identity.key,
      recordStatus: customer?.recordStatus ?? "active",
      
      contacts: filledContacts,
      bankAccounts: bankAccounts.filter(b => b.accountNumber.trim() !== ""),
      farms: filledFarms
    });
  }

  return (
    <ModalShell title={customer ? 'แก้ไขข้อมูลลูกค้า' : 'เพิ่มข้อมูลลูกค้าใหม่'} onClose={onClose} closeDisabled={submission.locked} nativeModal closeOnEscape size="wide">
        <form onSubmit={handleSubmit} className="space-y-6" aria-busy={submission.busy}>
          {submission.error && <p role="alert" className="text-pretty rounded-md bg-rose-50 p-3 text-sm text-rose-800">{submission.error}</p>}
          <fieldset disabled={submission.locked} className="space-y-6">

          {/* Validation errors banner */}
          {validationErrors.length > 0 && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 p-4">
              <p className="text-sm font-bold text-rose-800 mb-1">⚠️ กรุณาแก้ไขข้อมูลก่อนบันทึก:</p>
              <ul className="list-disc list-inside space-y-0.5">
                {validationErrors.map((err, i) => (
                  <li key={i} className="text-xs text-rose-700">{err}</li>
                ))}
              </ul>
            </div>
          )}
          
          {/* Section 1: Main customer details */}
          <div className="bg-slate-50 rounded-xl p-4 border border-black/5">
            <h3 className="text-sm font-bold text-ink mb-3">ข้อมูลสมาชิกหลัก</h3>
            
            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-xs font-bold text-ink/75 mb-1">รหัสสมาชิก</label>
                <input
                  type="text"
                                    aria-label="รหัสสมาชิก"
                  value={legacyMemberId || "กำหนดอัตโนมัติเมื่อบันทึก"}
                  readOnly
                  
                  className="focus-ring h-10 w-full rounded-lg border border-black/15 bg-slate-100 text-ink/60 px-3 text-sm font-semibold cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-ink/75 mb-1">ชื่อหลักของสมาชิก *</label>
                <input
                  type="text"
                  aria-label="ชื่อหลัก"
                  value={mainName}
                  onChange={(e) => setMainName(e.target.value)}
                  placeholder="เช่น นางอรนิตย์ สุภากรณ์"
                  required
                  className="focus-ring h-10 w-full rounded-lg border border-black/15 bg-white px-3 text-sm font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-ink/75 mb-1">สถานะ FSC</label>
                <div className="flex flex-col items-start gap-3 text-sm font-medium">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="fscStatus"
                      value="yes"
                      checked={fscStatus === "yes"}
                      onChange={() => setFscStatus("yes")}
                      className="text-leaf focus:ring-leaf h-4 w-4"
                    />
                    Yes (เป็น)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="fscStatus"
                      value="no"
                      checked={fscStatus === "no"}
                      onChange={() => setFscStatus("no")}
                      className="text-leaf focus:ring-leaf h-4 w-4"
                    />
                    No (ไม่เป็น)
                  </label>
                </div>
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-bold text-ink/75 mb-1.5">Class / ประเภทการจ่ายเงิน</label>
                <div className="flex flex-col gap-3 text-sm font-medium">
                  <label className="flex items-center gap-2 cursor-pointer bg-white px-4 py-2 border rounded-lg hover:bg-slate-50 transition-colors">
                    <input
                      type="radio"
                      name="customerClass"
                      value="สาขานี้จ่าย"
                      checked={customerClass === "สาขานี้จ่าย"}
                      onChange={() => setCustomerClass("สาขานี้จ่าย")}
                      className="text-leaf focus:ring-leaf h-4 w-4"
                    />
                    <div>
                      <span className="block font-bold text-emerald-800 text-xs">ชาวสวน (สาขานี้จ่าย)</span>
                      <span className="text-[10px] text-ink/50">จ่ายค่าสินค้าหน้าลานข้าวพาราโดยตรง</span>
                    </div>
                  </label>
                  
                  <label className="flex items-center gap-2 cursor-pointer bg-white px-4 py-2 border rounded-lg hover:bg-slate-50 transition-colors">
                    <input
                      type="radio"
                      name="customerClass"
                      value="สาขาใหญ่จ่าย"
                      checked={customerClass === "สาขาใหญ่จ่าย"}
                      onChange={() => setCustomerClass("สาขาใหญ่จ่าย")}
                      className="text-leaf focus:ring-leaf h-4 w-4"
                    />
                    <div>
                      <span className="block font-bold text-sky-800 text-xs">ผู้ค้าขาย (สาขาใหญ่จ่าย)</span>
                      <span className="text-[10px] text-ink/50">โอนชำระเงินก้อนใหญ่ผ่านสำนักงานใหญ่</span>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Contacts & Bank details */}
          <div className="grid grid-cols-1 gap-5">
            
            {/* Phone contact fields */}
            <div className="card border rounded-xl overflow-hidden shadow-sm bg-white">
              <div className="bg-amber-500/10 border-b px-4 py-2.5 flex items-center justify-between">
                <span className="text-xs font-bold text-amber-900 flex items-center gap-1">
                  <Smartphone size={14} />
                  รายการเบอร์โทรศัพท์
                </span>
                <button
                  type="button"
                  onClick={addContactRow}
                  className="rounded bg-amber-500 text-white px-2 py-0.5 text-xs font-bold hover:bg-amber-600 active:scale-95 transition-all"
                >
                  ➕ เพิ่ม
                </button>
              </div>
              <div className="space-y-4 p-3">
                {contacts.map((c, idx) => (
                  <fieldset key={c.id || idx} className="min-w-0 space-y-3 rounded-lg border border-black/10 p-3">
                    <legend className="px-1 text-xs font-bold text-ink">เบอร์โทรศัพท์ที่ {idx + 1}</legend>
                    <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
                      <span>เบอร์โทรศัพท์</span>
                      <input
                        type="text"
                        value={c.phone}
                        onChange={(e) => updateContactRow(c.id, e.target.value.replace(/\D/g, ""))}
                        placeholder="กรอกเบอร์โทรศัพท์"
                        className="h-10 w-full rounded border px-2 focus:ring-1 focus:ring-amber-500 focus:outline-none"
                      />
                    </label>
                    <div>
                      <button
                        type="button"
                        onClick={() => removeContactRow(c.id)}
                        className="focus-ring h-10 px-3 rounded bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors"
                      >
                        ลบ
                      </button>
                    </div>
                  </fieldset>
                ))}
                {contacts.length === 0 && (
                  <p className="py-4 text-center text-xs text-ink/50">ยังไม่มีรายการเบอร์โทรศัพท์</p>
                )}
              </div>
            </div>

            {/* Bank account fields */}
            <div className="card border rounded-xl overflow-hidden shadow-sm bg-white">
              <div className="flex items-center justify-between border-b bg-river/10 px-4 py-2.5">
                <span className="flex items-center gap-1 text-xs font-bold text-ink">
                  <CreditCard size={14} />
                  บัญชีธนาคารผู้ขาย
                  <span className="text-[10px] font-normal text-ink/50 ml-1">(กำหนดบัญชีหลักได้ 1 บัญชี)</span>
                </span>
                <button
                  type="button"
                  onClick={addBankRow}
                  className="rounded bg-river px-2 py-0.5 text-xs font-bold text-white transition-all hover:bg-river/90 active:scale-95"
                >
                  ➕ เพิ่ม
                </button>
              </div>
              <div className="space-y-4 p-3">
                {bankAccounts.map((b, idx) => (
                  <fieldset key={b.id || idx} className={cn("min-w-0 space-y-3 rounded-lg border border-black/10 p-3", b.isPrimary && "bg-amber-50/60")}>
                    <legend className="px-1 text-xs font-bold text-ink">บัญชีธนาคารที่ {idx + 1}</legend>
                    <div>
                      <button
                        type="button"
                        onClick={() => setPrimaryBank(b.id)}
                        title={b.isPrimary ? 'บัญชีหลักปัจจุบัน' : 'กำหนดเป็นบัญชีหลัก'}
                        aria-pressed={b.isPrimary}
                        className={cn("focus-ring inline-flex h-10 items-center justify-center gap-1 rounded-md px-3 text-xs font-semibold", b.isPrimary ? "bg-river text-white" : "bg-actionSecondary text-white")}
                      >
                        <Star size={13} className={b.isPrimary ? "fill-current" : undefined} />
                        {b.isPrimary ? "บัญชีหลัก" : "ตั้งเป็นหลัก"}
                      </button>
                    </div>
                    <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
                      <span>ธนาคาร</span>
                      <select
                        aria-label="ธนาคาร"
                        value={b.bankName}
                        onChange={(e) => updateBankRow(b.id, { bankName: e.target.value })}
                        className="h-10 w-full rounded border px-1 focus:outline-none focus:ring-1 focus:ring-river"
                      >
                        <option value="ธ.ก.ส.">ธ.ก.ส.</option>
                        <option value="กสิกรไทย">กสิกรไทย</option>
                        <option value="กสิกรไทย (KBank)">กสิกรไทย (KBank)</option>
                        <option value="ไทยพาณิชย์">ไทยพาณิชย์</option>
                        <option value="ไทยพาณิชย์ (SCB)">ไทยพาณิชย์ (SCB)</option>
                        <option value="กรุงเทพ">กรุงเทพ</option>
                        <option value="กรุงเทพ (BBL)">กรุงเทพ (BBL)</option>
                        <option value="กรุงไทย">กรุงไทย</option>
                        <option value="กรุงไทย (KTB)">กรุงไทย (KTB)</option>
                        <option value="กรุงศรีอยุธยา (Krungsri)">กรุงศรีอยุธยา</option>
                        <option value="ออมสิน">ออมสิน</option>
                        <option value="ออมสิน (GSB)">ออมสิน (GSB)</option>
                        <option value="ทหารไทยธนชาต (ttb)">ทหารไทยธนชาต (ttb)</option>
                        <option value="พร้อมเพย์">พร้อมเพย์ (PromptPay)</option>
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
                      <span>เลขบัญชี</span>
                      <input
                        type="text"
                        value={b.accountNumber}
                        onChange={(e) => updateBankRow(b.id, { accountNumber: e.target.value.replace(/\D/g, "") })}
                        placeholder="เลขบัญชี"
                        className="h-10 w-full rounded border px-2 font-mono focus:outline-none focus:ring-1 focus:ring-river"
                      />
                    </label>
                    <label className="grid min-w-0 gap-1 text-xs font-semibold text-ink/75">
                      <span>ชื่อบัญชี</span>
                      <input
                        type="text"
                        value={b.accountName}
                        onChange={(e) => updateBankRow(b.id, { accountName: e.target.value })}
                        placeholder="ชื่อบัญชี"
                        className="h-10 w-full rounded border px-2 focus:outline-none focus:ring-1 focus:ring-river"
                      />
                    </label>
                    <div>
                      {b.accountNumber.trim() && (
                        <button
                          type="button"
                          onClick={() => copyAccountNumber(b.id, b.accountNumber)}
                          title="คัดลอกเลขบัญชี"
                          aria-label="คัดลอกเลขบัญชี"
                          className={`inline-flex items-center justify-center h-7 w-7 rounded-md transition-all ${
                            copiedBankId === b.id
                              ? 'bg-emerald-100 text-emerald-600'
                              : 'bg-slate-100 text-slate-500 hover:bg-sky-100 hover:text-sky-600'
                          }`}
                        >
                          {copiedBankId === b.id ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                      )}
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => removeBankRow(b.id)}
                        className="focus-ring h-10 px-3 rounded bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors"
                      >
                        ลบ
                      </button>
                    </div>
                  </fieldset>
                ))}
                {bankAccounts.length === 0 && (
                  <p className="py-4 text-center text-xs text-ink/50">ยังไม่มีข้อมูลบัญชีธนาคาร</p>
                )}
              </div>
            </div>

          </div>

          <CustomerFarmFields farms={farms} addFarmRow={addFarmRow} removeFarmRow={removeFarmRow} updateFarmRow={updateFarmRow} />
          </fieldset>
          {/* Actions */}
          <div className="flex items-center justify-end gap-3 border-t border-black/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submission.locked}
              className="h-10 rounded-lg bg-actionSecondary px-4 text-sm font-semibold text-white transition-colors hover:bg-actionSecondary/90"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={!online || submission.busy}
              className="h-10 rounded-lg bg-commit px-5 text-sm font-semibold text-white shadow hover:bg-commit/90 transition-colors flex items-center gap-1.5 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <ShieldCheck size={18} />
              {submission.busy ? "กำลังบันทึก…" : submission.uncertain ? "ตรวจผลอีกครั้ง" : "บันทึกข้อมูล"}
            </button>
          </div>

        </form>
    </ModalShell>
  );
}
