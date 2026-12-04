import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";

const databaseContainer = process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp";
if (!/^supabase_db_(webapp|lanflow-individual-bonus-test|lanflow-rex-payment-test|lanflow-rex-retention-test)$/.test(databaseContainer)) throw new Error("Use an isolated Local test database");
const args = ["exec", "-i", databaseContainer, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"];
const actor = "cc560000-0000-4000-8000-000000000001";
const branch = "cc560000-0000-4000-8000-000000000011";
const other = "cc560000-0000-4000-8000-000000000012";
const first = "cc560000-0000-4000-8000-000000000101";
const second = "cc560000-0000-4000-8000-000000000102";
const sql = (query: string) => execFileSync("docker", args, { input: query, encoding: "utf8", windowsHide: true }).trim();
function connection(query: string, hold = false) {
  const child = spawn("docker", args, { windowsHide: true });
  let output = "";
  let errors = "";
  child.stdout.on("data", chunk => { output += String(chunk); });
  child.stderr.on("data", chunk => { errors += String(chunk); });
  const done = new Promise<string>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(output.trim()) : reject(new Error(errors)));
  });
  // Attach rejection handling immediately, including while waiting for a lock.
  void done.catch(() => undefined);
  if (hold) child.stdin.write(query); else child.stdin.end(query);
  return { child, done, output: () => output };
}
const worker = () => JSON.parse(sql("select private.cleanup_history_retention(1)").split("\n").at(-1)!) as { hasMore: boolean };

function insertRound(id: string, location: string, status = "cancelled", interval = "40 days") {
  sql(`insert into public.cash_count_sessions(id,location_id,status,cutoff_at,expires_at,ended_at,
    started_by_user_id,started_by_name,started_by_phone,system_balance)
    values('${id}','${location}','${status}',now()-interval '${interval}'-interval '30 minutes',
      now()-interval '${interval}',${status === "active" ? "null" : `now()-interval '${interval}'`},
      '${actor}','Retention race','0899956001',0)`);
}

test.beforeEach(() => {
  sql(`insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
    values('${actor}','0899956001','Retention race','admin',true,true);
    insert into public.locations(id,name,code) values('${branch}','Retention race','CR56-A'),('${other}','Retention other','CR56-B');
    update public.history_retention_settings set retention_days=15;
    delete from private.cash_count_retention_scan;`);
});
test.afterEach(() => {
  sql(`drop trigger if exists retention_race_pause on public.cash_count_sessions;
    drop function if exists private.retention_race_pause();
    delete from public.cash_count_bank_evidence where owner_user_id='${actor}';
    delete from public.cash_counts where location_id in('${branch}','${other}');
    delete from public.cash_count_sessions where location_id in('${branch}','${other}');
    delete from public.document_deletion_audits where location_id in('${branch}','${other}');
    delete from public.dashboard_money_events where location_id in('${branch}','${other}');
    delete from public.dashboard_branch_snapshots where location_id in('${branch}','${other}');
    delete from public.profiles where id='${actor}';
    delete from public.locations where id in('${branch}','${other}');`);
});

test("busy branch is skipped and bounded traversal reaches the next branch before retry", async () => {
  insertRound(first, branch); insertRound(second, other);
  const holder = connection(`begin;select private.lock_report_locations(array['${branch}']::uuid[]);select 'LOCKED';\n`, true);
  try {
    await expect.poll(holder.output).toContain("LOCKED");
    expect(worker().hasMore).toBe(true);
    worker();
    expect(sql(`select count(*) from public.cash_count_sessions where id='${second}'`)).toBe("0");
    expect(sql(`select count(*) from public.cash_count_sessions where id='${first}'`)).toBe("1");
  } finally { holder.child.stdin.end("rollback;\n"); await holder.done; }
  worker();
  expect(sql(`select count(*) from public.cash_count_sessions where id='${first}'`)).toBe("0");
});

test("session lock and evidence FK insert are skipped without deleting evidence", async () => {
  insertRound(first, branch);
  const holder = connection(`begin;insert into public.cash_count_bank_evidence(session_id,owner_user_id,image_sha256,amount,balance_kind)
    values('${first}','${actor}',repeat('a',64),1,'balance');select 'INSERTED';\n`, true);
  try {
    await expect.poll(holder.output).toContain("INSERTED");
    worker();
    expect(sql(`select count(*) from public.cash_count_sessions where id='${first}'`)).toBe("1");
  } finally { holder.child.stdin.end("commit;\n"); await holder.done; }
  worker();
  expect(sql(`select count(*) from public.cash_count_bank_evidence where session_id='${first}'`)).toBe("1");
  sql(`delete from public.cash_count_bank_evidence where session_id='${first}'`);
  worker();
  expect(sql(`select count(*) from public.cash_count_sessions where id='${first}'`)).toBe("0");
});

test("a late OCR insert cannot leave orphan evidence after worker deletion", async () => {
  test.setTimeout(15000);
  insertRound(first, branch);
  sql(`create function private.retention_race_pause() returns trigger language plpgsql as $$
    begin perform pg_sleep(1.5);return old;end $$;
    create trigger retention_race_pause before delete on public.cash_count_sessions for each row
    when(old.id='${first}') execute function private.retention_race_pause();`);
  const running = connection("set application_name='cash_retention_race';select private.cleanup_history_retention(1)");
  await expect.poll(() => sql("select exists(select 1 from pg_stat_activity where application_name='cash_retention_race' and wait_event='PgSleep')")).toBe("t");
  const inserting = connection(`insert into public.cash_count_bank_evidence(session_id,owner_user_id,image_sha256,amount,balance_kind)
    values('${first}','${actor}',repeat('b',64),1,'balance')`);
  await running.done;
  await expect(inserting.done).rejects.toThrow(/foreign key constraint/);
  expect(sql(`select count(*) from public.cash_count_bank_evidence where session_id='${first}'`)).toBe("0");
});

test("an existing submit holds the branch and its committed document survives cleanup", async () => {
  insertRound(first, branch, "active", "-10 minutes");
  const submitting = connection(`begin;select set_config('request.jwt.claim.sub','${actor}',true);
    select public.submit_cash_count_v3('${first}','{"1":0,"2":0,"5":0,"10":0,"20":0,"50":0,"100":0,"500":0,"1000":0}',array[]::uuid[]);
    select 'SUBMITTED';\n`, true);
  try {
    await expect.poll(submitting.output).toContain("SUBMITTED");
    worker();
  } finally { submitting.child.stdin.end("commit;\n"); await submitting.done; }
  worker();
  expect(sql(`select status from public.cash_count_sessions where id='${first}'`)).toBe("submitted");
  expect(sql(`select count(*) from public.cash_counts where session_id='${first}'`)).toBe("1");
});
