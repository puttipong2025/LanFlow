import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PwaVersionServer } from './support/pwa-version-server';
import { assertSafeIntegrationTarget } from './support/integration-target';
import { selectedAppLocationId } from './helpers/select-app-location';
import { installThresholdAlertHandler } from './helpers/dismiss-threshold-alert';
import { captureReceiptPdfs } from './helpers/capture-receipt-pdfs';
import { readPwaQueue as queue, createOfflineRubberBill, waitForRubberPolicy } from './helpers/pwa-offline-bills';
import type { SyncEvent } from '../src/lib/idb-queue';

const identity = (event: SyncEvent) => ({
  id: event.id, queueId: event.queueId, entity: event.entity, operation: event.operation,
  ownerUserId: event.ownerUserId, locationId: event.locationId, payload: event.payload,
});

test('A → B → A preserves real offline bills and syncs each exactly once', async () => {
  test.setTimeout(300000);
  assertSafeIntegrationTarget(process.env.NEXT_PUBLIC_SUPABASE_URL!);
  const baseline = process.env.PWA_BASELINE_DIR;
  if (!baseline) throw new Error('PWA_BASELINE_DIR must point to a separately built baseline with its own public assets');
  const service = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const setting = await service.from('rubber_bill_approval_settings').update({
    edit_window_minutes: 30, configured_price: null, non_current_date_requires_approval: false,
  }).eq('id', true);
  expect(setting.error).toBeNull();
  const server = new PwaVersionServer();
  mkdirSync('output/pwa-upgrade', { recursive: true });
  let context: BrowserContext | undefined;
  const evidence: unknown[] = [];
  const events: SyncEvent[] = [];
  try {
    const a = await server.serve(path.resolve(baseline), 'A');
    const b = await server.serve(process.cwd(), 'B-preflight');
    expect(b.buildId).not.toBe(a.buildId);
    expect(b.workerHash).not.toBe(a.workerHash);
    const restored = await server.serve(path.resolve(baseline), 'A-ready');
    expect(restored.workerHash).toBe(a.workerHash);
    // One persistent profile is retained for every version, including the rollback.
    const profile = mkdtempSync(path.resolve('output/pwa-upgrade/profile-'));
    const browserContext = await chromium.launchPersistentContext(profile, { headless: true, baseURL: server.origin });
    context = browserContext;
    evidence.push({ step: '21.1', origin: server.origin,
      versions: [a, b].map(v => ({ label: v.label, buildId: v.buildId, workerHash: v.workerHash, assets: v.manifest.assets.length })) });
    console.log('21.1 passed: independent A/B artifacts served on the same origin; A restored.');
    await captureReceiptPdfs(context);
    await context.addInitScript(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
        const method = init?.method || (input instanceof Request ? input.method : 'GET');
        const billPost = method === 'POST' && ['/api/lanflow/rubber-bills', '/api/lanflow/rubber-bills/queue'].includes(url.pathname);
        const preparation = method === 'GET' && url.pathname === '/api/lanflow/rubber-bills/command-context';
        if ((billPost || preparation)
          && localStorage.getItem('lanflow:test-hold-sync') === '1') {
          await new Promise<void>(resolve => window.addEventListener('lanflow:test-release-sync', () => resolve(), { once: true }));
        }
        return original(input, init);
      };
    });
    const page = context.pages()[0];
    await installThresholdAlertHandler(page);
    await page.goto('/login');
    await page.locator('input[type="tel"]').fill(process.env.TEST_PHONE || '0800000000');
    await page.locator('input[type="password"]').fill(process.env.TEST_PASSWORD || 'password123');
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
    await page.getByRole('button', { name: 'บิลยาง', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'พร้อมใช้งานออฟไลน์ 100%' })).toBeVisible({ timeout: 60000 });
    const owner = await page.evaluate(() => localStorage.getItem('lanflow:last-auth-user'));
    const locationId = await selectedAppLocationId(page);
    let previousWorker = context.serviceWorkers().find(w => w.url().endsWith('/sw.js'));
    expect(previousWorker).toBeTruthy();

    for (const [step, directory, label] of [
      ['21.2', process.cwd(), 'B'], ['21.3', path.resolve(baseline), 'A-rollback'],
    ]) {
      await test.step(step, async () => {
        await page.evaluate(() => localStorage.setItem('lanflow:test-hold-sync', '1'));
        await waitForRubberPolicy(page);
        await browserContext.setOffline(true);
        const original = await createOfflineRubberBill(page, `PWA-UPGRADE-${step}-${Date.now()}`);
        events.push(original);
        expect(original.ownerUserId).toBe(owner);
        expect(original.locationId).toBe(locationId);
        expect(original.status).toBe('pending');
        const rows = () => service.from('rubber_bills').select('id,client_temp_id,created_by_user_id,location_id,customer_name,record_status').eq('client_temp_id', original.id);
        expect((await rows()).data).toEqual([]);
        await browserContext.setOffline(false);
        const target = await server.serve(directory, label);
        if (step === '21.2') {
          expect(target.buildId).not.toBe(a.buildId);
          expect(target.workerHash).not.toBe(a.workerHash);
        } else {
          expect(target.buildId).toBe(a.buildId);
          expect(target.workerHash).toBe(a.workerHash);
        }
        await page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('No controllerchange during version switch')), 60000);
            navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
            registration.update().catch(reject);
          });
        });
        await expect.poll(() => browserContext.serviceWorkers().some(w => w.url().endsWith('/sw.js') && w !== previousWorker), { timeout: 15000 }).toBe(true);
        await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), { timeout: 15000 }).toBe('activated');
        previousWorker = browserContext.serviceWorkers().find(w => w.url().endsWith('/sw.js') && w !== previousWorker);
        await expect.poll(() => page.evaluate(async assets => {
          const names = (await caches.keys()).filter(k => k.startsWith('workbox-precache-'));
          const stores = await Promise.all(names.map(k => caches.open(k)));
          return (await Promise.all(assets.map(async ({ url, revision }: { url: string; revision: string }) => {
            const key = new URL(url, location.origin); key.searchParams.set('__WB_REVISION__', revision);
            return (await Promise.all(stores.map(c => c.match(key)))).some(Boolean);
          }))).every(Boolean);
        }, target.manifest.assets), { timeout: 30000 }).toBe(true);
        expect(identity((await queue(page)).find(e => e.id === original.id)!)).toEqual(identity(original));
        const navigation = await page.goto('/', { waitUntil: 'domcontentloaded' });
        expect(await navigation!.text()).toContain(target.buildId);
        await page.getByRole('button', { name: 'บิลยาง', exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: 'พร้อมใช้งานออฟไลน์ 100%' })).toBeVisible({ timeout: 60000 });
        expect(identity((await queue(page)).find(e => e.id === original.id)!)).toEqual(identity(original));
        expect((await rows()).data).toEqual([]);
        await page.evaluate(() => {
          localStorage.removeItem('lanflow:test-hold-sync');
          window.dispatchEvent(new Event('lanflow:test-release-sync'));
          window.dispatchEvent(new Event('online'));
        });
        await expect.poll(async () => (await rows()).data?.length, { timeout: 45000 }).toBe(1);
        const confirmed = await rows();
        expect(confirmed.error).toBeNull();
        expect(confirmed.data![0]).toMatchObject({ client_temp_id: original.id, created_by_user_id: owner, location_id: locationId, customer_name: original.payload.customerName });
        await expect.poll(async () => (await queue(page)).filter(e => e.id === original.id).length, { timeout: 30000 }).toBe(0);
        // Repeated reconnect/reload must not create another database row.
        await page.reload({ waitUntil: 'domcontentloaded' });
        expect((await rows()).data).toHaveLength(1);
        evidence.push({ step, buildId: target.buildId, workerHash: target.workerHash, controllerChanged: true, identityPreserved: true, event: identity(original), databaseRows: 1, remainingQueue: 0 });
        console.log(`${step} passed: activated worker, unchanged queue identity, one database row, empty matching outbox.`);
      });
    }
  } finally {
    writeFileSync('output/pwa-upgrade/evidence.json', JSON.stringify(evidence, null, 2));
    try {
      await context?.setOffline(false);
      await context?.close();
    } finally { await server.stop(); }
    // This integration guard permits only disposable local API targets.
    for (const event of events) await service.from('rubber_bills').delete().eq('client_temp_id', event.id);
  }
});
