import { test, expect, type Page } from '@playwright/test';
import { assertSafeIntegrationTarget } from './support/integration-target';
import type { SyncEvent } from '../src/lib/idb-queue';
import { readPwaQueue, createOfflineRubberBill, waitForRubberPolicy } from './helpers/pwa-offline-bills';
import { captureReceiptPdfs } from './helpers/capture-receipt-pdfs';
import { confirmCurrentBranchIfRequired } from './helpers/select-app-location';
import { installThresholdAlertHandler } from './helpers/dismiss-threshold-alert';
import { waitForBillIssuer } from './helpers/wait-bill-issuer';

const snapshot = (events: SyncEvent[]) => events.map(({ id, queueId, entity, ownerUserId, locationId, status, payload }) =>
  ({ id, queueId, entity, ownerUserId, locationId, status, payload }));

async function login(page: Page, phone: string) {
  await page.goto('/login');
  await page.locator('input[type="tel"]').fill(phone);
  await page.locator('input[type="password"]').fill(process.env.TEST_PASSWORD || 'password123');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'พร้อมใช้งานออฟไลน์ 100%' })).toBeVisible({ timeout: 60000 });
  return page.evaluate(() => localStorage.getItem('lanflow:last-auth-user')!);
}

test('a second account cannot display or submit the first account rubber and income outboxes', async ({ page, context }) => {
  test.setTimeout(120000);
  assertSafeIntegrationTarget(process.env.NEXT_PUBLIC_SUPABASE_URL!);
  await captureReceiptPdfs(context);
  await installThresholdAlertHandler(page);
  const errors: string[] = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  const owner = await login(page, process.env.TEST_PHONE || '0800000000');
  const marker = `PWA-ACCOUNT-${Date.now()}`;
  const install = ({ owner, marker }: { owner: string; marker: string }) => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      const method = init?.method || (input instanceof Request ? input.method : 'GET');
      if (method === 'POST' && url.pathname.startsWith('/api/lanflow/')
        && typeof init?.body === 'string' && init.body.includes(marker)) {
        const current = localStorage.getItem('lanflow:last-auth-user');
        if (current && current !== owner) {
          localStorage.setItem('pwa-test-cross-owner-attempts', String(Number(localStorage.getItem('pwa-test-cross-owner-attempts') || 0) + 1));
        } else if (current === owner) {
          const seen = new Set(JSON.parse(localStorage.getItem('pwa-test-owner-attempts') || '[]'));
          seen.add(url.pathname.includes('rubber-bills') ? 'rubber_bills' : 'income_expense');
          localStorage.setItem('pwa-test-owner-attempts', JSON.stringify([...seen].sort()));
        }
        return new Promise<Response>(() => {});
      }
      return original(input, init);
    };
  };
  await context.addInitScript(install, { owner, marker });
  await page.evaluate(install, { owner, marker });
  await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
  await waitForBillIssuer(page);
  await page.getByRole('button', { name: 'บิลยาง', exact: true }).click();
  await waitForRubberPolicy(page);
  await context.setOffline(true);
  await createOfflineRubberBill(page, marker);
  await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
  await page.getByRole('button', { name: 'เพิ่มรายรับ', exact: true }).click();
  await confirmCurrentBranchIfRequired(page);
  const modal = page.getByRole('dialog', { name: 'เพิ่ม/แก้ไข บิลเงินสด', exact: true });
  await modal.locator('table tbody tr').first().locator('input').first().fill(marker);
  await modal.locator('table tbody tr').first().locator('input[type="number"]').first().fill('1700');
  await modal.getByRole('button', { name: 'บันทึกบิล', exact: true }).click();
  await expect(modal).toBeHidden();
  const read = async () => (await readPwaQueue(page)).filter(e => e.payload?.customerName === marker || e.payload?.title === marker);
  const original = snapshot(await read());
  expect(original).toHaveLength(2);
  expect(original.map(e => e.entity).sort()).toEqual(['income_expense', 'rubber_bills']);
  expect(errors).toEqual([]);
  console.log('Account A created two real offline UI drafts.');
  try {
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('pwa-test-owner-attempts') || '[]')), {
      timeout: 15000, message: 'Both real commands must reach the held transport under their actual owner',
    }).toEqual(['income_expense', 'rubber_bills']);
    // Online preparation legitimately fills server context before the held POST.
    const beforeLogout = snapshot(await read());
    expect(beforeLogout.map(e => [e.id, e.queueId, e.entity, e.ownerUserId, e.locationId]))
      .toEqual(original.map(e => [e.id, e.queueId, e.entity, e.ownerUserId, e.locationId]));
    await page.getByRole('button', { name: 'เมนูบัญชี', exact: true }).click();
    await page.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click();
    await page.getByRole('heading', { name: 'ยืนยันออกจากระบบ?', exact: true }).waitFor();
    await page.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click();
    await expect(page).toHaveURL('/login');
    const otherOwner = await login(page, '0810000001');
    expect(otherOwner).not.toBe(owner);
    for (const module of ['บิลยาง', 'รับ-จ่าย']) {
      await page.getByRole('button', { name: module, exact: true }).click();
      await expect(page.getByText(marker, { exact: true })).toHaveCount(0);
    }
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(3000);
    expect(snapshot(await read())).toEqual(beforeLogout);
    expect(await page.evaluate(() => Number(localStorage.getItem('pwa-test-cross-owner-attempts') || 0))).toBe(0);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'ภาพรวม', exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('lanflow:last-auth-user'))).toBe(otherOwner);
    expect(snapshot(await read())).toEqual(beforeLogout);
    expect(errors).toEqual([]);
  } finally { await context.setOffline(false).catch(() => {}); }
});
