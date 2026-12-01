import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { readAllSupabaseRowsByCreatedAt } from "@/lib/supabase-pages";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { isRubberExportPaymentResult } from "@/lib/rubber-exports/payment-contract";
import { invalidateBranchTransferDeletionViews } from "@/lib/money-flow/invalidation";
import { REX_PAYMENT_KEY } from "@/hooks/useRubberExportPayments";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import type { RubberExportCancelRequest } from "@/types/rubber-export-payment";

export function RubberExportPaymentApprovals({ locationId }: { locationId?: string }) {
  const supabase = createSupabaseBrowserClient();
  const client = useQueryClient();
  const online = useOnlineStatus();
  const [pending, setPending] = useState<{ request: RubberExportCancelRequest; decision: "approved" | "rejected" } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["incomeExpenseApprovalRequests", "rexPayment", locationId], enabled: online, retry: false,
    queryFn: () => readAllSupabaseRowsByCreatedAt<RubberExportCancelRequest>((limit, before) => {
      let builder = supabase.from("rubber_export_payment_cancel_requests")
        .select("id,export_id,location_id,export_no,amount,payment_revision,requested_by_name,created_at")
        .eq("request_status", "pending");
      if (locationId) builder = builder.eq("location_id", locationId);
      if (before) builder = builder.or(before);
      return builder.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
    }),
  });
  async function decide() {
    if (!pending || lock.current || !online) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const response = await authFetch(`/api/lanflow/rubber-export-payments/${pending.request.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation: pending.decision }),
      });
      await assertApiResponse(response);
      if (!isRubberExportPaymentResult(await response.json(), pending.request.id, pending.decision)) throw new Error("ยังยืนยันผลไม่ได้ กรุณาโหลดข้อมูลใหม่");
      setPending(null);
      void Promise.all([client.invalidateQueries({ queryKey: [REX_PAYMENT_KEY] }),
        client.invalidateQueries({ queryKey: ["incomeExpenseApprovalRequests"] }), invalidateBranchTransferDeletionViews(client)])
        .catch(cause => console.error("REX decision refresh failed after commit", cause));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "พิจารณาคำขอไม่สำเร็จ"); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="mt-4 space-y-2 border-t border-black/10 pt-4" aria-label="คำขอยกเลิกจ่ายค่าทำงาน REX">
    <h3 className="text-balance font-semibold">คำขอยกเลิกจ่ายค่าทำงาน REX</h3>
    {query.isPending ? <p role="status" className="text-pretty text-sm">กำลังโหลดคำขอ…</p>
      : query.isError ? <p role="alert" className="text-pretty text-sm text-danger">โหลดคำขอไม่สำเร็จ <button type="button" onClick={() => void query.refetch()} className="focus-ring underline">ลองใหม่</button></p>
        : !query.data?.length ? <p className="text-pretty text-sm text-ink/60">ไม่มีคำขอยกเลิกจ่ายค่าทำงาน REX</p>
          : query.data.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-field p-3 text-sm">
            <span>{row.export_no} · <span className="tabular-nums">{Number(row.amount).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท</span> · {row.requested_by_name}</span>
            <div className="flex gap-2">{([['approved', 'อนุมัติ'], ['rejected', 'ปฏิเสธ']] as const).map(([decision, label]) => <button key={decision} type="button" disabled={!online || busy}
              className="focus-ring min-h-10 rounded-md bg-commit px-3 py-2 font-semibold text-white disabled:opacity-50"
              onClick={() => { setError(null); setPending({ request: row, decision }); }}>{label}</button>)}</div>
          </div>)}
    <AlertDialog open={Boolean(pending)} title="ยืนยันพิจารณาคำขอ" description={`${pending?.request.export_no ?? ""} · ${pending?.decision === "approved" ? "ยกเลิกจ่ายและกลับไปรอยืนยันจ่าย" : "ปฏิเสธคำขอและคงผลการจ่ายเดิม"}`}
      confirmLabel="ยืนยัน" busy={busy} confirmDisabled={!online} confirmClassName="bg-commit hover:bg-commit/90" cancelClassName="bg-actionSecondary/90 text-white"
      onCancel={() => setPending(null)} onConfirm={() => void decide()}>
      {error && <p role="alert" className="mt-3 text-pretty text-sm text-danger">{error}</p>}
    </AlertDialog>
  </section>;
}
