import { execFileSync } from "node:child_process";
import { ensureBranchSettingsDatabase } from "./branch-settings-database";
export const actor = "f0250000-0000-4000-8000-000000000001";
export const branches = ["f0250000-0000-4000-8000-000000000002", "f0250000-0000-4000-8000-000000000003", "f0250000-0000-4000-8000-000000000004"];
export const container = process.env.BRANCH_SETTINGS_TEST_CONTAINER ?? "supabase_db_webapp";
export const database = "lanflow_branch_groups_1225_browser";
export const sql = (statement: string) => execFileSync("docker", ["exec", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-U", "postgres", "-d", database, "-c", statement], { encoding: "utf8", windowsHide: true }).trim();
export function rpc(name: string, args: Record<string, unknown> = {}) {
  if (!["get_branch_settings_groups", "save_branch_settings_group", "get_branch_settings_group_command"].includes(name)) throw Error("Unexpected test RPC");
  const argument = name === "save_branch_settings_group" ? `'${JSON.stringify(args.p_command).replaceAll("'", "''")}'::jsonb`
    : name === "get_branch_settings_group_command" ? `'${String(args.p_request_id).replaceAll("'", "''")}'::uuid` : "";
  return JSON.parse(sql(`begin;set local role authenticated;select set_config('request.jwt.claim.sub','${actor}',true);select coalesce(public.${name}(${argument}),'null'::jsonb);commit;`).split("\n").at(-1)!);
}
export function reset() {
  sql(`update public.branch_settings_defaults set settings='{"purchaseUi":{"rubber":true,"cassava":false,"dried_cassava":false,"revision":0},"kipSettings":{"visible":false,"rate":0,"revision":0},"fscSettings":{"enabled":false,"mode":"legacy","rate":1.5,"revision":0}}',revision=revision+1,updated_by=null;
    delete from private.branch_settings_group_commands where actor_id='${actor}';
    delete from public.branch_settings_groups where updated_by='${actor}';
    delete from private.kip_rate_history where location_id in('${branches.join("','")}');
    delete from public.locations where id in('${branches.join("','")}');
    insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated') on conflict(id) do nothing;
    insert into public.profiles(id,name,phone,role,is_active,can_access_super_admin_features)
    values('${actor}','Browser group fixture','fixture-${actor}','admin',true,true) on conflict(id) do nothing;
    insert into public.locations(id,name,code,is_active,purchase_ui_revision,kip_ui_revision,fsc_coupon_revision)
    values('${branches[0]}','ป่ากุงใหญ่','PKY',true,2,2,2),('${branches[1]}','ภูหล่น','PHUL001',true,20,20,20),('${branches[2]}','ดงตาหวัง','DONGT001',true,0,0,0);`);
}
export function initialize() { ensureBranchSettingsDatabase(container, database); reset(); }
