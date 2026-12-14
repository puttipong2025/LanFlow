import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

if (process.argv.includes("--concurrency") && process.argv.includes("--cancellation-concurrency")) {
  throw new Error("Choose either --concurrency or --cancellation-concurrency for this verification run.");
}
const container = "supabase_db_lanflow-rex-retention-test";
const database = `lanflow_locked_purchase_${crypto.randomUUID().replaceAll("-", "")}`;
const psql = ["exec", "-i", container, "psql", "-X", "-q", "-U", "supabase_admin", "-v", "ON_ERROR_STOP=1", "-d", database];
const exists = execFileSync("docker", ["exec", container, "psql", "-U", "postgres", "-At", "-c",
  `select count(*) from pg_database where datname='${database}'`], { encoding: "utf8" }).trim();
if (exists !== "0") throw new Error("Verification database already exists. Inspect it before reusing its name.");
execFileSync("docker", ["exec", container, "createdb", "-U", "postgres", database]);
const schema = execFileSync("docker", ["exec", container, "pg_dump", "-U", "postgres", "-d", "postgres",
  "--schema-only", "--no-owner", "--exclude-extension=pg_cron", "--exclude-extension=pg_net",
  "--exclude-schema=cron", "--exclude-schema=net"],
{ maxBuffer: 30 * 1024 * 1024 });
function run(input) {
  const result = spawnSync("docker", psql, { input, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (result.status !== 0 || /\bnot ok \d+/.test(result.stdout)) throw new Error(result.stderr + result.stdout);
  return result.stdout;
}
const files = process.argv.slice(2).filter(arg => !arg.startsWith("--"));
const paths = files.length ? files : [
  ...readdirSync("supabase/migrations").filter(name => name.startsWith("20261213")
    || name === "20261214010000_purchase_bill_cancellations.sql").sort().map(name => `supabase/migrations/${name}`),
  process.argv.includes("--cancellation-concurrency") ? "supabase/tests/purchase_cancellation_test.sql"
    : "supabase/tests/locked_purchase_correction_test.sql",
];
try {
  run(schema);
  // Schema-only copies omit singleton settings normally created by migrations.
  // Synthetic defaults make the existing SQL suites runnable without copying source data.
  run(`insert into public.rubber_bill_approval_settings(product_type,central_price,configured_price,max_price_allowance)
    select product,100,100,0 from unnest(array['rubber','cassava','dried_cassava']) product on conflict do nothing;
    insert into private.rubber_export_payment_control values(true,true) on conflict do nothing;`);
  if (process.argv.includes("--fresh-product-defaults")) {
    run("update public.rubber_bill_approval_settings set central_price=0,configured_price=0 where product_type<>'rubber';");
  }
  console.log(`Created schema-only verification database ${database}`);
  for (const path of paths) {
    const started = performance.now();
    let input = readFileSync(path, "utf8");
    if (path.endsWith("purchase_cancellation_test.sql") && process.argv.includes("--cancellation-concurrency")) {
      input = input.replace(/rollback;\s*$/, `
        update commands set payload=payload||jsonb_build_object('clientTempId','concurrent-source-'||product,
          'idempotencyKey','concurrent-source-'||product,'localBillNo','RACE-'||product);
        update commands set result=pg_temp.purchase_call(payload);
        insert into public.money_transfers(id,location_id,customer_name,net_amount_to_pay,transfer_type,transfer_method,
          transfer_status,sync_status,record_status,revision_no,created_by_user_id)
        select (result->>'id')::uuid,'a1320000-0000-4000-8000-000000000001','Fixture customer',4000,
          'customer','bank','paid','synced','active',1,'a1320000-0000-4000-8000-000000000002' from commands;
        insert into public.money_transfer_items(transfer_id,source_type,source_id,customer_name,amount)
        select (result->>'id')::uuid,'rubber_bill',(result->>'id')::uuid,'Fixture customer',4000 from commands;
        insert into public.money_transfer_slips(transfer_id,amount,transaction_date)
        select (result->>'id')::uuid,4000,now() from commands;
        create table private.purchase_cancellation_test_race as select product,(result->>'id')::uuid transfer_id,
          null::uuid target_id,null::uuid request_id from commands;
        update private.purchase_cancellation_test_race set request_id=(public.request_purchase_cancellation(transfer_id,1,
          'concurrency fixture',public.get_purchase_cancellation_review(transfer_id)->>'fingerprint')->>'requestId')::uuid;
        select public.approve_rubber_bill_approval_request(request_id) from private.purchase_cancellation_test_race;
        update commands set payload=payload||jsonb_build_object('clientTempId','concurrent-target-'||product,
          'idempotencyKey','concurrent-target-'||product,'localBillNo','TARGET-'||product);
        update commands set result=pg_temp.purchase_call(payload);
        update private.purchase_cancellation_test_race r set target_id=(c.result->>'id')::uuid from commands c where c.product=r.product;
        commit;`);
    }
    if (path.endsWith("locked_purchase_correction_test.sql") && process.argv.includes("--concurrency")) {
      input = input.replace("begin;", "begin;set local statement_timeout='2s';set local lock_timeout='250ms';")
        .replace(/rollback;\s*$/, "commit;");
    }
    const output = run(input);
    console.log(`${path} (${Math.round(performance.now() - started)} ms)\n${output}`);
  }
  if (process.argv.includes("--cancellation-concurrency")) {
    const fixture = JSON.parse(run("copy (select row_to_json(r) from private.purchase_cancellation_test_race r where product='rubber') to stdout;").trim());
    const creditSql = `begin;set local statement_timeout='5s';
      select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
      select public.apply_purchase_advance('${fixture.transfer_id}',3,array['${fixture.target_id}']::uuid[]);commit;`;
    function session(sql) {
      const process = spawn("docker", psql);
      let output = "", errors = "";
      process.stdout.on("data", data => { output += data; });
      process.stderr.on("data", data => { errors += data; });
      const done = new Promise((resolve, reject) => {
        process.on("error", reject);
        process.on("close", code => resolve({ code, output, errors }));
      });
      process.stdin.end(sql);
      return done;
    }
    const results = await Promise.all([session(creditSql), session(creditSql)]);
    if (results.filter(result => result.code === 0).length !== 1
      || results.filter(result => result.code !== 0 && result.errors.includes("เปลี่ยนแล้ว")).length !== 1) {
      throw new Error(`Credit race did not apply exactly once: ${JSON.stringify(results)}`);
    }
    const totals = JSON.parse(run(`copy (select jsonb_build_object(
      'items',(select count(*) from public.money_transfer_items where transfer_id='${fixture.transfer_id}'),
      'slips',(select sum(amount) from public.money_transfer_slips where transfer_id='${fixture.transfer_id}'))) to stdout;`).trim());
    if (totals.items !== 1 || totals.slips !== 4000) throw new Error("Concurrent credit changed original bank evidence");
    const replaySql = `begin;set local statement_timeout='5s';
      select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
      select public.approve_rubber_bill_approval_request('${fixture.request_id}');commit;`;
    const replays = await Promise.all([session(replaySql), session(replaySql)]);
    if (replays.some(result => result.code !== 0)) throw new Error("Concurrent cancellation approval replay failed");
    console.log("Concurrent advance use applies exactly once and concurrent cancellation replay preserves bank evidence.");
  }
  if (process.argv.includes("--concurrency")) {
    const holder = spawn("docker", psql);
    let holderOutput = "";
    const done = new Promise((resolve, reject) => {
      holder.on("close", code => code === 0 ? resolve() : reject(new Error(`holder failed ${code}`)));
      holder.on("error", reject);
    });
    holder.stdout.on("data", data => { holderOutput += data; });
    holder.stdin.write("begin; select id from public.rubber_exports where export_no='REX-PCF-rubber' for update; select 'CORRECTION_LOCK_READY';\n");
    const deadline = Date.now() + 5000;
    while (!holderOutput.includes("CORRECTION_LOCK_READY")) {
      if (Date.now() > deadline) throw new Error("Export lock barrier timed out");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const started = performance.now();
    const attempt = spawnSync("docker", psql, { input: `begin;set local statement_timeout='2s';set local lock_timeout='250ms';
      select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
      select set_config('lanflow.purchase_product','rubber',true);
      select public.approve_rubber_bill_approval_request(id) from public.rubber_bill_approval_requests
      where client_temp_id='locked-rubber' and request_status='pending';rollback;`, encoding: "utf8" });
    holder.stdin.end("select private.lock_report_locations(array['a1320000-0000-4000-8000-000000000001'::uuid]);rollback;\n");
    await done;
    if (attempt.status === 0 || !/could not obtain lock/.test(attempt.stderr) || /deadlock detected/.test(attempt.stderr)) {
      throw new Error(`Export contention contract failed: ${attempt.stderr}`);
    }
    console.log(`Concurrent export lock returns conflict in ${Math.round(performance.now() - started)} ms; competing branch operation completes.`);

    const branchHolder = spawn("docker", psql);
    let branchOutput = "";
    const branchDone = new Promise((resolve, reject) => {
      branchHolder.on("close", code => code === 0 ? resolve() : reject(new Error(`branch holder failed ${code}`)));
      branchHolder.on("error", reject);
    });
    branchHolder.stdout.on("data", data => { branchOutput += data; });
    branchHolder.stdin.write("begin; select private.lock_report_locations(array['a1320000-0000-4000-8000-000000000001'::uuid]); select 'BRANCH_LOCK_READY';\n");
    const branchDeadline = Date.now() + 5000;
    while (!branchOutput.includes("BRANCH_LOCK_READY")) {
      if (Date.now() > branchDeadline) throw new Error("Branch lock barrier timed out");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    try {
      for (const [operation, sql] of [
        ["report cutoff", "select public.create_report_batch('a1320000-0000-4000-8000-000000000001');"],
        ["approval", "select public.approve_rubber_bill_approval_request(id) from public.rubber_bill_approval_requests where client_temp_id='locked-rubber' and request_status='pending';"],
        ["supplement replay", "select public.append_purchase_transfer_slip(t.id,null,to_jsonb(s)||jsonb_build_object('transactionDate',s.transaction_date)) from public.money_transfer_slips s join public.money_transfers t on t.id=s.transfer_id where t.is_payment_bundle order by s.amount limit 1;"],
      ]) {
        const began = performance.now();
        const blocked = spawnSync("docker", psql, { input: `begin;set local statement_timeout='2s';set local lock_timeout='250ms';
          select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);${sql}rollback;`, encoding: "utf8" });
        if (blocked.status === 0 || !/lock timeout/.test(blocked.stderr) || /deadlock detected/.test(blocked.stderr)) {
          throw new Error(`${operation} branch serialization failed: ${blocked.stderr}`);
        }
        console.log(`Concurrent ${operation} respects the report/cash-count branch lock (${Math.round(performance.now() - began)} ms including Docker).`);
      }
    } finally {
      branchHolder.stdin.end("rollback;\n");
      await branchDone;
    }

    // Cancellation can commit after approval reads the request but before its branch lock is acquired.
    const effectsBeforeCancellation = run(`copy (select jsonb_build_object(
      'settlements',(select count(*) from private.purchase_correction_settlements),
      'results',(select count(*) from private.purchase_correction_results))) to stdout;`).trim();
    const cancelHolder = spawn("docker", psql);
    let cancelOutput = "", cancelError = "";
    const cancelDone = new Promise((resolve, reject) => {
      cancelHolder.on("close", code => code === 0 ? resolve() : reject(new Error(`Cancellation holder failed: ${cancelError}`)));
      cancelHolder.on("error", reject);
    });
    cancelHolder.stdout.on("data", data => { cancelOutput += data; });
    cancelHolder.stderr.on("data", data => { cancelError += data; });
    cancelHolder.stdin.write("begin;select private.lock_report_locations(array['a1320000-0000-4000-8000-000000000001'::uuid]);select 'CANCEL_LOCK_READY';\n");
    const cancelDeadline = Date.now() + 5000;
    while (!cancelOutput.includes("CANCEL_LOCK_READY")) {
      if (Date.now() > cancelDeadline) throw new Error("Cancellation lock barrier timed out");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const waitingApproval = spawn("docker", psql);
    let approvalError = "";
    waitingApproval.stderr.on("data", data => { approvalError += data; });
    const waitingDone = new Promise((resolve, reject) => {
      waitingApproval.on("close", resolve); waitingApproval.on("error", reject);
    });
    waitingApproval.stdin.end(`\\set VERBOSITY verbose
      begin;set local statement_timeout='5s';set local lock_timeout='4s';
      set local application_name='purchase_cancelled_approval';
      select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
      select public.approve_rubber_bill_approval_request(id) from public.rubber_bill_approval_requests
      where client_temp_id='locked-rubber' and request_status='pending';rollback;`);
    try {
      const waitDeadline = Date.now() + 3000;
      while (run("copy (select count(*) from pg_stat_activity where application_name='purchase_cancelled_approval' and wait_event_type='Lock') to stdout;").trim() !== "1") {
        if (Date.now() > waitDeadline) throw new Error("Approval did not reach its branch lock before cancellation");
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      cancelHolder.stdin.end(`select set_config('request.jwt.claim.sub','a1320000-0000-4000-8000-000000000002',true);
        select public.delete_rubber_bill_approval_request(id) from public.rubber_bill_approval_requests
        where client_temp_id='locked-rubber' and request_status='pending';commit;`);
      await cancelDone;
    } catch (error) {
      cancelHolder.stdin.end("rollback;\n");
      await cancelDone;
      await waitingDone;
      throw error;
    }
    const approvalExit = await waitingDone;
    if (approvalExit === 0 || !/P0001:/.test(approvalError) || /23502:|deadlock detected/.test(approvalError)) {
      throw new Error(`Cancelled approval must return a business rejection: ${approvalError}`);
    }
    const effectsAfterCancellation = run(`copy (select jsonb_build_object(
      'settlements',(select count(*) from private.purchase_correction_settlements),
      'results',(select count(*) from private.purchase_correction_results))) to stdout;`).trim();
    if (effectsBeforeCancellation !== effectsAfterCancellation) throw new Error("Cancelled approval created financial effects");
    console.log("Concurrent cancellation retires its request; waiting approval returns a business rejection without settlement or constraint failure.");
  }
} finally {
  if (!process.argv.includes("--keep")) {
    if (!/^lanflow_locked_purchase_[a-f0-9]{32}$/.test(database)) throw new Error("Unsafe verification database name");
    execFileSync("docker", ["exec", container, "dropdb", "-U", "supabase_admin", "--force", database]);
  }
}
