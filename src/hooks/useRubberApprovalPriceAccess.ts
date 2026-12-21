"use client";
import { usePurchaseFetch, usePurchaseProduct } from "@/lib/purchase-product-context";
import { useQuery } from "@tanstack/react-query";
import { assertApiResponse } from "@/lib/auth-fetch";
import { approvalReadSignal } from "@/lib/rubber-bills/approval";
import { isRubberApprovalPriceAccess } from "@/lib/rubber-bills/approval-price-access";
export function useRubberApprovalPriceAccess(ownerId: string, requestIds: string[], online: boolean) {
  const product = usePurchaseProduct();
  const authFetch = usePurchaseFetch();
  const ids = requestIds.map(id => id.toLowerCase());
  return useQuery({ queryKey: ["rubberApprovalPrices", ownerId, ids, ...(product === "rubber" ? [] : [product])], enabled: online && ids.length > 0,
    queryFn: async ({ signal }) => {
      const response = await authFetch(`/api/lanflow/rubber-bills/approval-requests/price-access?ids=${ids.join(",")}`, { cache: "no-store", signal: approvalReadSignal(signal) });
      await assertApiResponse(response);
      const data: unknown = await response.json();
      if (!isRubberApprovalPriceAccess(data, ids)
        || data.some(row => row.allowed && (row.reason || row.maxPrice === null || row.maxPrice > row.priceCap || row.priceCap === 0))) {
        throw new Error("ข้อมูลเพดานอนุมัติไม่ถูกต้อง");
      }
      return data;
    }, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: "always", refetchInterval: online ? 15000 : false });
}
