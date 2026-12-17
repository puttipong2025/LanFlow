// Local-only performance/parity check. Never accepts a URL or a Production DB.
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const database = "lanflow_runtime_fix_20261217";
const container = "supabase_db_webapp";
const directory = "output/income-feed-runtime";
const baseline = process.argv.includes("--baseline");
const budgetMs = 900;
function sql(query) {
  const result = spawnSync("docker", ["exec", "-i", container, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
    "-U", "supabase_admin", "-d", database], { input: query, encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, "Local feed diagnostic failed; inspect the dedicated test database");
  return result.stdout.trim();
}
assert.equal(sql("select current_database()='lanflow_runtime_fix_20261217' and to_regclass('cron.job') is null"), "t");
fs.mkdirSync(directory, { recursive: true });
const cases = [
  ...[0, 1, 2].flatMap((branch) => [
    { branch, mode: "latest", search: "", page: 1 },
    { branch, mode: "latest", search: "ค่าใช้จ่าย", page: 1 },
  ]),
  { branch: 0, mode: "latest", search: "", page: 2 },
  { branch: 0, mode: "latest", search: "ค่าใช้จ่าย", page: 2 },
  { branch: 0, mode: "latest", search: "no-matching-income-feed-marker", page: 1 },
  { branch: 0, mode: "pending_approval", search: "", page: 1 },
];
const results = [];
for (const entry of cases) {
  const value = JSON.parse(sql(`begin read only; set local statement_timeout='12s';
    do $$ begin perform set_config('request.jwt.claim.sub',
      (select id::text from public.profiles where is_active and role='super_admin' order by id limit 1),true); end $$;
    with branch as materialized (
      select location_id from public.rubber_bills group by location_id order by count(*) desc,location_id limit 1 offset ${entry.branch}
    ), started as materialized(select clock_timestamp() at), first_page as materialized (
      select public.get_income_expense_operational_feed(b.location_id,'${entry.mode}','${entry.search}',null) payload from branch b,started
    ), work as materialized (
      ${entry.page === 1 ? "select payload from first_page" : `select public.get_income_expense_operational_feed(b.location_id,'${entry.mode}','${entry.search}',f.payload->>'nextCursor') payload from branch b,first_page f where (f.payload->>'hasMore')::boolean`}
    ) select json_build_object('hash',md5(payload::text),'rows',jsonb_array_length(payload->'rows'),
      'hasMore',payload->'hasMore','ms',extract(epoch from clock_timestamp()-started.at)*1000) from work,started; rollback;`));
  results.push({ ...entry, ...value });
}
fs.writeFileSync(`${directory}/${baseline ? "before" : "after"}.json`, JSON.stringify(results, null, 2));
if (!baseline) {
  const before = JSON.parse(fs.readFileSync(`${directory}/before.json`, "utf8"));
  assert.deepEqual(results.map(({ ms, ...entry }) => entry), before.map(({ ms, ...entry }) => entry), "Feed rows, order, amounts, locks and cursors must be identical");
}
console.log(JSON.stringify({ baseline, cases: results.length, maxMs: Math.round(Math.max(...results.map((r) => r.ms))),
  results: results.map(({ hash, ...entry }) => ({ ...entry, ms: Math.round(entry.ms) })), parity: baseline ? "captured" : "PASS" }));
// Second-page measurements include both page calls, so allow two request budgets.
assert.ok(results.every((r) => r.ms < budgetMs * r.page), `Feed exceeded ${budgetMs} ms per request`);
