import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "8d080000-0000-4000-8000-000000000021";
const otherId = "8d080000-0000-4000-8000-000000000022";

for (const kind of ["customer", "transport"] as const) {
  function hook(replyId: string) {
    const calls: unknown[] = [];
    const dependencies = {
      "@tanstack/react-query": {
        useQuery: () => ({ data: [], isLoading: false }),
        useQueryClient: () => ({ invalidateQueries: async () => {} }),
        useMutation: (options: unknown) => options,
      },
      "@/lib/supabase-browser": { createSupabaseBrowserClient: () => ({ rpc: async (_name: string, body: unknown) => {
        calls.push(body); return { data: { id: replyId, memberId: "690001" }, error: null };
      } }) },
      "@/lib/supabase/client": { createSupabaseBrowserClient: () => ({ rpc: async (_name: string, body: unknown) => {
        calls.push(body); return { data: { id: replyId, memberId: "690001" }, error: null };
      } }) },
    };
    type Options = { mutationFn: (value: Record<string, unknown>) => Promise<unknown> };
    const options = kind === "customer"
      ? loadSourceModule<{ useCustomers: () => { updateCustomer: Options } }>("src/hooks/useCustomers.ts", dependencies).useCustomers().updateCustomer
      : loadSourceModule<{ useTransportStaffs: () => { updateStaff: Options } }>("src/hooks/useTransportStaffs.ts", dependencies).useTransportStaffs().updateStaff;
    return { calls, options };
  }

  test(`${kind}: updating rejects an acknowledgement for a different record`, async () => {
    const f = hook(otherId);
    const outcome = await f.options.mutationFn({ id, mainName: "Edited", revisionNo: 3, requestId: "round2-edit" })
      .then(() => null, (error: Error) => error.message);
    expect(outcome).toContain("ระบบยังไม่ยืนยันผล");
  });

  test(`${kind}: updating sends the revision read by the form and the edit identity`, async () => {
    const f = hook(id);
    await f.options.mutationFn({ id, mainName: "Edited", revisionNo: 3, requestId: "round2-edit" });
    expect(f.calls).toEqual([expect.objectContaining({ payload: expect.objectContaining({ expectedRevisionNo: 3, requestId: "round2-edit" }) })]);
  });
}
