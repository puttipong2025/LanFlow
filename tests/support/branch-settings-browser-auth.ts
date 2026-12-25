// Only the test identity boundary is replaced; production route and SQL run unchanged.
import { rpc } from "./branch-settings-browser-database";
export async function requireSystemManager() {
  return { ok: true, supabase: { rpc: (name: string, args: Record<string, unknown>) => ({ abortSignal: async () => {
    try { return { data: rpc(name, args), error: null }; }
    catch (error) {
      const message = String(error);
      const code = message.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1] ?? "XX000";
      return { data: null, error: { code } };
    }
  } }) } };
}
