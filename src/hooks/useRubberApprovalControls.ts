"use client";
import { usePurchaseFetch, usePurchaseProduct } from "@/lib/purchase-product-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiResponseError } from "@/lib/auth-fetch";
import { isRubberApprovalControls, type RubberControlKind } from "@/lib/rubber-bills/approval-controls";
import { clearAllRubberBillApprovalSettingsCache } from "@/lib/rubber-bills/approval";
import { RUBBER_BILL_APPROVAL_SETTINGS_KEY } from "@/hooks/useRubberBillApprovals";
import { getConnectivitySnapshot } from "@/lib/connectivity";

export const RUBBER_CONTROLS_KEY = "rubberApprovalControls";
export function useRubberApprovalControls(ownerId: string, online: boolean) {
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
  const save = useMutation({ networkMode: "always", mutationFn: async (input: { kind: RubberControlKind; value: number; expectedRevision: number }) => {
    if (!getConnectivitySnapshot()) throw new Error("เชื่อมต่ออินเทอร์เน็ตเพื่อแก้ไขกติกา");
    const data = await read(await authFetch("/api/lanflow/rubber-bills/approval-settings/controls", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    }));
    if (data[input.kind] !== input.value) throw new Error("ผลบันทึกกติกาไม่ตรงกับที่ส่ง");
    return data;
  }, onSuccess: async data => {
    clearAllRubberBillApprovalSettingsCache();
    client.setQueryData(key, data);
    await Promise.all([client.invalidateQueries({ queryKey: [RUBBER_BILL_APPROVAL_SETTINGS_KEY] }),
      client.invalidateQueries({ queryKey: [RUBBER_CONTROLS_KEY] }), client.invalidateQueries({ queryKey: ["rubberApprovalPrices"] })]);
  }, onError: () => client.invalidateQueries({ queryKey: key }) });
  return { ...query, save: save.mutateAsync, isSaving: save.isPending };
}
