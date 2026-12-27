import { expect, type Page } from '@playwright/test';
import { confirmCurrentBranchIfRequired, selectedAppLocationId } from './select-app-location';
import type { SyncEvent } from '../../src/lib/idb-queue';

export async function waitForRubberPolicy(page: Page) {
  const locationId = await selectedAppLocationId(page);
  await expect.poll(() => page.evaluate(id => Boolean(localStorage.getItem(`lanflow:rubber-bill-approval-settings:v4:${id}`)), locationId), {
    timeout: 15000, message: 'Warm the branch approval policy before going offline',
  }).toBe(true);
}

export async function readPwaQueue(page: Page): Promise<SyncEvent[]> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('lanflow_sync_db');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const all = db.transaction('sync_queue').objectStore('sync_queue').getAll();
      all.onsuccess = () => { db.close(); resolve(all.result); };
      all.onerror = () => { db.close(); reject(all.error); };
    };
  }));
}

export async function createOfflineRubberBill(page: Page, marker: string) {
  await page.getByRole('button', { name: 'เพิ่มบิลยาง', exact: true }).click();
  await confirmCurrentBranchIfRequired(page);
  await page.locator('input[placeholder*="ค้นหาชื่อ หรือ รหัสสมาชิก"]').fill(marker);
  await page.keyboard.press('Escape');
  const modal = page.getByRole('dialog', { name: 'บิลปกติ', exact: true });
  const inputs = modal.locator('table').first().locator('tbody tr').first().locator('input[type="number"]');
  await inputs.nth(0).fill('1000');
  await inputs.nth(1).fill('200');
  await inputs.nth(3).fill('20');
  await expect(modal.locator('input[name="customerName"]')).toHaveValue(marker);
  await modal.getByRole('button', { name: 'บันทึกบิล', exact: true }).click();
  await expect(modal).toBeHidden();
  await expect.poll(async () => (await readPwaQueue(page)).filter(e => e.payload?.customerName === marker).length).toBe(1);
  return (await readPwaQueue(page)).find(e => e.payload?.customerName === marker)!;
}
