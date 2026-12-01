"use client";
import { useQuery } from "@tanstack/react-query";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { isRubberApprovalPriceAccess } from "@/lib/rubber-bills/approval-price-access";
export function useRubberApprovalPriceAccess(ownerId: string, requestIds: string[], online: boolean, needed: boolean) {
  const ids = [...new Set(requestIds)].sort();
  return useQuery({ queryKey: ["rubberApprovalPrices", ownerId, ids], enabled: online && needed && ids.length > 0,
    queryFn: async ({ signal }) => {
      const response = await authFetch(`/api/lanflow/rubber-bills/approval-requests/price-access?ids=${ids.join(",")}`, { cache: "no-store", signal });
      await assertApiResponse(response);
      const data: unknown = await response.json();
      if (!isRubberApprovalPriceAccess(data, ids)) throw new Error("ข้อมูลเพดานอนุมัติไม่ถูกต้อง");
      return data;
    }, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: "always", refetchInterval: online ? 15000 : false });
}
