import { expect, test } from "@playwright/test";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { individualActor, individualEmployee, individualFixture, individualInput, individualOther } from "./support/individual-bonus-fixture";

const container = "supabase_db_webapp";
let database = "";
const args = () => ["exec", "-i", container, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", database];
const query = (statement: string) => execFileSync("docker", args(), { input: statement, encoding: "utf8", windowsHide: true }).trim();
const auth = `select set_config('request.jwt.claim.sub','${individualActor}',true);`;
function preview(profile = individualEmployee) {
  return JSON.parse(query(`begin;${auth}select public.preview_individual_bonus('${JSON.stringify(individualInput(profile))}');rollback;`).split("\n").at(-1)!);
}
function confirm(id: string, result: ReturnType<typeof preview>) { return `select public.confirm_individual_bonus('${id}','${JSON.stringify(result.input)}','${result.fingerprint}');`; }
function session() {
  const child = spawn("docker", args(), { windowsHide: true }); let stdout = "", stderr = "";
  child.stdout.on("data", v => { stdout += v; }); child.stderr.on("data", v => { stderr += v; });
  const done = new Promise<{ code: number | null; stderr: string }>((resolve, reject) => { child.on("error", reject); child.on("close", code => resolve({ code, stderr })); });
  child.stdin.write(`begin;set statement_timeout='10s';set deadlock_timeout='100ms';${auth}`);
  return { send: (sql: string) => child.stdin.write(sql + "\n"), finish: (sql: string) => child.stdin.end(sql + "\n"), done,
    wait: async (marker: string) => { await expect.poll(() => stdout.includes(marker) || stderr, { timeout: 8000 }).toBe(true); } };
}
test.describe.serial("individual bonus real database races", () => {
  test.beforeAll(() => {
    test.setTimeout(90000); database = `individual_bonus_test_${crypto.randomUUID().replaceAll("-", "")}`;
    execFileSync("docker", ["exec", container, "createdb", "-U", "postgres", database], { windowsHide: true });
    const schema = execFileSync("docker", ["exec", container, "pg_dump", "-U", "postgres", "-d", "postgres", "--schema-only", "--no-owner", "--no-privileges", "--exclude-extension=pg_cron", "--exclude-extension=pg_net"], { maxBuffer: 30 * 1024 * 1024, windowsHide: true });
    const restored = spawnSync("docker", args(), { input: schema, windowsHide: true, maxBuffer: 30 * 1024 * 1024 });
    expect(restored.status, restored.stderr.toString()).toBe(0);
    if (query("select to_regclass('public.individual_bonuses') is null") === "t") {
      for (const file of ["20261130030000_individual_bonus_model.sql", "20261130031000_individual_bonus_calculation.sql", "20261130032000_individual_bonus_commands.sql"]) query(readFileSync(`supabase/migrations/${file}`, "utf8"));
    }
    query(individualFixture());
  });
  test.beforeEach(() => query(`begin;${auth}delete from public.individual_bonuses;delete from private.individual_bonus_receipts;commit;`));
  test.afterAll(() => {
    if (!/^individual_bonus_test_[a-f0-9]{32}$/.test(database)) return;
    query(`select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()`);
    execFileSync("docker", ["exec", container, "dropdb", "-U", "postgres", database], { windowsHide: true });
  });
  test("same employee and day with distinct requests can commit once", async () => {
    const result = preview(), a = session(), b = session();
    a.send(confirm(crypto.randomUUID(), result) + "select 'SAVED';"); await a.wait("SAVED");
    b.finish(confirm(crypto.randomUUID(), result) + "commit;"); a.finish("commit;");
    const outcomes = await Promise.all([a.done, b.done]); expect(outcomes.filter(r => r.code === 0)).toHaveLength(1);
    expect(outcomes.map(r => r.stderr).join()).not.toContain("deadlock"); expect(query("select count(*) from public.individual_bonuses")).toBe("1");
  });
  test("same identity replays, never creates two results", async () => {
    const result = preview(), id = crypto.randomUUID(), a = session(), b = session();
    a.send(confirm(id, result) + "select 'SAVED';"); await a.wait("SAVED"); b.finish(confirm(id, result) + "commit;"); a.finish("commit;");
    for (const r of await Promise.all([a.done, b.done])) expect(r.code, r.stderr).toBe(0);
    expect(query("select count(*) from public.individual_bonuses")).toBe("1");
  });
  test("different employees share the exact REX without exclusive consumption", async () => {
    const first = preview(), second = preview(individualOther), a = session(), b = session();
    a.send(confirm(crypto.randomUUID(), first) + "select 'SAVED';"); await a.wait("SAVED"); b.finish(confirm(crypto.randomUUID(), second) + "commit;"); a.finish("commit;");
    for (const r of await Promise.all([a.done, b.done])) expect(r.code, r.stderr).toBe(0);
    expect(query("select count(*) from public.individual_bonuses")).toBe("2");
    query(`begin;${auth}select public.delete_individual_bonus(id) from public.individual_bonuses where profile_id='${individualEmployee}';commit;`);
    expect(query(`select count(*) from private.individual_bonus_days where profile_id='${individualOther}'`)).toBe("2");
    expect(() => query(`begin;${auth}select public.set_rubber_export_sold_out('ba030000-0000-4000-8000-000000000001',false);rollback;`)).toThrow(/BONUS_HISTORY_LOCKED/);
  });
  test("attendance committed before a waiting confirmation requires another review", async () => {
    const result = preview(), holder = session();
    holder.send(`select pg_advisory_xact_lock(hashtextextended('time-payroll-attendance:${individualEmployee}',0));select 'HELD';`); await holder.wait("HELD");
    const save = session(); save.finish(confirm(crypto.randomUUID(), result) + "commit;");
    holder.finish(`update public.time_payroll_attendance_exceptions set status='OFF' where profile_id='${individualEmployee}' and work_date='2020-01-02';commit;`);
    await holder.done; const r = await save.done; expect(r.code).not.toBe(0); expect(r.stderr).toContain("BONUS_SOURCE_CHANGED");
    expect(query("select count(*) from public.individual_bonuses")).toBe("0");
    query(`update public.time_payroll_attendance_exceptions set status='HALF_DAY' where profile_id='${individualEmployee}' and work_date='2020-01-02';`);
  });
});
