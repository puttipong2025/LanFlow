import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { authFetch, authFetchJson, assertApiResponse } from "@/lib/auth-fetch";
import { isCashBranchTransferPendingSummary } from "@/lib/cash-branch-transfer";
import { mapCashBranchTransferDetail } from "@/lib/cash-branch-transfer-detail";
import {
  cashBranchTransferQueryKeys,
} from "@/lib/income-expense/query-keys";
import { invalidateMoneyFlowLocation } from "@/lib/money-flow/invalidation";
import type { CashBranchTransferSummary, CashDenominationCounts } from "@/types";

function mapSummary(raw: unknown): CashBranchTransferSummary {
  const row = raw as Record<string, unknown>;
  return {
    id: String(row.id), locationId: String(row.locationId),
    sourceLocationName: row.sourceLocationName == null ? null : String(row.sourceLocationName),
    targetLocationId: String(row.targetLocationId), targetLocationName: row.targetLocationName == null ? null : String(row.targetLocationName),
    createdByUserId: row.createdByUserId == null ? null : String(row.createdByUserId),
    createdByName: String(row.createdByName), createdByPhone: String(row.createdByPhone), sentTotal: Number(row.sentTotal),
    status: "pending_receipt", note: row.note == null ? null : String(row.note), sentAt: String(row.sentAt),
    reportLockNo: row.reportLockNo == null ? null : String(row.reportLockNo),
  };
}

async function request(url: string, method: string, body?: unknown, signal?: AbortSignal) {
  const response = body === undefined ? await authFetch(url, { method, signal }) : await authFetchJson(url, method, body, { signal });
  await assertApiResponse(response);
  return response.json();
}

async function readDetail(id: string, signal?: AbortSignal) {
  const data: unknown = await request(`/api/lanflow/cash-branch-transfers/${id}`, "GET", undefined, signal);
  return mapCashBranchTransferDetail(
    data !== null && typeof data === "object" && "transfer" in data ? data.transfer : null, id,
  );
}

export function useCashBranchTransfers(ownerUserId: string, locationId: string, detailId?: string | null) {
  const client = useQueryClient();
  const online = useOnlineStatus();
  const refresh = () => Promise.all([
    invalidateMoneyFlowLocation(client, { ownerUserId, locationId, incomeExpenseScope: "all" }),
    client.invalidateQueries({ queryKey: cashBranchTransferQueryKeys.root() }),
    client.invalidateQueries({ queryKey: ["incomeExpenseApprovalRequests"] }),
  ]);
  const pendingQuery = useQuery<{ transfers: CashBranchTransferSummary[]; total: number }>({
    queryKey: cashBranchTransferQueryKeys.pending(ownerUserId, locationId), enabled: Boolean(ownerUserId && locationId && online),
    refetchInterval: (query) => query.state.status === "success" && (query.state.data?.total ?? 0) > 0 ? 15_000 : 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const data: unknown = await request(`/api/lanflow/cash-branch-transfers?locationId=${encodeURIComponent(locationId)}&view=pending`, "GET", undefined, signal);
      if (!isCashBranchTransferPendingSummary(data)) {
        throw new Error("รูปแบบคิวรอรับเงินสดไม่ถูกต้อง");
      }
      return { transfers: data.transfers.slice(0, 20).map(mapSummary), total: data.total };
    },
  });
  const detailQuery = useQuery({
    queryKey: cashBranchTransferQueryKeys.detail(ownerUserId, locationId, detailId ?? "none"), enabled: Boolean(ownerUserId && detailId && online), retry: false,
    queryFn: ({ signal }) => readDetail(detailId!, signal),
  });
  // A share owns its cancellable read; it must not wait on a cached request
  // whose lifetime belongs to another detail observer.
  const loadDetail = (id: string, signal?: AbortSignal) => signal ? readDetail(id, signal) : client.fetchQuery({
    queryKey: cashBranchTransferQueryKeys.detail(ownerUserId, locationId, id),
    queryFn: ({ signal }) => readDetail(id, signal),
  });
  const create = useMutation({
    mutationFn: (payload: unknown) => request("/api/lanflow/cash-branch-transfers", "POST", payload),
    // Sharing follows the confirmed save; list refresh must not delay the handoff.
    onSuccess: () => { void refresh().catch((error) => console.error("Cash transfer refresh failed", error)); },
  });
  const update = useMutation({ mutationFn: ({ id, payload }: { id: string; payload: unknown }) => request(`/api/lanflow/cash-branch-transfers/${id}`, "PATCH", payload), onSuccess: refresh });
  const receive = useMutation({ mutationFn: ({ id, received }: { id: string; received: CashDenominationCounts }) => request(`/api/lanflow/cash-branch-transfers/${id}/receive`, "POST", { received }), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: (id: string) => request(`/api/lanflow/cash-branch-transfers/${id}`, "DELETE") as Promise<{ id: string; status: "deleted" | "pending_approval"; requestId?: string }>,
    onSuccess: refresh,
  });
  return {
    pendingTransfers: pendingQuery.data?.transfers ?? [], pendingTotal: pendingQuery.data?.total ?? 0,
    pendingError: pendingQuery.isError ? "โหลดคิวรอรับเงินสดไม่สำเร็จ" : null,
    retryPending: pendingQuery.refetch,
    detail: detailQuery.data,
    detailError: detailQuery.isError ? "โหลดรายละเอียดเงินสดไม่สำเร็จ" : null,
    retryDetail: detailQuery.refetch,
    loadDetail,
    create, update, receive, remove,
  };
}
