import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, openSync, closeSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';
import { expect } from '@playwright/test';

export class PwaVersionServer {
  private child?: ChildProcess;
  readonly origin = 'http://127.0.0.1:3001';

  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
    child.kill();
    await exited;
    this.child = undefined;
  }

  async serve(directory: string, label: string) {
    await this.stop();
    // Never adopt another test's server or kill an unrelated process on this port.
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject);
      probe.listen(3001, '127.0.0.1', () => probe.close(() => resolve()));
    });
    const buildId = readFileSync(path.join(directory, '.next/BUILD_ID'), 'utf8').trim();
    const workerHash = createHash('sha256').update(readFileSync(path.join(directory, 'public/sw.js'))).digest('hex');
    const manifest = JSON.parse(readFileSync(path.join(directory, 'public/offline-assets.json'), 'utf8'));
    expect(manifest.buildId).toBe(buildId);
    mkdirSync('output/pwa-upgrade', { recursive: true });
    const log = openSync(`output/pwa-upgrade/server-${label}.log`, 'a');
    this.child = spawn(process.execPath, [path.join(directory, 'node_modules/next/dist/bin/next'), 'start', '-p', '3001'], {
      cwd: directory, env: process.env, windowsHide: true, stdio: ['ignore', log, log],
    });
    closeSync(log);
    await expect.poll(async () => {
      if (this.child?.exitCode !== null) throw new Error(`Server ${label} exited; inspect output/pwa-upgrade`);
      try {
        const response = await fetch(`${this.origin}/offline-assets.json`, { signal: AbortSignal.timeout(2000) });
        return response.ok ? (await response.json()).buildId : null;
      } catch { return null; }
    }, { timeout: 30000, message: `Serving ${label} manifest` }).toBe(buildId);
    const served = await fetch(`${this.origin}/sw.js`).then(r => r.arrayBuffer());
    expect(createHash('sha256').update(Buffer.from(served)).digest('hex')).toBe(workerHash);
    return { label, buildId, workerHash, manifest };
  }
}
