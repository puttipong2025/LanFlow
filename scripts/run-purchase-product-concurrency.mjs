import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Legacy race suites include maintenance workers. Execute copies against the disposable full stack only.
const root = process.cwd();
const container = 'supabase_db_lanflow-purchase-product-test';
const sandbox = path.join(root, 'output/cassava-implementation/race-sandbox');
assert.equal(JSON.parse(execFileSync('docker', ['inspect', container], { encoding: 'utf8', windowsHide: true }))[0].Name, '/' + container);
mkdirSync(sandbox, { recursive: true });
cpSync(path.join(root, 'tests'), path.join(sandbox, 'tests'), { recursive: true });
function retarget(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) retarget(filename);
    else if (entry.name.endsWith('concurrency.spec.ts')) {
      const source = readFileSync(filename, 'utf8')
        .replaceAll('supabase_db_webapp', container)
        .replaceAll('(webapp|', '(lanflow-purchase-product-test|')
        .replaceAll('port: 55422', 'port: 55632');
      assert.ok(!source.includes('supabase_db_webapp') && !source.includes('55422'), 'Ordinary Local target remains: ' + filename);
      writeFileSync(filename, source);
    }
  }
}
retarget(path.join(sandbox, 'tests'));
writeFileSync(path.join(sandbox, 'playwright.config.ts'), readFileSync(path.join(root, 'playwright.database.config.ts')));
if (!existsSync(path.join(sandbox, 'src'))) symlinkSync(path.join(root, 'src'), path.join(sandbox, 'src'), process.platform === 'win32' ? 'junction' : 'dir');
if (process.argv.includes('--seed')) {
  const sqlArgs = ['exec', '-i', container, 'psql', '-X', '-q', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
  execFileSync('docker', sqlArgs, { input: readFileSync(path.join(root, 'supabase/seed.sql')), windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  execFileSync('docker', sqlArgs, { windowsHide: true, input: `insert into auth.users(id,aud,role,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    select p.id,'authenticated','authenticated',now(),now(),'{}','{}' from public.profiles p where p.role='super_admin'
    and not exists(select 1 from auth.users u where u.id=p.id);` });
}
const result = spawnSync(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test',
  '--config=' + path.join(sandbox, 'playwright.config.ts'), '--output=' + path.join(root, 'output/cassava-implementation/isolated-legacy-race-artifacts')], {
  cwd: root, windowsHide: true, stdio: 'inherit', env: { ...process.env, LANFLOW_DATABASE_TEST_CONTAINER: container, LANFLOW_RUBBER_TEST_CONTAINER: container },
});
process.exitCode = result.status ?? 1;
