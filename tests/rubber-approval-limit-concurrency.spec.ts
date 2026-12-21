import { expect, test } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const execute = promisify(execFile);
const container = process.env.LANFLOW_RUBBER_TEST_CONTAINER ?? "supabase_db_webapp";
if (!["supabase_db_webapp", "supabase_db_lanflow-rubber-qa", "supabase_db_lanflow-rex-payment-test"].includes(container)) throw new Error("Local QA database required");
const base = ["exec", container, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres", "-c"];
const sql = (statement: string) => execFileSync("docker", [...base, statement], { encoding: "utf8", windowsHide: true }).trim();

test("approval authorization holds actor and current settings locks until transaction ends", async () => {
  test.setTimeout(30000);
  const actor = crypto.randomUUID(), location = crypto.randomUUID(), request = crypto.randomUUID(), tag = `rubber-limit-${crypto.randomUUID()}`;
  sql(`begin;
    insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated');
    insert into public.profiles(id,phone,name,role,is_active,can_approve_rubber_bills) values('${actor}','fixture-${actor}','Lock fixture','admin',true,true);
    insert into public.locations(id,name,code,is_active) values('${location}','Approval lock fixture','${location}',true);
    insert into public.user_locations(user_id,location_id,is_primary) values('${actor}','${location}',true);
    insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
      select '${request}','create','${location}','${request}','${request}',0,array['price'],
        jsonb_build_object('items',jsonb_build_array(jsonb_build_object('itemType','weigh','unitPrice',central_price))),
        '${actor}','Lock fixture','fixture' from public.rubber_bill_approval_settings where id and product_type='rubber';
    commit;`);
  const holder = execute("docker", [...base, `set application_name='${tag}';begin;
    select set_config('request.jwt.claim.sub','${actor}',true);
    select private.assert_rubber_approval_price('${request}');select pg_sleep(20);rollback;`], { windowsHide: true }).catch(error => error);
  try {
    await expect.poll(() => sql(`select count(*) from pg_stat_activity where application_name='${tag}' and wait_event='PgSleep'`)).toBe("1");
    const group = crypto.randomUUID();
    const manager = "select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='super_admin' and is_active limit 1),true);";
    const seed = `insert into public.rubber_approval_groups(id,edit_window_minutes,price_allowance) values ('${group}',30,0);`;
    const writers = [
      `${manager}select public.create_rubber_approval_group_v2(array['${location}'::uuid],30,0)`,
      `${manager}${seed}select public.update_rubber_approval_group_v2('${group}',array['${location}'::uuid],30,0,1,'{}')`,
      `${manager}${seed}insert into public.rubber_approval_group_locations(group_id,location_id) values ('${group}','${location}');
       select public.delete_rubber_approval_group_v2('${group}',1)`,
      "select private.reset_rubber_price_allowances()",
      `${manager}select public.save_rubber_central_price(39.50,(select central_price_revision from private.purchase_approval_settings))`,
    ];
    for (const statement of [...writers, "update public.rubber_bill_approval_settings set admin_approval_allowance=admin_approval_allowance where id",
      `update public.profiles set can_approve_rubber_bills=false where id='${actor}'`,
      `delete from public.user_locations where user_id='${actor}' and location_id='${location}'`,
      `update public.locations set is_active=false where id='${location}'`]) {
      const result = await execute("docker", [...base, `begin;set local lock_timeout='200ms';${statement};rollback;`], { windowsHide: true }).then(() => "unexpected success", error => String(error.stderr));
      expect(result, statement).toContain("lock timeout");
    }
    sql(`select pg_terminate_backend(pid) from pg_stat_activity where application_name='${tag}'`);
    await holder;
    for (const statement of writers) sql(`begin;set local lock_timeout='2s';${statement};rollback;`);
    expect(sql(`select can_approve_rubber_bills from public.profiles where id='${actor}'`)).toBe("t");
  } finally {
    sql(`select pg_terminate_backend(pid) from pg_stat_activity where application_name='${tag}'`);
    await holder;
    sql(`begin;set local app.history_retention_cleanup='on';
      delete from public.rubber_bill_approval_requests where id='${request}';
      delete from public.user_locations where user_id='${actor}';
      delete from public.profiles where id='${actor}';delete from auth.users where id='${actor}';
      delete from public.dashboard_branch_snapshots where location_id='${location}';
      delete from public.locations where id='${location}';commit;`);
  }
});
