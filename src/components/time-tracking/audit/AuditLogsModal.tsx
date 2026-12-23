import { useEffect, useState } from "react";
import { ModalShell } from "@/components/shared/ModalShell";
import { authFetch } from "@/lib/auth-fetch";
import { formatBangkokDateTime } from "@/lib/bangkok-date";
import { isPayrollAuditHistory, type PayrollAuditLog } from "@/lib/time-tracking/audit-history";
import { isJsonObject } from "@/lib/validation/primitives";
import { formatDailyWageCurrency, formatPayrollCurrency } from "@/lib/time-tracking/format";

function auditActionLabel(action: string) {
  if (action === "CREATE_EXTRA_PAY") return "อนุมัติเงินพิเศษ";
  if (action === "DELETE_EXTRA_PAY") return "ลบเงินพิเศษ";
  return action === "RECALCULATE_WAGE_DEDUCTIONS"
    ? "แก้ค่าแรงและคำนวณยอดหักใหม่"
    : action;
}

function AuditValue({ action, data }: { action: string; data: unknown }) {
  const raw = data == null ? "-" : JSON.stringify(data);
  let label = raw;
  if (action === "RECALCULATE_WAGE_DEDUCTIONS" && isJsonObject(data)
    && typeof data.dailyWage === "number" && Number.isFinite(data.dailyWage)
    && typeof data.totalDeduction === "number" && Number.isFinite(data.totalDeduction)
    && (data.monthly === undefined || typeof data.monthly === "boolean")) {
    label = `${formatDailyWageCurrency(data.dailyWage)}/${data.monthly ? "เดือน" : "วัน"} · ยอดหัก ${formatPayrollCurrency(data.totalDeduction)}`;
  }
  return <td className="max-w-[180px] truncate py-3 text-xs text-ink/60" title={raw}>{label}</td>;
}

export function AuditLogsModal({ adminId, adminName, onClose }: { adminId: string, adminName: string, onClose: () => void }) {
  const [logs, setLogs] = useState<PayrollAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await authFetch("/api/lanflow/time-tracking/admin", {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'GET_AUDIT_LOGS', payload: { admin_user_id: adminId } }),
        });
        if (!res.ok) throw new Error("โหลดประวัติไม่สำเร็จ");
        const json = await res.json();
        if (!active) return;
        if (!isPayrollAuditHistory(json?.logs, adminId)) throw new Error("โหลดประวัติไม่สำเร็จ");
        setLogs(json.logs);
      } catch {
        if (!active) return;
        setLoadError("โหลดประวัติไม่สำเร็จ");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [adminId]);

  return (
    <ModalShell
      title={`ประวัติการกระทำของ Admin: ${adminName}`}
      onClose={onClose}
      nativeModal
      closeOnEscape
      size="wide"
    >
      <div className="p-3 sm:p-4" aria-busy={loading}>
        {loading ? (
           <div>กำลังโหลดข้อมูล...</div>
        ) : loadError ? (
           <div role="alert" className="rounded-lg border border-danger/25 bg-danger/5 p-3 text-sm font-semibold text-danger">{loadError}</div>
        ) : logs.length === 0 ? (
           <div className="text-ink/50">ไม่มีประวัติ</div>
        ) : (
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead>
              <tr className="border-b border-black/10 text-ink/65">
                <th className="pb-3 font-semibold">เวลา</th>
                <th className="pb-3 font-semibold">Action</th>
                <th className="pb-3 font-semibold">ข้อมูลเดิม</th>
                <th className="pb-3 font-semibold">ข้อมูลใหม่</th>
                <th className="pb-3 font-semibold">หมายเหตุ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {logs.map(log => (
                <tr key={log.id} className="hover:bg-sand/30">
                  <td className="py-3">{formatBangkokDateTime(log.created_at)}</td>
                  <td className="py-3 font-bold text-river">{auditActionLabel(log.action)}</td>
                  <AuditValue action={log.action} data={log.old_data} />
                  <AuditValue action={log.action} data={log.new_data} />
                  <td className="py-3 text-ink/80 truncate max-w-[150px]" title={log.comment ?? undefined}>{log.comment || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </ModalShell>
  )
}

