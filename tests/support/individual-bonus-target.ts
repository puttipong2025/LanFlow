import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const purchase = process.env.LANFLOW_PURCHASE_TEST === "1";
export const individualContainer = purchase ? "supabase_db_lanflow-purchase-product-test" : "supabase_db_lanflow-individual-bonus-test";
export function individualTestTarget() {
  const value = JSON.parse(readFileSync(join(tmpdir(), purchase ? "lanflow-purchase-product-integration" : "lanflow-individual-bonus-integration", "status.json"), "utf8"));
  if (value.API_URL !== (purchase ? "http://127.0.0.1:55631" : "http://127.0.0.1:55531") || !value.ANON_KEY || !value.SERVICE_ROLE_KEY) throw new Error("Individual bonus browser requires dedicated stack 55531");
  return { url: String(value.API_URL), anonKey: String(value.ANON_KEY), serviceKey: String(value.SERVICE_ROLE_KEY) };
}
export function individualTestSql(input: string) {
  return execFileSync("docker", ["exec", "-i", individualContainer, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", "postgres"], { input, encoding: "utf8", windowsHide: true }).trim();
}
