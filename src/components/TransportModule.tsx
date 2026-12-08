"use client";
import { TransportModal } from "./master-data/TransportModal";
import { MasterMoveDialog } from "./master-data/MasterMoveDialog";
import { MasterReadError } from "./master-data/MasterReadError";
import { useMasterDelete } from "@/hooks/useMasterDelete";
import { useMasterLifetime } from "@/hooks/useMasterLifetime";
import { MasterSortButton } from "./master-data/MasterSortButton";
import { canManageMasterRow, sortMasterRows } from "@/lib/master-data";

import { toast } from "sonner";
import { useState, useMemo } from "react";
import { Plus, Search, Edit3, Trash2, Smartphone, Truck, Copy, Star } from "lucide-react";
import type { TransportStaff, Profile } from "@/types";


import { useTransportStaffs } from "@/hooks/useTransportStaffs";

export function TransportModule({ locationId, online, profile }: { locationId: string; online: boolean; profile: Profile }) {
  const { staffs, isLoading, isError, isFetching, refetch, addStaff, updateStaff, deleteStaff } = useTransportStaffs();
  const [oldest, setOldest] = useState(false);
  const [moving, setMoving] = useState<TransportStaff | null>(null);
  const deleteWithConfirmation = useMasterDelete(deleteStaff.mutateAsync);
  const alive = useMasterLifetime();
  const canCreate = canManageMasterRow(profile, locationId);
  const [search, setSearch] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<TransportStaff | null>(null);

  // Filter & Search logic
  const filteredStaffs = useMemo(() => {
    return sortMasterRows(staffs, oldest).filter(v => {
      const haystack = [
        v.mainName,
        v.legacyMemberId,
        v.contacts?.map(c => c.phone).join(" "),
        v.plates?.map(p => p.plateNumber).join(" "),
        v.bankAccounts?.map(b => `${b.bankName} ${b.accountNumber} ${b.accountName}`).join(" ")
      ].join(" ").toLowerCase();
      return haystack.includes(search.toLowerCase());
    });
  }, [staffs, search, oldest]);

  // Pagination
  const totalPages = Math.max(Math.ceil(filteredStaffs.length / pageSize), 1);
  const currentPage = Math.min(page, totalPages);
  const visibleStaffs = filteredStaffs.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const firstVisible = filteredStaffs.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const lastVisible = Math.min(currentPage * pageSize, filteredStaffs.length);

  function openAdd() {
    if (!canCreate) return;
    if (!online) {
      toast.error("เพิ่มขนส่งและพนักงานใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    setEditingStaff(null);
    setModalOpen(true);
  }

  function openEdit(staff: TransportStaff) {
    if (!canManageMasterRow(profile, staff.defaultLocationId)) return;
    if (!online) {
      toast.error("แก้ไขขนส่งและพนักงานใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    setEditingStaff(staff);
    setModalOpen(true);
  }

  async function confirmDelete(staff: TransportStaff) {
    if (!online || !canManageMasterRow(profile, staff.defaultLocationId)) return;
    await deleteWithConfirmation(staff);
  }

  const readError = isError && <MasterReadError hasRows={staffs.length > 0} busy={isFetching} online={online} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      {readError}
      {moving && <MasterMoveDialog kind="transport" row={moving} online={online} onClose={() => setMoving(null)} />}
      {/* Header */}
      <div className="flex flex-col items-start gap-3 rounded-md border border-black/10 bg-white p-3 shadow-panel sm:p-4">
        <div>
          <h2 className="flex text-balance items-center gap-2 text-xl font-bold text-ink">
            <Truck className="text-leaf" size={24} />
            จัดการขนส่งและพนักงาน
          </h2>
          <p className="text-pretty text-sm text-ink/65">จัดการข้อมูลคนขนส่ง ทะเบียนรถ และบัญชีธนาคาร</p>
        </div>
        {canCreate && <button
          type="button"
          onClick={openAdd}
          disabled={!online}
          title={online ? "เพิ่มขนส่งและพนักงานใหม่" : "เพิ่มข้อมูลใช้ได้เมื่อออนไลน์เท่านั้น"}
          className="focus-ring flex h-10 w-full items-center justify-center gap-2 rounded-md bg-leaf px-4 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:bg-slate-300 sm:w-auto"
        >
          <Plus size={18} />
          เพิ่มขนส่งและพนักงานใหม่
        </button>}
      </div>

      {/* Filter and Search */}
      <section className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <MasterSortButton oldest={oldest} onChange={() => { setOldest(!oldest); setPage(1); }} />
            <select
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
              className="focus-ring h-10 rounded-lg border border-black/15 bg-white px-3 text-sm font-medium"
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size} value={size}>แสดง {size} แถว</option>
              ))}
            </select>
          </div>

          <div className="relative w-full lg:w-72">
            <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-ink/40">
              <Search size={18} />
            </span>
            <input
              type="text"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="ค้นหาชื่อ, รหัส, ทะเบียน, เบอร์โทร..."
              className="focus-ring h-10 w-full rounded-lg border border-black/15 bg-white pl-10 pr-3 text-sm placeholder:text-ink/40"
            />
          </div>
        </div>

        {/* Data Table */}
        <div className="mt-4 overflow-x-auto rounded-lg border border-black/5">
          <table className="w-full min-w-[900px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-black/10 bg-slate-50 text-left text-ink/75 font-semibold">
                <th className="px-4 py-3">จัดการ</th>
                <th className="px-4 py-3">รหัสสมาชิก</th>
                <th className="px-4 py-3">ชื่อหลัก</th>
                <th className="px-4 py-3">ทะเบียนรถ</th>
                <th className="px-4 py-3">บัญชีธนาคาร</th>
                <th className="px-4 py-3">เบอร์โทรศัพท์</th>
              </tr>
            </thead>
            <tbody>
              {visibleStaffs.map((v) => (
                <tr key={v.id} className="border-b border-black/5 hover:bg-slate-50/50 transition-colors">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      {canManageMasterRow(profile, v.defaultLocationId) && <>
                      <button type="button" onClick={() => setMoving(v)} disabled={!online} className="focus-ring h-10 rounded-md border border-black/15 bg-white px-3 text-sm font-semibold disabled:opacity-50" aria-label="ย้ายประเภทขนส่งและพนักงาน">ย้าย</button>
                      <button type="button" onClick={() => openEdit(v)} disabled={!online}
                        title={online ? "แก้ไข" : "แก้ไขใช้ได้เมื่อออนไลน์เท่านั้น"}
                        aria-label={online ? "แก้ไข" : "แก้ไขใช้ได้เมื่อออนไลน์เท่านั้น"}
                        className="inline-flex h-10 items-center gap-1.5 rounded-md bg-amber px-3 text-sm font-semibold text-white hover:bg-amber/90 disabled:cursor-not-allowed disabled:opacity-45">
                        <Edit3 size={16} /> แก้
                      </button>
                      <button type="button" onClick={() => confirmDelete(v)} disabled={!online}
                        title={online ? "ลบ" : "ลบใช้ได้เมื่อออนไลน์เท่านั้น"}
                        aria-label={online ? "ลบ" : "ลบใช้ได้เมื่อออนไลน์เท่านั้น"}
                        className="inline-flex h-10 items-center gap-1.5 rounded-md bg-clay px-3 text-sm font-semibold text-white hover:bg-clay/90 disabled:cursor-not-allowed disabled:opacity-45">
                        <Trash2 size={16} /> ลบ
                      </button>
                    </>}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-semibold text-indigo-600">
                    {v.legacyMemberId || v.clientTempId?.slice(-6) || "—"}
                  </td>
                  <td className="px-4 py-3 font-medium text-ink">{v.mainName}</td>
                  
                  {/* ทะเบียนรถ */}
                  <td className="px-4 py-3">
                    {v.plates && v.plates.length > 0 ? (
                      <div className="space-y-1">
                        {v.plates.map((p, idx) => (
                          <div key={p.id || idx} className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800 mr-1">
                            <Truck size={10} />
                            {p.plateNumber}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-ink/30">—</span>
                    )}
                  </td>

                  {/* บัญชีธนาคาร */}
                  <td className="px-4 py-3">
                    {v.bankAccounts && v.bankAccounts.length > 0 ? (
                      <div className="space-y-1 max-w-[240px]">
                        {[...v.bankAccounts].sort((a, b) => (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0)).map((bank, idx) => (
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
                    {v.contacts && v.contacts.length > 0 ? (
                      <div className="space-y-1">
                        {v.contacts.map((contact, idx) => (
                          <div key={contact.id || idx} className="text-xs font-medium text-ink/80 flex items-center gap-1">
                            <Smartphone size={12} className="text-indigo-500/65" />
                            {contact.phone}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-ink/30">—</span>
                    )}
                  </td>

                </tr>
              ))}
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-ink/40">
                    กำลังโหลดข้อมูล...
                  </td>
                </tr>
              ) : !isError && visibleStaffs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-ink/40">
                    ไม่พบข้อมูลขนส่งและพนักงาน
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-sm text-ink/75">
          <p>แสดง {firstVisible} ถึง {lastVisible} จากทั้งหมด {filteredStaffs.length} แถว</p>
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

      {/* Modal */}
      {modalOpen && (
        <TransportModal
          staff={editingStaff}
          locationId={locationId}
          online={online}
          onClose={() => setModalOpen(false)}
          onSave={async staff => { const result = await (editingStaff ? updateStaff : addStaff).mutateAsync(staff); if (!alive.current) return result; toast.success('บันทึกข้อมูลขนส่งและพนักงานสำเร็จ'); setModalOpen(false); return result; }}
        />
      )}
    </div>
  );
}
