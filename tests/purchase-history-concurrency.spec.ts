import { expect, test } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const execute = promisify(execFile);
const container = process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp";
if (!/^supabase_db_[a-z0-9_-]+$/.test(container)) throw Error("Local database required");
const args = ["exec", container, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-c"];
const sql = (s: string) => execFileSync("docker", [...args,s], { encoding: "utf8", windowsHide: true }).trim();
for (const competingApproval of [false,true]) test(`concurrent rejection competingApproval=${competingApproval} has one outcome`, async () => {
  const actor = crypto.randomUUID(), branch = crypto.randomUUID(), request = crypto.randomUUID();
  sql(`begin;
    insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated');
    insert into public.profiles(id,phone,name,role,is_active,can_approve_rubber_bills,can_access_super_admin_features) values('${actor}','fixture-${actor}','History race','admin',true,true,true);
    insert into public.locations(id,name,code,is_active) values('${branch}','History race','${branch}',true);
    insert into public.user_locations(user_id,location_id,is_primary) values('${actor}','${branch}',true);
    insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,
      proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
      values('${request}','create','${branch}','${request}','${request}',0,array['price'],
      jsonb_build_object('operation','create','expectedRevisionNo',0,'locationId','${branch}','clientTempId','${request}',
       'idempotencyKey','${request}','localBillNo','${request}','billDate',(now() at time zone 'Asia/Bangkok')::date,
       'billType','weighing','customerName','History race','inputMethod','manual','deductWeight',0,'acidPackCount',0,
       'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','Weigh','netWeight',100,'inWeight',100,'outWeight',0,'unitPrice',1,'sequenceNo',1))),
      '${actor}','History race','fixture');
    commit;`);
  try {
    const statement = `begin; set local lock_timeout='5s'; select set_config('request.jwt.claim.sub','${actor}',true);
      select public.delete_rubber_bill_approval_request('${request}'); select pg_sleep(0.2);commit;`;
    const other = competingApproval ? statement.replace('delete_rubber_bill_approval_request','approve_rubber_bill_approval_request') : statement;
    const results = await Promise.allSettled([execute("docker",[...args,statement],{windowsHide:true}),execute("docker",[...args,other],{windowsHide:true})]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const rejections = Number(sql(`select count(*) from private.purchase_creation_rejections where request_id='${request}'`));
    const bills = Number(sql(`select count(*) from public.rubber_bills where client_temp_id='${request}'`));
    expect(rejections+bills).toBe(1);
    if (!competingApproval) expect(rejections).toBe(1);
  } finally {
    sql(`begin; select set_config('app.history_retention_cleanup','on',true); delete from private.purchase_creation_rejections where request_id='${request}';
      delete from public.rubber_bill_approval_requests where id='${request}';
      delete from public.rubber_bill_items where bill_id in (select id from public.rubber_bills where client_temp_id='${request}');
      delete from public.rubber_bills where client_temp_id='${request}';
      delete from private.approval_request_replay_guards where request_key='${request}';
      delete from private.rubber_command_contexts where location_id='${branch}';
      delete from public.user_locations where user_id='${actor}';
      delete from public.locations where id='${branch}'; delete from public.profiles where id='${actor}';
      delete from auth.users where id='${actor}';commit;`);
  }
});
