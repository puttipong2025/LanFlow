const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const target = 'supabase_db_lanflow-purchase-product-test';
const database = `currency_verify_${crypto.randomUUID().replaceAll('-', '')}`;
const output = path.resolve('tmp/kip/migration-verification'); fs.mkdirSync(output, { recursive: true });
function run(args, input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8', windowsHide: true, maxBuffer: 48 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || `Command failed ${args.slice(0, 3).join(' ')}`);
  return result.stdout;
}
const sql = input => run(['exec', '-i', target, 'psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'supabase_admin', '-d', database], input);
async function main() {
  run(['exec', target, 'createdb', '-U', 'postgres', database]);
  try {
    // Read schema only from the main Local. Every write targets the new disposable DB.
    const schema = run(['exec', 'supabase_db_webapp', 'pg_dump', '-U', 'postgres', '-d', 'postgres', '--schema-only',
      '--exclude-extension=pg_cron', '--exclude-extension=pg_net', '--exclude-schema=cron', '--exclude-schema=net']);
    sql(schema);
    const migrations = fs.readdirSync('supabase/migrations').filter(name => /^20261204\d{6}_currency_.*\.sql$/.test(name)).sort();
    for (const name of migrations) {
      sql(`set role postgres;begin;\n${fs.readFileSync(path.join('supabase/migrations', name), 'utf8')}\ncommit;reset role;`);
      console.log(`Applied ${name}`);
    }
    sql(`insert into public.rubber_bill_approval_settings(id,product_type,product_ready,central_price,configured_price,max_price_allowance)
      values(true,'rubber',true,10,10,0),(true,'cassava',true,10,10,0),(true,'dried_cassava',true,10,10,0);
      insert into public.dashboard_refresh_settings(id) values(true) on conflict do nothing;
      insert into auth.users(id,aud,role,phone,phone_confirmed_at) values('74900000-0000-4000-8000-000000000001','authenticated','authenticated','+66897490001',now());
      insert into public.profiles(id,name,phone,role,is_active) values('74900000-0000-4000-8000-000000000001','Currency verification Super Admin','0897490001','super_admin',true)
       on conflict(id) do update set role='super_admin',is_active=true;`);
    let assertions = 0;
    for (const name of ['currency_payment_test.sql', 'currency_source_workflows_test.sql', 'currency_edge_cases_test.sql', 'currency_exchange_workflows_test.sql',
      'income_expense_sync_guard_test.sql', 'income_expense_background_test.sql', 'income_expense_operational_feed_volatility_test.sql',
      'cash_count_four_accounts_test.sql', 'cash_count_independent_test.sql', 'cash_count_overdue_lock_test.sql']) {
      const result = sql(fs.readFileSync(path.join('supabase/tests', name), 'utf8'));
      fs.writeFileSync(path.join(output, name + '.log'), result);
      if (/not ok|Looks like you failed/.test(result)) throw new Error(`Assertions failed in ${name}`);
      assertions += (result.match(/^ok /gm) || []).length;
      console.log(`Passed ${name}`);
    }
    const snapshot = run(['exec', target, 'pg_dump', '-U', 'postgres', '-d', database, '--schema-only', '--schema=public', '--schema=private', '--quote-all-identifiers']);
    fs.writeFileSync(path.join(output, 'currency-schema.sql'), snapshot);
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ migrations, assertions, mainLocalWritten: false, cloudWritten: false }, null, 2));
    console.log(JSON.stringify({ migrations: migrations.length, assertions, mainLocalWritten: false, cloudWritten: false }));
  } finally {
    if (!/^currency_verify_[a-f0-9]{32}$/.test(database)) throw new Error('Unexpected disposable database');
    run(['exec', target, 'dropdb', '-U', 'postgres', database]);
  }
}
main().catch(error => { console.error(error); process.exit(1); });
