import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { invalidateMoneyFlowLocation } from "@/lib/money-flow/invalidation";
import { isRubberExportPaymentDetail, isRubberExportPaymentResult, isRubberExportPaymentWorkspace } from "@/lib/rubber-exports/payment-contract";
import type { RubberExportPaymentWorkspace } from "@/types/rubber-export-payment";

export const REX_PAYMENT_KEY = "rubberExportPayments";
async function read(url: string, signal?: AbortSignal) {
  const response = await authFetch(url, { signal, cache: "no-store" });
  await assertApiResponse(response);
  return response.json() as Promise<unknown>;
}
export function useRubberExportPayments(ownerUserId: string, locationId: string, online: boolean, page: number, exportId?: string | null) {
  const client = useQueryClient();
  const workspace = useQuery<RubberExportPaymentWorkspace>({
    queryKey: [REX_PAYMENT_KEY, ownerUserId, locationId, "workspace", page], enabled: online,
    retry: false,
    refetchInterval: query => query.state.status === "success" && ((query.state.data?.total ?? 0) > 0 || (query.state.data?.requests.length ?? 0) > 0) ? 15_000 : 60_000,
    queryFn: async ({ signal }) => {
      const data = await read(`/api/lanflow/rubber-export-payments?locationId=${encodeURIComponent(locationId)}&page=${page}`, signal);
      if (!isRubberExportPaymentWorkspace(data, locationId, page)) throw new Error("รูปแบบคิวค่าทำงาน REX ไม่ถูกต้อง");
      return data;
    },
  });
  const detail = useQuery({
    queryKey: [REX_PAYMENT_KEY, ownerUserId, locationId, "detail", exportId], enabled: online && Boolean(exportId), retry: false,
    queryFn: async ({ signal }) => {
      const data = await read(`/api/lanflow/rubber-export-payments/${exportId}`, signal);
      if (!isRubberExportPaymentDetail(data, exportId!) || data.locationId !== locationId) throw new Error("รูปแบบรายละเอียดค่าทำงาน REX ไม่ถูกต้อง");
      return data;
    },
  });
  const action = useMutation({
    networkMode: "always",
    mutationFn: async (input: { id: string; operation: "pay" | "cancel" | "approved" | "rejected"; revision?: number }) => {
      if (!online) throw new Error("ต้องออนไลน์ก่อนดำเนินการ");
      const response = await authFetch(`/api/lanflow/rubber-export-payments/${input.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      await assertApiResponse(response);
      const data: unknown = await response.json();
      if (!isRubberExportPaymentResult(data, input.id, input.operation, input.revision)) {
        throw new Error("ยังยืนยันผลไม่ได้ กรุณาโหลดข้อมูลใหม่ก่อนทำรายการต่อ");
      }
      return data;
    },
    onSuccess: () => {
      void Promise.all([
        client.invalidateQueries({ queryKey: [REX_PAYMENT_KEY, ownerUserId, locationId] }),
        client.invalidateQueries({ queryKey: ["incomeExpenseApprovalRequests"] }),
        invalidateMoneyFlowLocation(client, { ownerUserId, locationId, incomeExpenseScope: "all" }),
      ]).catch(error => console.error("REX payment refresh failed after committed action", error));
    },
    onError: () => { void client.invalidateQueries({ queryKey: [REX_PAYMENT_KEY, ownerUserId, locationId] }).catch(() => undefined); },
  });
  return { workspace, detail, action };
}
