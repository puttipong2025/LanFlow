const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const container = 'supabase_db_lanflow-purchase-product-test';
const args = ['exec', '-i', container, 'psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'supabase_admin', '-d', 'postgres'];
const sql = input => execFileSync('docker', args, { input, encoding: 'utf8', windowsHide: true }).trim();
const branch = crypto.randomUUID(), actor = crypto.randomUUID(), clientId = `currency-race-${crypto.randomUUID()}`;
const auth = `select set_config('request.jwt.claim.sub','${actor}',true);`;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function session(label) {
  const child = spawn('docker', args, { windowsHide: true }); let output = '', error = '';
  child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { error += data; });
  const done = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', code => resolve({ code, output, error })); });
  child.stdin.write(`begin;set statement_timeout='10s';set application_name='${label}';${auth}\n`);
  return { send: text => child.stdin.write(text + '\n'), end: text => child.stdin.end(text + '\n'), done,
    ready: async () => { for (let i = 0; i < 100; i++) { if (output.includes('READY')) return; if (error) throw new Error(error); await wait(25); } throw new Error('First transaction did not produce a receipt'); } };
}
function command(payload) { return `select public.sync_income_expense('${JSON.stringify(payload)}'::jsonb);`; }
async function pair(first, second) {
  const a = session('currency-race-first'), b = session('currency-race-second');
  a.send(command(first) + "select 'READY';"); await a.ready();
  b.end(command(second) + 'commit;');
  let blocked = false;
  for (let i = 0; i < 40; i++) {
    if (sql("select count(*) from pg_stat_activity where application_name='currency-race-second' and wait_event_type='Lock'") === '1') { blocked = true; break; }
    await wait(25);
  }
  a.end('commit;');
  const results = await Promise.all([a.done, b.done]);
  assert.ok(blocked, 'Second caller must wait for the first transaction');
  for (const result of results) assert.equal(result.code, 0, result.error);
  return results.flatMap(result => result.output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line)));
}
async function main() {
  sql(`insert into public.locations(id,name,code,is_active,show_kip_ui,kip_exchange_rate,kip_ui_revision) values('${branch}','Currency concurrency ${branch}','K${branch.slice(0,8)}',true,true,600,1);
    insert into public.profiles(id,phone,name,role,is_active) values('${actor}','08${String(Date.now()).slice(-8)}','Currency race actor','admin',true);
    insert into public.user_locations(user_id,location_id,is_primary) values('${actor}','${branch}',true);
    insert into private.kip_rate_history(location_id,revision,rate,actor_id) values('${branch}',1,600,'${actor}');
    insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
    update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;
    update public.income_expense_approval_keywords set is_active=false;`);
  const now = new Date().toISOString();
  const payload = { operation: 'create', expectedRevisionNo: 0, clientTempId: clientId, idempotencyKey: `create:${clientId}:0`, locationId: branch,
    recordStatus: 'active', localBillNo: 'LOCAL-CURRENCY-RACE', txDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date()),
    type: 'income', title: 'Currency concurrency fixture', cost: 1000.42, billOption: 'รายรับ', clientRecordedAt: now, clientCreatedAt: now,
    currencyPayment: { kind: 'direct', mode: 'kip', rate: 600, rateRevision: 1, baht: 0, kip: 600250, kipBeforeRounding: 600250, roundingDifference: 0 } };
  const created = await pair(payload, payload);
  assert.deepEqual(created.map(row => row.status), ['synced', 'synced']);
  assert.equal(sql(`select count(*) from public.income_expense where client_temp_id='${clientId}'`), '1');
  const changed = { ...payload, currencyPayment: { ...payload.currencyPayment, rate: 635 } };
  assert.equal(JSON.parse(sql(`begin;${auth}${command(changed)}rollback;`).split('\n').find(line => line.startsWith('{'))).status, 'conflict');
  const update = (kip, cost, suffix) => ({ ...payload, operation: 'update', expectedRevisionNo: 1, idempotencyKey: `update:${clientId}:${suffix}`, cost,
    currencyPayment: { ...payload.currencyPayment, kip, kipBeforeRounding: kip } });
  const updated = await pair(update(1200500, 2000.83, 'a'), update(1800250, 3000.42, 'b'));
  assert.equal(updated.filter(row => row.status === 'synced').length, 1);
  assert.equal(updated.filter(row => row.status === 'conflict').length, 1);
  assert.equal(sql(`select revision_no||':'||(currency_payment->>'kip') from public.income_expense where client_temp_id='${clientId}'`), '2:1200500');
  console.log(JSON.stringify({ exactReplay: 'passed', changedPayloadReplay: 'passed', competingRevision: 'passed', sourceRows: 1, finalRevision: 2, target: container }));
}
main().catch(error => { console.error(error); process.exit(1); });
