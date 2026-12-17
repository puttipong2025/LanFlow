import { execFileSync, spawnSync } from 'node:child_process';
import { parse } from 'dotenv';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Fixed disposable project. Never forward a Cloud URL or print credentials.
const directory = join(tmpdir(), 'lanflow-queue-1217-local');
const cli = process.platform === 'win32' ? process.execPath : 'supabase';
const cliArgs = process.platform === 'win32'
  ? [join(process.env.APPDATA, 'npm', 'node_modules', 'supabase', 'dist', 'supabase.js')] : [];
const output = execFileSync(cli, [...cliArgs, 'status', '--workdir', directory, '-o', 'env'],
  { encoding: 'utf8', windowsHide: true, stdio: ['ignore','pipe','pipe'] });
const config = parse(output);
if (new URL(config.API_URL).hostname !== '127.0.0.1' || new URL(config.API_URL).port !== '57461') {
  throw new Error('Unexpected isolated API');
}
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: config.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: config.ANON_KEY, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: config.SERVICE_ROLE_KEY, RUBBER_QUEUE_DATABASE_URL: config.DB_URL,
  RUBBER_BENCHMARK_CONTAINER: 'supabase_db_lanflow-queue-1217-local',
  RUBBER_KEEP_QUEUE_SCHEDULE: '1', RUBBER_PERFORMANCE_PORT: '3300',
  RUBBER_PERFORMANCE_ROUNDS: process.env.RUBBER_PERFORMANCE_ROUNDS ?? '3',
  RUBBER_PERFORMANCE_OUTPUT: process.env.RUBBER_PERFORMANCE_OUTPUT ?? 'output/purchase-queue-1217-browser.json' };
const args = process.argv.slice(2);
const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test',
  '--config=playwright.rubber-performance.config.ts', ...args], { env, stdio: 'inherit', windowsHide: true });
process.exitCode = result.status ?? 1;
