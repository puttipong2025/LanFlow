"use client";
import { CustomerModal } from "./master-data/CustomerModal";
import { MasterMoveDialog } from "./master-data/MasterMoveDialog";
import { MasterReadError } from "./master-data/MasterReadError";
import { useMasterDelete } from "@/hooks/useMasterDelete";
import { useMasterLifetime } from "@/hooks/useMasterLifetime";
import { MasterSortButton } from "./master-data/MasterSortButton";
import { canManageMasterRow, sortMasterRows } from "@/lib/master-data";

import { toast } from "sonner";
import { useState, useMemo } from "react";
import { Plus, Search, Edit3, Trash2, Smartphone, Check, X, Users, Copy, Star } from "lucide-react";
import type { Customer, Profile, Location } from "@/types";

import { useCustomers } from "@/hooks/useCustomers";
import { Loader2 } from "lucide-react";

export function CustomersModule({ locationId, online, profile, locations = [] }: { locationId: string; online: boolean; profile: Profile; locations?: Pick<Location, "id" | "name">[] }) {
  const { customers, isLoading, isError, isFetching, refetch, addCustomer, updateCustomer, deleteCustomer } = useCustomers();

  const [oldest, setOldest] = useState(false);
  const [moving, setMoving] = useState<Customer | null>(null);
  const deleteWithConfirmation = useMasterDelete(deleteCustomer.mutateAsync);
  const alive = useMasterLifetime();
  const canCreate = canManageMasterRow(profile, locationId);
  const [search, setSearch] = useState("");
  const [selectedBranch, setSelectedBranch] = useState("");
  const [selectedFsc, setSelectedFsc] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  // Available branches from customer data dynamically
  const branches = useMemo(() => {
    const set = new Set<string>();
    customers.forEach(c => {
      c.farms?.forEach(f => {
        if (f.address) set.add(f.address.trim());
      });
      if (c.defaultLocationId) set.add(c.defaultLocationId);
    });
    return Array.from(set).filter(Boolean);
  }, [customers]);

  // Filter & Search logic
  const filteredCustomers = useMemo(() => {
    return sortMasterRows(customers, oldest).filter(c => {
      const haystack = [
        c.mainName,
        c.legacyMemberId,
        c.legacyRecId,
        c.class,
        c.fscStatus,
        c.contacts?.map(contact => contact.phone).join(" "),
        c.farms?.map(farm => `${farm.ownerName} ${farm.address} ${farm.cardNumber}`).join(" "),
        c.bankAccounts?.map(bank => `${bank.bankName} ${bank.accountNumber} ${bank.accountName}`).join(" ")
      ].join(" ").toLowerCase();

      const matchesSearch = haystack.includes(search.toLowerCase());
      
      const matchesBranch = !selectedBranch || c.defaultLocationId === selectedBranch || c.farms?.some(f => f.address?.trim() === selectedBranch.trim());
      
      const matchesFsc = !selectedFsc || c.fscStatus === selectedFsc;

      return matchesSearch && matchesBranch && matchesFsc;
    });
  }, [customers, search, selectedBranch, selectedFsc, oldest]);

  // Pagination
  const totalPages = Math.max(Math.ceil(filteredCustomers.length / pageSize), 1);
  const currentPage = Math.min(page, totalPages);
  const visibleCustomers = filteredCustomers.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const firstVisible = filteredCustomers.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const lastVisible = Math.min(currentPage * pageSize, filteredCustomers.length);

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  function openAdd() {
    if (!canCreate) return;
    if (!online) {
      toast.error("เพิ่มลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    setEditingCustomer(null);
    setModalOpen(true);
  }

  function openEdit(customer: Customer) {
    if (!canManageMasterRow(profile, customer.defaultLocationId)) return;
    if (!online) {
      toast.error("แก้ไขลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    setEditingCustomer(customer);
    setModalOpen(true);
  }

  async function confirmDelete(customer: Customer) {
    if (!online || !canManageMasterRow(profile, customer.defaultLocationId)) return;
    await deleteWithConfirmation(customer);
  }

  const readError = isError && <MasterReadError hasRows={customers.length > 0} busy={isFetching} online={online} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      {readError}
      {moving && <MasterMoveDialog kind="customer" row={moving} online={online} onClose={() => setMoving(null)} />}
      {/* Header section with Premium design */}
      <div className="flex flex-col items-start gap-3 rounded-md border border-black/10 bg-white p-3 shadow-panel sm:p-4">
        <div>
          <h2 className="flex text-balance items-center gap-2 text-xl font-bold text-ink">
            <Users className="text-leaf" size={24} />
            จัดการรายชื่อลูกค้า (สมาชิก FSC)
          </h2>
          <p className="text-pretty text-sm text-ink/65">จัดการและสืบค้นข้อมูลรายชื่อสมาชิกชาวสวนและผู้ค้าขายยางพารา</p>
        </div>
        {canCreate && <button
          type="button"
          onClick={openAdd}
          disabled={!online}
          title={online ? "เพิ่มลูกค้าใหม่" : "เพิ่มลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น"}
          className="focus-ring flex h-10 w-full items-center justify-center gap-2 rounded-md bg-leaf px-4 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:bg-slate-300 sm:w-auto"
        >
          <Plus size={18} />
          เพิ่มลูกค้าใหม่
        </button>}
      </div>

      {/* Filter and Search controls */}
      <section className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <MasterSortButton oldest={oldest} onChange={() => { setOldest(!oldest); setPage(1); }} />
            {/* Page Size select */}
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="focus-ring h-10 rounded-lg border border-black/15 bg-white px-3 text-sm font-medium"
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size} value={size}>แสดง {size} แถว</option>
              ))}
            </select>

            {/* Branch filter */}
            <select
              aria-label="กรองสาขาลูกค้า"
              value={selectedBranch}
              onChange={(e) => {
                setSelectedBranch(e.target.value);
                setPage(1);
              }}
              className="focus-ring h-10 rounded-lg border border-black/15 bg-white px-3 text-sm font-medium"
            >
              <option value="">ทุกสาขา</option>
              {branches.map(b => (
                <option key={b} value={b}>{locations.find(location => location.id === b)?.name ?? b}</option>
              ))}
            </select>

            {/* FSC filter */}
            <select
              value={selectedFsc}
              onChange={(e) => {
                setSelectedFsc(e.target.value);
                setPage(1);
              }}
              className="focus-ring h-10 rounded-lg border border-black/15 bg-white px-3 text-sm font-medium"
            >
              <option value="">ทุกสถานะ FSC</option>
              <option value="yes">FSC: Yes</option>
              <option value="no">FSC: No</option>
            </select>
          </div>

          {/* Search bar */}
          <div className="relative w-full lg:w-72">
            <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-ink/40">
              <Search size={18} />
            </span>
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="ค้นหาชื่อ, รหัส, เบอร์โทร, บัตร..."
              className="focus-ring h-10 w-full rounded-lg border border-black/15 bg-white pl-10 pr-3 text-sm placeholder:text-ink/40"
            />
          </div>
        </div>

        {/* Data Table */}
        <div className="mt-4 overflow-x-auto rounded-lg border border-black/5">
          <table className="w-full min-w-[1000px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-black/10 bg-slate-50 text-left text-ink/75 font-semibold">
                <th className="px-4 py-3">จัดการ</th>
                <th className="px-4 py-3">รหัสสมาชิก</th>
                <th className="px-4 py-3">ชื่อหลัก</th>
                <th className="px-4 py-3">ประเภทชำระเงิน</th>
                <th className="px-4 py-3">ข้อมูลฟาร์ม / สาขา</th>
                <th className="px-4 py-3">บัญชีธนาคาร</th>
                <th className="px-4 py-3">เบอร์โทรศัพท์</th>
                <th className="px-4 py-3 text-center">FSC</th>
              </tr>
            </thead>
            <tbody>
              {visibleCustomers.map((cust) => (
                <tr key={cust.id} className="border-b border-black/5 hover:bg-slate-50/50 transition-colors">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      {canManageMasterRow(profile, cust.defaultLocationId) && <>
                      <button type="button" onClick={() => setMoving(cust)} disabled={!online} className="focus-ring h-10 rounded-md border border-black/15 bg-white px-3 text-sm font-semibold disabled:opacity-50" aria-label="ย้ายประเภทลูกค้า">ย้าย</button>
                      <button type="button" onClick={() => openEdit(cust)} disabled={!online}
                        title={online ? "แก้ไขข้อมูลลูกค้า" : "แก้ไขลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น"}
                        aria-label={online ? "แก้ไขข้อมูลลูกค้า" : "แก้ไขลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น"}
                        className="inline-flex h-10 items-center gap-1.5 rounded-md bg-amber px-3 text-sm font-semibold text-white hover:bg-amber/90 disabled:cursor-not-allowed disabled:opacity-45">
                        <Edit3 size={16} /> แก้
                      </button>
                      <button type="button" onClick={() => confirmDelete(cust)} disabled={!online}
                        title={online ? "ลบข้อมูลลูกค้า" : "ลบลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น"}
                        aria-label={online ? "ลบข้อมูลลูกค้า" : "ลบลูกค้าใช้ได้เมื่อออนไลน์เท่านั้น"}
                        className="inline-flex h-10 items-center gap-1.5 rounded-md bg-clay px-3 text-sm font-semibold text-white hover:bg-clay/90 disabled:cursor-not-allowed disabled:opacity-45">
                        <Trash2 size={16} /> ลบ
                      </button>
                    </>}
                    </div>
                  </td>
                  {/* รหัสสมาชิก */}
                  <td className="px-4 py-3 font-semibold text-leaf">
                    {cust.legacyMemberId || cust.clientTempId?.slice(-6) || "ทั่วไป"}
                  </td>
                  
                  {/* ชื่อหลัก */}
                  <td className="px-4 py-3 font-medium text-ink">
                    {cust.mainName}
                  </td>
                  
                  {/* ประเภท (Class) */}
                  <td className="px-4 py-3">
                    <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      cust.class === "สาขานี้จ่าย" ? "bg-emerald-100 text-emerald-800" : "bg-sky-100 text-sky-800"
                    }`}>
                      {cust.class === "สาขานี้จ่าย" ? "ชาวสวน (สาขาจ่าย)" : "ผู้ค้าขาย(สาขาใหญ่จ่าย)"}
                    </span>
                  </td>
                  
                  {/* ข้อมูลฟาร์ม */}
                  <td className="px-4 py-3">
                    {cust.farms && cust.farms.length > 0 ? (
                      <div className="space-y-1">
                        {cust.farms.map((f, idx) => (
                          <div key={f.id || idx} className="text-xs text-ink/70">
                            <span className="font-medium text-ink">{f.ownerName}</span>
                            {f.address && ` (${f.address})`}
                            {f.cardNumber && <span className="block text-ink/50 text-[10px]">บัตร: {f.cardNumber}</span>}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-ink/30">—</span>
                    )}
                  </td>

                  {/* บัญชีธนาคาร */}
                  <td className="px-4 py-3">
                    {cust.bankAccounts && cust.bankAccounts.length > 0 ? (
                      <div className="space-y-1 max-w-[240px]">
                        {[...cust.bankAccounts].sort((a, b) => (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0)).map((bank, idx) => (
                          <div key={bank.id || idx} className={`rounded p-1.5 text-[11px] ${
                            bank.isPrimary
                              ? "bg-amber-50 border border-amber-300/60 ring-1 ring-amber-200/50"
                              : "bg-sky-50/60"
                          }`}>
                            <div className="flex items-center gap-1">
                              {bank.isPrimary && <Star size={10} className="text-amber-500 fill-amber-400 flex-shrink-0" />}
                              <span className={`font-bold ${bank.isPrimary ? 'text-amber-800' : 'text-sky-800'}`}>{bank.bankName}</span>
                              {bank.isPrimary && <span className="text-[9px] bg-amber-200/70 text-amber-900 px-1 rounded font-bold">หลัก</span>}
                            </div>
                            <div className="flex items-center gap-1 mt-0.5">
                              <span className="font-mono text-ink/80 text-[11px]">{bank.accountNumber}</span>
                              <button
                                type="button"
                                onClick={() => { navigator.clipboard.writeText(bank.accountNumber); }}
                                title="คัดลอกเลขบัญชี"
                className="inline-flex h-10 items-center justify-center gap-1 rounded bg-actionSecondary px-2 text-xs font-semibold text-white transition-colors hover:bg-actionSecondary/90"
                              >
                                <Copy size={9} />
                                คัดลอก
                              </button>
                            </div>
                            <span className="block text-ink/50 text-[10px] truncate">{bank.accountName}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-ink/30">—</span>
                    )}
                  </td>

                  {/* เบอร์โทร */}
                  <td className="px-4 py-3">
                    {cust.contacts && cust.contacts.length > 0 ? (
                      <div className="space-y-1">
                        {cust.contacts.map((contact, idx) => (
                          <div key={contact.id || idx} className="text-xs font-medium text-ink/80 flex items-center gap-1">
                            <Smartphone size={12} className="text-leaf/65" />
                            {contact.phone}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-ink/30">—</span>
                    )}
                  </td>

                  {/* FSC */}
                  <td className="px-4 py-3 text-center">
                    <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                      cust.fscStatus === "yes" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-400"
                    }`}>
                      {cust.fscStatus === "yes" ? <Check size={14} /> : <X size={14} />}
                    </span>
                  </td>

                </tr>
              ))}
              {!isError && visibleCustomers.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-ink/40">
                    ไม่พบข้อมูลสมาชิกหรือลูกค้าในตารางคิวรี
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination details */}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-sm text-ink/75">
          <p>แสดง {firstVisible} ถึง {lastVisible} จากทั้งหมด {filteredCustomers.length} แถว</p>
          
          <div className="flex gap-1 items-center">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className="h-9 rounded-lg bg-actionSecondary px-2.5 text-sm font-semibold text-white transition-all hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-30"
            >
              ◀ ก่อนหน้า
            </button>
            {(() => {
              const maxButtons = 5;
              let start = Math.max(1, currentPage - Math.floor(maxButtons / 2));
              const end = Math.min(totalPages, start + maxButtons - 1);
              start = Math.max(1, end - maxButtons + 1);
              const pages: number[] = [];
              for (let i = start; i <= end; i++) pages.push(i);
              return pages.map((pageNo) => (
                <button
                  key={pageNo}
                  type="button"
                  onClick={() => setPage(pageNo)}
                  className={`h-9 w-9 rounded-lg border text-sm font-semibold transition-all ${
                    currentPage === pageNo
                      ? "border-leaf bg-leaf text-white"
                      : "border-actionSecondary bg-actionSecondary text-white hover:bg-actionSecondary/90"
                  }`}
                >
                  {pageNo}
                </button>
              ));
            })()}
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(currentPage + 1)}
              className="h-9 rounded-lg bg-actionSecondary px-2.5 text-sm font-semibold text-white transition-all hover:bg-actionSecondary/90 disabled:cursor-not-allowed disabled:opacity-30"
            >
              ถัดไป ▶
            </button>
          </div>
        </div>
      </section>

      {/* Customer Add/Edit Modal */}
      {modalOpen && (
        <CustomerModal
          customer={editingCustomer}
          locationId={locationId}
          online={online}
          onClose={() => setModalOpen(false)}
          onSave={async cust => { const result = await (editingCustomer ? updateCustomer : addCustomer).mutateAsync(cust); if (!alive.current) return result; toast.success('บันทึกข้อมูลลูกค้าสำเร็จ'); setModalOpen(false); return result; }}
        />
      )}
    </div>
  );
}
