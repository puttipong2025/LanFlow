import { useQuery } from "@tanstack/react-query";
import { moneyFlowQueryKeys } from "@/lib/money-flow/query-keys";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isJsonObject } from "@/lib/validation/primitives";
import type { Location } from "@/types";

export function usePurchasePendingApprovalCounts(owner: string, locations: Location[], enabled: boolean) {
  const ids = locations.map(l => l.id).sort();
  return useQuery({ queryKey: [...moneyFlowQueryKeys.rubberBillWorkCounts(owner, "all"), "byProduct", ids],
    enabled: enabled && ids.length > 0, refetchInterval: 60_000,
    queryFn: async (): Promise<{ rubber: number; cassava: number; dried_cassava?: number; byLocation?: Record<string, { rubber: number; cassava: number; dried_cassava?: number }> }> => {
      const { data, error } = await createSupabaseBrowserClient().rpc("get_purchase_pending_approval_counts", { p_location_ids: ids });
      if (error) throw new Error(error.message);
      if (!isJsonObject(data) || ![data.rubber, data.cassava, data.dried_cassava ?? 0].every(n => Number.isSafeInteger(n) && Number(n) >= 0)) {
        throw new Error("จำนวนงานรออนุมัติไม่ถูกต้อง");
      }
      const byLocation: Record<string, { rubber: number; cassava: number; dried_cassava?: number }> = {};
      if (data.byLocation !== undefined) {
        if (!isJsonObject(data.byLocation)) throw new Error("จำนวนงานรายสาขาไม่ถูกต้อง");
        for (const [id, value] of Object.entries(data.byLocation)) {
          if (!ids.includes(id) || !isJsonObject(value) || ![value.rubber, value.cassava, value.dried_cassava ?? 0].every(n => Number.isSafeInteger(n) && Number(n) >= 0)) throw new Error("จำนวนงานรายสาขาไม่ถูกต้อง");
          byLocation[id] = { rubber: Number(value.rubber), cassava: Number(value.cassava), dried_cassava: Number(value.dried_cassava ?? 0) };
        }
        for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
          if (Object.values(byLocation).reduce((sum, row) => sum + (row[product] ?? 0), 0) !== (data[product] ?? 0)) throw new Error("จำนวนงานรายสาขาไม่ตรงยอดรวม");
        }
      }
      return { rubber: Number(data.rubber), cassava: Number(data.cassava), dried_cassava: Number(data.dried_cassava ?? 0), ...(data.byLocation === undefined ? {} : { byLocation }) };
    },
  });
}
