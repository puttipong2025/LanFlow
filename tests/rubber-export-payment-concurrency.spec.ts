import { expect, test } from "@playwright/test";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { seedBranchSettingsPolicy } from "./support/branch-settings-policy-fixture";

const container = process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp", branch = "ed100000-0000-4000-8000-000000000001";
if (!["supabase_db_webapp", "supabase_db_lanflow-rex-retention-test", "supabase_db_lanflow-branch-groups-1225"].includes(container)) throw new Error("Use a Local payment test database");
const exportId = "ed300000-0000-4000-8000-000000000005", payer = "ed200000-0000-4000-8000-000000000002";
const auth = `select set_config('request.jwt.claim.sub','${payer}',true);`;
const psql = (database: string) => ["exec", "-i", container, "psql", "-X", "-q", "-At", "-U", "supabase_admin", "-d", database, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"];
const sql = (database: string, query: string) => execFileSync("docker", [...psql(database), "-c", query], { encoding: "utf8" }).trim();
function session(database: string) {
  const child = spawn("docker", psql(database)); let stdout = "", stderr = "";
  child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
  const done = new Promise<{ code: number | null; stderr: string }>((resolve, reject) => { child.on("error", reject); child.on("close", code => resolve({ code, stderr })); });
  child.stdin.write(`begin;set statement_timeout='5s';set deadlock_timeout='100ms';${auth}\n`);
  return { done, send: (query: string) => child.stdin.write(query + "\n"), finish: (query: string) => child.stdin.end(query + "\n"),
    wait: async (marker: string) => { const deadline = Date.now() + 5000; while (!stdout.includes(marker)) {
      if (Date.now() > deadline) throw new Error(`Barrier not reached: ${stderr}`); await new Promise(resolve => setTimeout(resolve, 20));
    } },
  };
}
async function fixture(run: (database: string) => Promise<void>) {
  const database = `rex_payment_test_${crypto.randomUUID().replaceAll("-", "")}`;
  try {
    execFileSync("docker", ["exec", container, "createdb", "-U", "postgres", database]);
    const schema = execFileSync("docker", ["exec", container, "pg_dump", "-U", "postgres", "-d", "postgres", "--schema-only", "--no-owner", "--no-privileges", "--exclude-extension=pg_cron", "--exclude-extension=pg_net"], { encoding: "utf8", maxBuffer: 25 * 1024 * 1024 });
    const restored = spawnSync("docker", psql(database), { input: schema, encoding: "utf8", maxBuffer: 25 * 1024 * 1024 });
    expect(restored.status, restored.stderr).toBe(0);
    seedBranchSettingsPolicy(statement => sql(database,statement));
    const testSql = readFileSync("supabase/tests/rubber_export_payment_test.sql", "utf8");
    const seeded = spawnSync("docker", psql(database), { input: testSql.slice(0, testSql.indexOf("select set_config"))
      + `insert into private.rubber_export_payment_control values(true,true);select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000001',true);
         select public.verify_rubber_export_atomic('${exportId}',90,0.5,0.25,'branch',1);commit;`, encoding: "utf8" });
    expect(seeded.status, seeded.stderr).toBe(0);
    await run(database);
  } finally {
    if (!/^rex_payment_test_[a-f0-9]{32}$/.test(database)) throw new Error("Unexpected disposable database");
    sql("postgres", `select pg_terminate_backend(pid) from pg_stat_activity where datname='${database}'`);
    execFileSync("docker", ["exec", container, "dropdb", "-U", "postgres", "--if-exists", database]);
  }
}
test("simultaneous confirmations are single-write; stale cancellation cannot affect a new cycle", async () => {
  test.setTimeout(60_000);
  await fixture(async database => {
    const first = session(database), second = session(database);
    first.send(`select public.confirm_rubber_export_payment('${exportId}',1);select 'PAID_LOCKED';`);
    await first.wait("PAID_LOCKED");
    second.finish(`select public.confirm_rubber_export_payment('${exportId}',1);commit;`);
    first.finish("commit;");
    const results = await Promise.all([first.done, second.done]);
    for (const result of results) expect(result.code, result.stderr).toBe(0);
    expect(sql(database, `select revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe("2");
    sql(database, `begin;${auth}update public.income_expense_approval_settings set cash_transfer_delete_requires_approval=false;
      select public.request_rubber_export_payment_cancel('${exportId}',2);select public.confirm_rubber_export_payment('${exportId}',3);commit;`);
    const stale = spawnSync("docker", [...psql(database), "-c", `begin;${auth}select public.request_rubber_export_payment_cancel('${exportId}',2);commit;`], { encoding: "utf8" });
    expect(stale.status).not.toBe(0); expect(stale.stderr).toContain("REX_CONFLICT:");
    expect(sql(database, `select payment_status||':'||revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe("paid:4");
    sql(database, `begin;${auth}select public.create_report_batch('${branch}');commit;`);
    const locked = spawnSync("docker", [...psql(database), "-c", `begin;${auth}select public.request_rubber_export_payment_cancel('${exportId}',4);commit;`], { encoding: "utf8" });
    expect(locked.status).not.toBe(0); expect(locked.stderr).toContain("REPORT_LOCKED");
  });
});
test("a legacy row-first writer cannot deadlock a branch-first payment confirmation", async () => {
  test.setTimeout(60_000);
  await fixture(async database => {
    const source = session(database), payment = session(database);
    source.send(`select id from public.rubber_exports where id='${exportId}' for update;select 'SOURCE_LOCKED';`);
    await source.wait("SOURCE_LOCKED");
    payment.finish(`select public.confirm_rubber_export_payment('${exportId}',1);commit;`);
    const paymentResult = await payment.done;
    source.finish(`select public.set_rubber_export_sold_out('${exportId}',true);commit;`);
    const sourceResult = await source.done;
    expect(paymentResult.code).not.toBe(0); expect(paymentResult.stderr).toContain("REX_CONFLICT:");
    expect(sourceResult.code, sourceResult.stderr).toBe(0);
    expect(paymentResult.stderr + sourceResult.stderr).not.toContain("40P01");
    expect(sql(database, `select payment_status from public.rubber_export_payments where export_id='${exportId}'`)).toBe("pending");
    sql(database, `begin;${auth}select public.confirm_rubber_export_payment('${exportId}',1);commit;`);
  });
});

test("cancellation requests and reports serialize in both winning orders", async () => {
  test.setTimeout(60_000);
  await fixture(async database => {
    sql(database, `begin;${auth}select public.confirm_rubber_export_payment('${exportId}',1);
      update public.income_expense_approval_settings set cash_transfer_delete_requires_approval=true;commit;`);
    const cancelling = session(database), reporting = session(database);
    cancelling.send(`select public.request_rubber_export_payment_cancel('${exportId}',2);select 'REQUEST_LOCKED';`);
    await cancelling.wait("REQUEST_LOCKED");
    reporting.finish(`select public.create_report_batch('${branch}');commit;`);
    cancelling.finish("commit;");
    const [requestResult, reportResult] = await Promise.all([cancelling.done, reporting.done]);
    expect(requestResult.code, requestResult.stderr).toBe(0);
    expect(reportResult.code).not.toBe(0); expect(reportResult.stderr).toContain("PENDING_WORK_BLOCKED");
    sql(database, `begin;select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000003',true);
      select public.decide_rubber_export_payment_cancel((select id from public.rubber_export_payment_cancel_requests where export_id='${exportId}'),'rejected');commit;`);
    const firstReport = session(database), lateCancel = session(database);
    firstReport.send(`select public.create_report_batch('${branch}');select 'REPORT_LOCKED';`);
    await firstReport.wait("REPORT_LOCKED");
    lateCancel.finish(`select public.request_rubber_export_payment_cancel('${exportId}',2);commit;`);
    firstReport.finish("commit;");
    const [firstReportResult, lateCancelResult] = await Promise.all([firstReport.done, lateCancel.done]);
    expect(firstReportResult.code, firstReportResult.stderr).toBe(0);
    expect(lateCancelResult.code).not.toBe(0); expect(lateCancelResult.stderr).toContain("REPORT_LOCKED");
    expect(sql(database, `select payment_status||':'||revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe("paid:2");
  });
});

test("a manager revoked while waiting for the branch cannot decide a payment cancellation", async () => {
  test.setTimeout(60_000);
  await fixture(async database => {
    const manager = "ed200000-0000-4000-8000-000000000003";
    sql(database, `begin;${auth}select public.confirm_rubber_export_payment('${exportId}',1);
      update public.income_expense_approval_settings set cash_transfer_delete_requires_approval=true;
      select public.request_rubber_export_payment_cancel('${exportId}',2);
      insert into public.user_locations(user_id,location_id,is_primary) values('${manager}','${branch}',true);commit;`);
    const holder = session(database), deciding = session(database);
    holder.send(`select private.lock_report_locations(array['${branch}']::uuid[]);select 'BRANCH_LOCKED';`);
    await holder.wait("BRANCH_LOCKED");
    deciding.finish(`set application_name='rex_payment_revoked_manager';select set_config('request.jwt.claim.sub','${manager}',true);
      select public.decide_rubber_export_payment_cancel((select id from public.rubber_export_payment_cancel_requests where export_id='${exportId}'),'approved');commit;`);
    try {
      await expect.poll(() => sql(database, "select exists(select 1 from pg_stat_activity where application_name='rex_payment_revoked_manager' and wait_event_type='Lock')")).toBe("t");
      sql(database, `update public.profiles set can_access_super_admin_features=false where id='${manager}'`);
    } finally { holder.finish("commit;"); await holder.done; }
    const result = await deciding.done;
    expect(result.code).not.toBe(0); expect(result.stderr).toContain("REX_FORBIDDEN:");
    expect(sql(database, `select payment_status||':'||revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe("paid:2");
    expect(sql(database, `select request_status from public.rubber_export_payment_cancel_requests where export_id='${exportId}'`)).toBe("pending");
  });
});

test("the maximum PostgreSQL revision conflicts without overflowing an idempotency check", async () => {
  await fixture(async database => {
    sql(database, `begin;${auth}select public.confirm_rubber_export_payment('${exportId}',1);commit;`);
    for (const command of ["confirm_rubber_export_payment", "request_rubber_export_payment_cancel"]) {
      const result = spawnSync("docker", [...psql(database), "-c", `begin;${auth}select public.${command}('${exportId}',2147483647);commit;`], { encoding: "utf8" });
      expect(result.status).not.toBe(0); expect(result.stderr).toContain("REX_CONFLICT:");
      expect(result.stderr).not.toContain("22003");
    }
    expect(sql(database, `select payment_status||':'||revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe("paid:2");
  });
});

for (const [decision, secondDecision] of [["approved", "approved"], ["rejected", "rejected"], ["approved", "rejected"], ["rejected", "approved"]] as const) test(`simultaneous ${decision}/${secondDecision} decisions preserve one committed outcome`, async () => {
  test.setTimeout(60_000);
  await fixture(async database => {
    const manager = "ed200000-0000-4000-8000-000000000003";
    sql(database, `begin;${auth}select public.confirm_rubber_export_payment('${exportId}',1);
      update public.income_expense_approval_settings set cash_transfer_delete_requires_approval=true;
      select public.request_rubber_export_payment_cancel('${exportId}',2);commit;`);
    const requestId = sql(database, `select id from public.rubber_export_payment_cancel_requests where export_id='${exportId}'`);
    const first = session(database), second = session(database);
    const command = `select set_config('request.jwt.claim.sub','${manager}',true);select public.decide_rubber_export_payment_cancel('${requestId}','${decision}');`;
    first.send(command + "select 'DECIDED_LOCKED';");
    await first.wait("DECIDED_LOCKED");
    second.finish(`set application_name='rex_payment_duplicate_decision';select set_config('request.jwt.claim.sub','${manager}',true);
      select public.decide_rubber_export_payment_cancel('${requestId}','${secondDecision}');commit;`);
    try {
      await expect.poll(() => sql(database, "select exists(select 1 from pg_stat_activity where application_name='rex_payment_duplicate_decision' and wait_event_type='Lock')")).toBe("t");
    } finally { first.finish("commit;"); }
    const results = await Promise.all([first.done, second.done]);
    expect(results[0].code, results[0].stderr).toBe(0);
    if (decision === secondDecision) expect(results[1].code, results[1].stderr).toBe(0);
    else { expect(results[1].code).not.toBe(0); expect(results[1].stderr).toContain("REX_CONFLICT:"); }
    expect(sql(database, `select request_status from public.rubber_export_payment_cancel_requests where id='${requestId}'`)).toBe(decision);
    expect(sql(database, `select payment_status||':'||revision from public.rubber_export_payments where export_id='${exportId}'`)).toBe(decision === "approved" ? "pending:3" : "paid:2");
    expect(Number(sql(database, `select private.calculate_dashboard_summary('${branch}')->>'netCashFlow'`))).toBe(decision === "approved" ? 0 : -50.25);
    expect(sql(database, `begin;select set_config('request.jwt.claim.sub','${manager}',true);select public.decide_rubber_export_payment_cancel('${requestId}','${decision}');commit;`)).toContain(decision);
  });
});
