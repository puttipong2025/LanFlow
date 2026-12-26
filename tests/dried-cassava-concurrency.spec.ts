import { expect, test } from "@playwright/test";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { seedBranchSettingsPolicy } from "./support/branch-settings-policy-fixture";

const container = "supabase_db_lanflow-purchase-product-test";
const actor = "ba010000-0000-4000-8000-000000000001", employee = "ba010000-0000-4000-8000-000000000002";
const branch = "ba020000-0000-4000-8000-000000000001";
let database = "";
const args = () => ["exec", "-i", container, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", database];
const sql = (query: string) => execFileSync("docker", args(), { input: query, encoding: "utf8", windowsHide: true }).trim();
const input = { profileId: employee, days: [{ date: "2020-01-01", locationId: branch }], branches: [{ locationId: branch,
  rate: .03, countRate: 10, lossTarget: 2, ageTarget: 4, lossWeight: 70, ageWeight: 30,
  dried_cassava: { rate: .1, lossTarget: 2, ageTarget: 4, lossWeight: 70, ageWeight: 30 } }] };
const auth = `select set_config('request.jwt.claim.sub','${actor}',true);`;
function preview() { return JSON.parse(sql(`begin;${auth}select public.preview_individual_bonus('${JSON.stringify(input)}');rollback;`).split("\n").at(-1)!); }
function command(id: string, fingerprint: string) { return `select public.confirm_individual_bonus('${id}','${JSON.stringify(input)}','${fingerprint}');`; }
function session(label: string) {
  const child = spawn("docker", args(), { windowsHide: true }); let stdout = "", stderr = "";
  child.stdout.on("data", v => { stdout += v; }); child.stderr.on("data", v => { stderr += v; });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.on("error", reject); child.on("close", code => resolve({ code, stdout, stderr }));
  });
  child.stdin.write(`begin;set statement_timeout='10s';set application_name='${label}';${auth}`);
  return { send: (query: string) => child.stdin.write(query + "\n"), finish: (query: string) => child.stdin.end(query + "\n"), done,
    wait: async (text: string) => { await expect.poll(() => stdout.includes(text) || stderr, { timeout: 8000 }).toBe(true); } };
}

test.describe.serial("rubber/dried database races", () => {
  test.beforeAll(() => {
    database = `dried_product_race_${crypto.randomUUID().replaceAll("-", "")}`;
    execFileSync("docker", ["exec", container, "createdb", "-U", "postgres", database], { windowsHide: true });
    const schema = execFileSync("docker", ["exec", container, "pg_dump", "-U", "postgres", "-d", "postgres", "--schema-only", "--no-owner",
      "--exclude-extension=pg_cron", "--exclude-extension=pg_net", "--exclude-schema=cron", "--exclude-schema=net"], { maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    const restored = spawnSync("docker", args(), { input: schema, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    expect(restored.status, restored.stderr.toString()).toBe(0);
    seedBranchSettingsPolicy(sql);
    sql(`insert into public.rubber_bill_approval_settings(id,product_type,product_ready,central_price,configured_price,max_price_allowance)
      values(true,'rubber',true,40,40,0),(true,'dried_cassava',false,0,0,0);`);
    const fixture = readFileSync("supabase/tests/purchase_product_integration_test.sql", "utf8").split("create temp table product_bonus_input")[0];
    sql(fixture.replaceAll("cassava", "dried_cassava") + "commit;");
  });
  test.beforeEach(() => sql(`begin;${auth}delete from public.individual_bonuses;delete from private.individual_bonus_receipts;commit;`));
  test.afterAll(() => {
    if (!/^dried_product_race_[a-f0-9]{32}$/.test(database)) return;
    sql("select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()");
    execFileSync("docker", ["exec", container, "dropdb", "-U", "postgres", database], { windowsHide: true });
  });
  test("different requests for the same employee/day commit one combined result", async () => {
    const result = preview(); expect(result.amount).toBe(140); expect(result.canConfirm).toBe(true);
    const a = session("purchase-bonus-a"), b = session("purchase-bonus-b");
    a.send(command(crypto.randomUUID(), result.fingerprint) + "select 'SAVED';"); await a.wait("SAVED");
    b.finish(command(crypto.randomUUID(), result.fingerprint) + "commit;");
    await expect.poll(() => sql("select count(*) from pg_stat_activity where application_name='purchase-bonus-b' and wait_event_type='Lock'")).toBe("1");
    a.finish("commit;");
    const outcomes = await Promise.all([a.done, b.done]); expect(outcomes.filter(r => r.code === 0)).toHaveLength(1);
    expect(sql("select count(*) from public.individual_bonuses")).toBe("1");
    expect(sql("select count(*) from private.individual_bonus_days")).toBe("1");
    expect(Number(sql("select snapshot->>'amount' from public.individual_bonuses"))).toBe(140);
  });
  test("concurrent exact retries return one frozen rubber/dried receipt", async () => {
    const result = preview(), id = crypto.randomUUID(), a = session("purchase-replay-a"), b = session("purchase-replay-b");
    a.send(command(id, result.fingerprint) + "select 'SAVED';"); await a.wait("SAVED");
    b.finish(command(id, result.fingerprint) + "commit;"); a.finish("commit;");
    const outcomes = await Promise.all([a.done, b.done]); expect(outcomes.every(r => r.code === 0), JSON.stringify(outcomes)).toBe(true);
    expect(sql("select count(*) from public.individual_bonuses")).toBe("1");
    expect(sql("select jsonb_array_length(snapshot#>'{branches,0,purchases}') from public.individual_bonuses")).toBe("2");
  });
  test("dried_cassava export reversal waits for confirmation and then respects the bonus lock", async () => {
    const result = preview(), a = session("purchase-source-a"), b = session("purchase-source-b");
    a.send(command(crypto.randomUUID(), result.fingerprint) + "select 'SAVED';"); await a.wait("SAVED");
    b.finish(`select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
      select public.set_rubber_export_sold_out('ba030000-0000-4000-8000-000000000010',false);commit;`);
    await expect.poll(() => sql("select count(*) from pg_stat_activity where application_name='purchase-source-b' and wait_event_type='Lock'")).toBe("1");
    a.finish("commit;"); const [saved, changed] = await Promise.all([a.done, b.done]);
    expect(saved.code).toBe(0); expect(changed.code).not.toBe(0); expect(changed.stderr).toContain("BONUS_HISTORY_LOCKED");
    expect(sql("select sold_out_at is not null from public.rubber_exports where id='ba030000-0000-4000-8000-000000000010'")).toBe("t");
  });
});
