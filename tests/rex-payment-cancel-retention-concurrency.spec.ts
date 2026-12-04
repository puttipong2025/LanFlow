import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const container = process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp";
if (!["supabase_db_webapp", "supabase_db_lanflow-rex-retention-test"].includes(container)) throw new Error("Use a Local retention test database");
const branch = "ec150000-0000-4000-8000-000000000001", manager = "ec150000-0000-4000-8000-000000000002";
const requestId = "ec150000-0000-4000-8000-000000000101", exportId = "ec150000-0000-4000-8000-000000000004";
const otherBranch = "ec150000-0000-4000-8000-000000000011";
const args = ["exec", "-i", container, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"];
const sql = (query: string) => execFileSync("docker", args, { input: query, encoding: "utf8", windowsHide: true }).trim();
function session() {
  const child = spawn("docker", args, { windowsHide: true }); let output = "", error = "";
  child.stdout.on("data", chunk => { output += String(chunk); }); child.stderr.on("data", chunk => { error += String(chunk); });
  const done = new Promise<{ code: number | null; error: string; output: string }>((resolve, reject) => {
    child.on("error", reject); child.on("close", code => resolve({ code, error, output }));
  });
  child.stdin.write(`begin;set statement_timeout='8s';set deadlock_timeout='100ms';select set_config('request.jwt.claim.sub','${manager}',true);\n`);
  return { done, send: (query: string) => child.stdin.write(query + "\n"), finish: (query: string) => child.stdin.end(query + "\n"),
    wait: async (marker: string) => { await expect.poll(() => output, { timeout: 6000 }).toContain(marker); } };
}
function request(status = "approved", id = requestId) {
  sql(`insert into public.rubber_export_payment_cancel_requests(id,export_id,location_id,export_no,amount,payment_revision,
    request_status,requested_by_user_id,requested_by_name,decided_by_user_id,decided_by_name,decided_at)
    values('${id}','${exportId}','${branch}','REX-RETENTION',50,2,'${status}','${manager}','Retention manager',
    ${status === "pending" ? "null,null,null" : `'${manager}','Retention manager',now()-interval '400 days'`});`);
}
const cleanup = "select private.cleanup_rex_payment_cancel_history(15,1);";
const decide = (decision = "approved") => `select public.decide_rubber_export_payment_cancel('${requestId}','${decision}');`;

test.beforeEach(() => {
  sql(readFileSync("supabase/tests/rex_payment_cancel_history_retention_test.sql", "utf8").split("create temp table rex_retention_clock")[0] + "commit;");
});
test.afterEach(() => {
  sql(`drop trigger if exists rex_retention_fail_delete on public.rubber_export_payment_cancel_requests;
    drop function if exists private.rex_retention_fail_delete();
    delete from public.rubber_export_payment_cancel_requests where location_id in('${branch}','${otherBranch}');
    delete from private.rex_payment_cancel_results where location_id in('${branch}','${otherBranch}');
    delete from private.rex_payment_cancel_retention_scan;
    delete from public.rubber_export_payments where location_id='${branch}';
    delete from public.rubber_exports where location_id='${branch}';
    delete from public.dashboard_money_events where location_id='${branch}';
    delete from public.dashboard_branch_snapshots where location_id='${branch}';
    delete from public.user_locations where location_id='${branch}';
    delete from public.profiles where id in('${manager}','ec150000-0000-4000-8000-000000000003');
    delete from public.locations where id in('${branch}','${otherBranch}');`);
});

test("cleanup preserves a retry arriving before deletion commits", async () => {
  request(); const worker = session(), retry = session();
  worker.send(cleanup + "select 'COMPACTED';"); await worker.wait("COMPACTED");
  retry.finish("set application_name='rex_retention_waiting_retry';" + decide() + "commit;");
  try {
    await expect.poll(() => sql("select exists(select 1 from pg_stat_activity where application_name='rex_retention_waiting_retry' and wait_event_type='Lock')")).toBe("t");
  } finally { worker.finish("commit;"); }
  for (const result of await Promise.all([worker.done, retry.done])) expect(result.code, result.error).toBe(0);
  expect(sql(`select count(*) from private.rex_payment_cancel_results where request_id='${requestId}'`)).toBe("1");
  expect(sql(`select payment_status||':'||revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe("paid:2");
});

test("revocation while waiting on a compact result still denies the retry", async () => {
  request(); const worker = session(), retry = session();
  worker.send(cleanup + "select 'COMPACTED';"); await worker.wait("COMPACTED");
  retry.finish("set application_name='rex_retention_revoked_retry';" + decide() + "commit;");
  try {
    await expect.poll(() => sql("select exists(select 1 from pg_stat_activity where application_name='rex_retention_revoked_retry' and wait_event_type='Lock')")).toBe("t");
    sql(`update public.profiles set can_access_super_admin_features=false where id='${manager}'`);
  } finally { worker.finish("commit;"); }
  expect((await worker.done).code).toBe(0);
  const result = await retry.done; expect(result.code).not.toBe(0); expect(result.error).toContain("REX_FORBIDDEN:");
});

test("bounded traversal passes a row lock and later retries it", async () => {
  request(); request("rejected", "ec150000-0000-4000-8000-000000000102"); const holder = session();
  holder.send(`select id from public.rubber_export_payment_cancel_requests where id='${requestId}' for update;select 'ROW_LOCKED';`);
  await holder.wait("ROW_LOCKED");
  try { expect(sql(cleanup)).toBe("0"); expect(sql(cleanup)).toBe("1"); }
  finally { holder.finish("rollback;"); await holder.done; }
  expect(sql(cleanup)).toBe("1");
  expect(sql(`select count(*) from private.rex_payment_cancel_results where location_id='${branch}'`)).toBe("2");
});

test("a contested branch is skipped and later ticks reach another branch", async () => {
  request(); const holder = session();
  sql(`insert into public.locations(id,name,code) values('${otherBranch}','Other retention branch','RR15B');
    insert into public.rubber_export_payment_cancel_requests(location_id,export_no,amount,payment_revision,request_status,
      requested_by_user_id,requested_by_name,decided_by_user_id,decided_by_name,decided_at)
    values('${otherBranch}','REX-OTHER',50,2,'rejected','${manager}','Retention manager','${manager}','Retention manager',now()-interval '399 days');`);
  holder.send(`select private.lock_report_locations(array['${branch}']::uuid[]);select 'BRANCH_LOCKED';`); await holder.wait("BRANCH_LOCKED");
  try {
    expect(sql("set statement_timeout='1s';" + cleanup)).toBe("0");
    expect(sql(cleanup)).toBe("1");
    expect(sql(`select count(*) from private.rex_payment_cancel_results where location_id='${otherBranch}'`)).toBe("1");
  }
  finally { holder.finish("rollback;"); await holder.done; }
  expect(sql(cleanup)).toBe("1");
});

test("cleanup keeps a pending decision and its newly committed history", async () => {
  request("pending"); const deciding = session();
  deciding.send(decide() + "select 'DECIDED';"); await deciding.wait("DECIDED");
  try { expect(sql(cleanup)).toBe("0"); }
  finally { deciding.finish("commit;"); await deciding.done; }
  expect(sql(cleanup)).toBe("0");
  expect(sql(`select request_status from public.rubber_export_payment_cancel_requests where id='${requestId}'`)).toBe("approved");
});

test("failed deletion rolls back its result and the shared worker can retry", () => {
  request();
  sql(`create function private.rex_retention_fail_delete() returns trigger language plpgsql as $$begin raise exception 'injected retention failure';end $$;
    create trigger rex_retention_fail_delete before delete on public.rubber_export_payment_cancel_requests
      for each row execute function private.rex_retention_fail_delete();`);
  expect(sql("select private.cleanup_history_retention(1)->>'status'")).toBe("failed");
  expect(sql(`select count(*) from private.rex_payment_cancel_results where request_id='${requestId}'`)).toBe("0");
  expect(sql(`select count(*) from public.rubber_export_payment_cancel_requests where id='${requestId}'`)).toBe("1");
  sql("drop trigger rex_retention_fail_delete on public.rubber_export_payment_cancel_requests;drop function private.rex_retention_fail_delete();");
  expect(sql("select private.cleanup_history_retention(1)->>'status'")).toBe("succeeded");
});
