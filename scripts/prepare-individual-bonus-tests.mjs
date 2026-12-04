import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Only this disposable project is managed. Never reset/seed the ordinary Local.
const root = process.cwd();
const purchase = process.argv.includes('--purchase-products');
const retention = process.argv.includes('--rex-retention');
assert.ok(!(purchase && retention), 'Choose one disposable test stack');
const target = path.join(tmpdir(), retention ? 'lanflow-rex-retention-integration' : purchase ? 'lanflow-purchase-product-integration' : 'lanflow-individual-bonus-integration');
const id = retention ? 'lanflow-rex-retention-test' : purchase ? 'lanflow-purchase-product-test' : 'lanflow-individual-bonus-test';
const container = `supabase_db_${id}`;
const logs = path.join(root, 'output', retention ? 'retention-plan-20261204' : purchase ? 'cassava-implementation' : 'individual-bonus');
mkdirSync(path.join(target, 'supabase', 'migrations'), { recursive: true });
mkdirSync(logs, { recursive: true });
let config = readFileSync('supabase/config.toml', 'utf8')
  .replace(/^project_id = .*$/m, `project_id = "${id}"`)
  .replace(/\b5542([0-9])\b/g, (_, n) => String((retention ? 55730 : purchase ? 55630 : 55530) + Number(n)))
  .replace(/(\[db.seed\][\s\S]*?enabled = )true/, '$1false');
assert.ok(config.includes(`project_id = "${id}"`));
writeFileSync(path.join(target, 'supabase', 'config.toml'), config);
for (const name of readdirSync('supabase/migrations').filter(n => n.endsWith('.sql'))) {
  copyFileSync(path.join(root, 'supabase', 'migrations', name), path.join(target, 'supabase', 'migrations', name));
}
function cli(args, label) {
  const fixed = ['--yes', 'supabase@2.118.0', ...args, '--workdir', target];
  const result = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npx.cmd ' + fixed.map(a => `"${a}"`).join(' ')], { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, maxBuffer: 16 * 1024 * 1024 })
    : spawnSync('npx', fixed, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  // start/status print local credentials; keep those stdout values out of logs.
  writeFileSync(path.join(logs, `prepare-${label}.log`), (['start', 'status'].includes(label) ? '' : result.stdout ?? '') + (result.stderr ?? ''));
  assert.equal(result.status, 0, `Dedicated ${label} failed; inspect ignored prepare log`);
  return result.stdout;
}
cli(['start', '--exclude', 'studio,postgres-meta,realtime,storage-api,imgproxy,inbucket,edge-runtime,logflare,vector,supavisor'], 'start');
cli(['db', 'push', '--local', '--yes'], 'migrations');
const status = JSON.parse(cli(['status', '--output', 'json'], 'status'));
assert.equal(status.API_URL, retention ? 'http://127.0.0.1:55731' : purchase ? 'http://127.0.0.1:55631' : 'http://127.0.0.1:55531');
assert.ok(status.ANON_KEY && status.SERVICE_ROLE_KEY);
writeFileSync(path.join(target, 'status.json'), JSON.stringify(status), { mode: 0o600 });
const sql = spawnSync('docker', ['exec', '-i', container, 'psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'supabase_admin', '-d', 'postgres'], {
  encoding: 'utf8', windowsHide: true,
  input: `insert into auth.users(id,aud,role,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    select p.id,'authenticated','authenticated',now(),now(),'{}','{}' from public.profiles p
    where p.role='super_admin' and not exists(select 1 from auth.users u where u.id=p.id);
    update cron.job set active=(jobname in('rubber-central-queue','lanflow-scheduler-history-retention'));
    select to_regprocedure('public.confirm_individual_bonus(uuid,jsonb,text)') is not null
      and to_regclass('public.rubber_bills_individual_bonus_date') is not null;`,
});
assert.equal(sql.status, 0, 'Dedicated SQL preparation failed');
assert.equal(sql.stdout.trim(), 't');
console.log(`Dedicated ${retention ? 'REX retention' : purchase ? 'purchase-product' : 'individual-bonus'} test stack ready; credentials remain in the temporary status file.`);
