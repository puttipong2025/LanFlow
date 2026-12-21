"use client";
import { useEffect } from "react";
import { usePurchaseFetch, usePurchaseProduct } from "@/lib/purchase-product-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiResponseError } from "@/lib/auth-fetch";
import { isRubberApprovalControls, type RubberApprovalControls, type RubberControlKind } from "@/lib/rubber-bills/approval-controls";
import { clearAllRubberBillApprovalSettingsCache } from "@/lib/rubber-bills/approval";
import { RUBBER_BILL_APPROVAL_SETTINGS_KEY } from "@/hooks/useRubberBillApprovals";
import { getConnectivitySnapshot } from "@/lib/connectivity";

export const RUBBER_CONTROLS_KEY = "rubberApprovalControls";
export function useRubberApprovalControls(ownerId: string, online: boolean,
  groupRevision: number | undefined, refetchGroups: () => Promise<unknown>) {
  const product = usePurchaseProduct();
  const authFetch = usePurchaseFetch();
  const client = useQueryClient();
  const key = product === "rubber" ? [RUBBER_CONTROLS_KEY, ownerId] : [RUBBER_CONTROLS_KEY, ownerId, product];
  async function read(response: Response) {
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new ApiResponseError(response.status, data && typeof data === "object" && "errorMessage" in data && typeof data.errorMessage === "string" ? data.errorMessage : "โหลดหรือบันทึกกติกาไม่สำเร็จ");
    if (!isRubberApprovalControls(data, product !== "rubber")) throw new Error("ข้อมูลกติกาอนุมัติไม่ถูกต้อง");
    return data;
  }
  const query = useQuery({ queryKey: key, enabled: online, queryFn: ({ signal }) =>
    authFetch("/api/lanflow/rubber-bills/approval-settings/controls", { cache: "no-store", signal }).then(read),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: "always", refetchInterval: online ? 15000 : false });
  const controlsRevision = query.data?.priceRuleRevision;
  const refetchControls = query.refetch;
  useEffect(() => {
    if (!online || !controlsRevision || !groupRevision || controlsRevision <= groupRevision) return;
    // A successful controls poll can retry a failed group refresh.
    void refetchGroups();
  }, [online, controlsRevision, groupRevision, query.dataUpdatedAt, refetchGroups]);
  useEffect(() => {
    if (!online || !controlsRevision || !groupRevision || controlsRevision >= groupRevision) return;
    // Its own response must not trigger another immediate controls request.
    void refetchControls();
  }, [online, controlsRevision, groupRevision, refetchControls]);

  const save = useMutation({ networkMode: "always", mutationFn: async (input: { kind: RubberControlKind; value: number; expectedRevision: number }) => {
    if (!getConnectivitySnapshot()) throw new Error("เชื่อมต่ออินเทอร์เน็ตเพื่อแก้ไขกติกา");
    const data = await read(await authFetch("/api/lanflow/rubber-bills/approval-settings/controls", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    }));
    if (data[input.kind] !== input.value) throw new Error("ผลบันทึกกติกาไม่ตรงกับที่ส่ง");
    return data;
  }, onSuccess: async data => {
    clearAllRubberBillApprovalSettingsCache();
    client.setQueryData<RubberApprovalControls>(key, current =>
      current && (current.revision > data.revision
        || (current.priceRuleRevision !== undefined && data.priceRuleRevision !== undefined
          && current.priceRuleRevision > data.priceRuleRevision)) ? current : data);
    await Promise.all([client.invalidateQueries({ queryKey: [RUBBER_BILL_APPROVAL_SETTINGS_KEY] }),
      client.invalidateQueries({ queryKey: [RUBBER_CONTROLS_KEY] }), client.invalidateQueries({ queryKey: ["rubberApprovalPrices"] })]);
  }, onError: () => client.invalidateQueries({ queryKey: key }) });
  const current = online && !query.error && controlsRevision !== undefined && controlsRevision === groupRevision;
  return { ...query, currentAllowance: current ? query.data?.adminAllowance : undefined, save: save.mutateAsync, isSaving: save.isPending };
}
