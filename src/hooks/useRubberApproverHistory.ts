"use client";
import { useQuery } from "@tanstack/react-query";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { isApproverHistory } from "@/lib/rubber-bills/approver-history";
export type ApproverFilters = { actor: string; locationId: string; date: string; action: string; search: string; page: number };
export function useRubberApproverHistory(ownerScope: string, online: boolean, filters: ApproverFilters) {
  return useQuery({ queryKey: ["rubberApproverHistory", ownerScope, filters], enabled: online,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value && !(key === "action" && value === "all")) params.set(key, String(value));
      }
      const response = await authFetch(`/api/lanflow/dashboard/approver-history?${params}`, { signal, cache: "no-store" });
      await assertApiResponse(response);
      const data: unknown = await response.json();
      if (!isApproverHistory(data, filters)) throw new Error("ข้อมูลประวัติไม่ถูกต้อง");
      return data;
    }, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true });
}
