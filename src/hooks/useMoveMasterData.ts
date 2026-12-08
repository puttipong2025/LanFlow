import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
import { masterError, masterResult, type MasterKind } from "@/lib/master-data";

export type MasterMove = {
  sourceType: MasterKind; sourceId: string; revisionNo: number; requestId: string;
  class?: string; fscStatus?: string;
};

export function useMoveMasterData() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (payload: MasterMove) => {
      const { data, error } = await createSupabaseBrowserClient().rpc("move_master_data", { payload });
      if (error) throw masterError(error, "ย้าย");
      const result = masterResult(data);
      if (!result.memberId) throw new Error("ระบบยังไม่ยืนยันรหัสใหม่ กรุณาลองด้วยคำสั่งเดิม");
      return result;
    },
    onSuccess: async () => { await Promise.all([
      client.invalidateQueries({ queryKey: ["customers"] }),
      client.invalidateQueries({ queryKey: ["transportStaffs"] }),
    ]); },
  });
}
