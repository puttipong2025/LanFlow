import { test, expect, Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { bangkokDateString } from '../src/lib/bangkok-date';
import { waitForBillIssuer } from './helpers/wait-bill-issuer';
import { confirmCurrentBranchIfRequired } from './helpers/select-app-location';
import { installThresholdAlertHandler } from './helpers/dismiss-threshold-alert';

async function readQueue(page: Page): Promise<any[]> {
  await page.waitForLoadState('domcontentloaded');
  return page.evaluate(() => {
    return new Promise<any[]>((resolve, reject) => {
      const req = indexedDB.open('lanflow_sync_db');
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => {
        req.transaction?.abort();
        resolve([]);
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('sync_queue')) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction('sync_queue', 'readonly');
        const store = tx.objectStore('sync_queue');
        const all = store.getAll();
        all.onsuccess = () => {
          db.close();
          resolve(all.result);
        };
        all.onerror = () => {
          db.close();
          reject(all.error);
        };
      };
    });
  });
}

const phone = process.env.TEST_PHONE || '0800000000';
const password = process.env.TEST_PASSWORD || 'password123';
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const approvalAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
let approvalSettingBeforeTest: any = null;
let approvalSettingExistedBeforeTest = false;
let approvalSettingLoaded = false;

async function cleanupIncomeExpense(page: Page, payload: any, clientTempId: string, revisionNo: number) {
  const cleanupRes = await page.request.post('/api/lanflow/income-expense', {
    data: {
      ...payload,
      operation: 'delete',
      recordStatus: 'deleted',
      expectedRevisionNo: revisionNo,
      idempotencyKey: `delete:${clientTempId}:${revisionNo}`,
    }
  });
  expect(cleanupRes.ok()).toBeTruthy();

  await expect.poll(async () => {
    const res = await page.request.fetch(
      `${supabaseUrl}/rest/v1/income_expense?client_temp_id=eq.${clientTempId}&select=record_status`,
      { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } }
    );
    const rows = await res.json();
    return rows[0]?.record_status;
  }, { timeout: 15000 }).toBe('deleted');
}

test.use({ baseURL: 'http://127.0.0.1:3001' });

test.describe('Income/Expense PWA Offline Reload', () => {
  test.afterEach(async ({ context }) => {
    await context.setOffline(false).catch(() => {});
    if (!approvalSettingLoaded) return;
    if (approvalSettingExistedBeforeTest) {
      const { error } = await approvalAdmin.from('income_expense_approval_settings').update({
        applies_to: approvalSettingBeforeTest.applies_to,
        approval_min_amount: approvalSettingBeforeTest.approval_min_amount,
        cash_transfer_delete_requires_approval: approvalSettingBeforeTest.cash_transfer_delete_requires_approval,
        non_current_date_requires_approval: approvalSettingBeforeTest.non_current_date_requires_approval,
      }).eq('id', true);
      expect(error).toBeNull();
    } else {
      expect((await approvalAdmin.from('income_expense_approval_settings').delete().eq('id', true)).error).toBeNull();
    }
    approvalSettingLoaded = false;
  });

  test.beforeEach(async ({ page }) => {
    await installThresholdAlertHandler(page);
    approvalSettingLoaded = false;
    const original = await approvalAdmin.from('income_expense_approval_settings').select('*').eq('id', true).maybeSingle();
    expect(original.error).toBeNull();
    approvalSettingLoaded = true;
    approvalSettingBeforeTest = original.data;
    approvalSettingExistedBeforeTest = Boolean(original.data);
    expect((await approvalAdmin.from('income_expense_approval_settings').upsert({
      id: true,
      applies_to: 'expense',
      approval_min_amount: null,
      cash_transfer_delete_requires_approval: original.data?.cash_transfer_delete_requires_approval ?? true,
      non_current_date_requires_approval: false,
    })).error).toBeNull();
    await page.goto('/');
    await page.evaluate(async () => {
      return new Promise<void>((resolve, reject) => {
        const req = indexedDB.deleteDatabase('lanflow_sync_db');
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
        req.onblocked = () => resolve();
      });
    });
  });

  test('keeps income/expense pending row visible after offline reload and syncs on reconnect', async ({ page, context }, info) => {
    test.setTimeout(120000);
    page.on('dialog', dialog => dialog.accept());

    await page.goto('/login');
    await page.fill('input[type="tel"]', phone);
    await page.fill('input[type="password"]', password);
    await page.click('button:has-text("เข้าสู่ระบบ")');
    await expect(page.getByRole('button', { name: 'ภาพรวม', exact: true })).toBeVisible({ timeout: 30000 });

    await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
    await expect(page.locator('button:has-text("เพิ่มรายรับ")')).toBeVisible({ timeout: 10000 });
    await waitForBillIssuer(page);

    await expect.poll(async () => {
      return page.evaluate(async () => !!navigator.serviceWorker?.controller);
    }, {
      message: 'Service worker not controlling the page yet',
      timeout: 10000,
    }).toBe(true);

    await context.setOffline(true);

    const marker = `PWA-IE-${Date.now()}`;
    await page.click('button:has-text("เพิ่มรายรับ")');
    await confirmCurrentBranchIfRequired(page);
    await expect(page.locator('h2:has-text("เพิ่ม/แก้ไข บิลเงินสด")')).toBeVisible();
    const modal = page.locator('.fixed.inset-0').last();
    await modal.locator('table tbody tr').first().locator('input').first().fill(marker);
    await modal.locator('table tbody tr').first().locator('input[type="number"]').first().fill('1700');
    await modal.locator('button:has-text("บันทึกบิล")').click();
    await expect(page.locator('h2:has-text("เพิ่ม/แก้ไข บิลเงินสด")')).toBeHidden({ timeout: 10000 });

    const row = page.locator('table tbody tr', { hasText: marker }).first();
    await expect(row).toBeVisible({ timeout: 10000 });
    await expect(row.locator('span:has-text("รอซิงก์")')).toBeVisible();

    const queueBeforeReload = await readQueue(page);
    const eventBeforeReload = queueBeforeReload.find(e => e.entity === 'income_expense' && e.payload?.title === marker);
    expect(eventBeforeReload).toBeDefined();
    expect(eventBeforeReload.operation).toBe('create');
    expect(eventBeforeReload.status).toBe('pending');
    expect(eventBeforeReload.payload.localBillNo).toMatch(/^I-\d{4,}-\d{6}-D\d+$/);
    expect(eventBeforeReload.payload.billNumbering.version).toBe(1);

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });

    await expect(page.getByRole('button', { name: 'ภาพรวม', exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
    await expect(page.locator('button:has-text("เพิ่มรายรับ")')).toBeVisible({ timeout: 10000 });

    const queueAfterReload = await readQueue(page);
    const eventAfterReload = queueAfterReload.find(e => e.id === eventBeforeReload.id);
    expect(eventAfterReload).toBeDefined();
    expect(eventAfterReload.status).toBe('pending');
    expect(eventAfterReload.payload.localBillNo).toBe(eventBeforeReload.payload.localBillNo);
    expect(eventAfterReload.payload.billNumbering).toEqual(eventBeforeReload.payload.billNumbering);

    const offlineReloadRow = page.locator('table tbody tr', { hasText: marker }).first();
    await expect(offlineReloadRow).toBeVisible({ timeout: 10000 });
    await expect(offlineReloadRow.locator('span:has-text("รอซิงก์")')).toBeVisible();

    await context.setOffline(false);
    await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
    const syncedRow = page.locator('table tbody tr', { hasText: marker }).first();
    await expect(syncedRow).toBeVisible({ timeout: 10000 });
    await expect(syncedRow.locator('span:has-text("ซิงก์แล้ว")')).toBeVisible({ timeout: 20000 });

    const queueAfterSync = await readQueue(page);
    expect(queueAfterSync.filter(e => e.id === eventBeforeReload.id && e.status === 'pending').length).toBe(0);

    const dbCheck = await page.request.fetch(
      `${supabaseUrl}/rest/v1/income_expense?client_temp_id=eq.${eventBeforeReload.id}&select=revision_no`,
      { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } }
    );
    const dbRows = await dbCheck.json();
    expect(dbRows.length).toBe(1);

    // A confirmed row survives a second offline reload after its outbox is gone.
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
    const historyRow = page.locator('table tbody tr', { hasText: marker }).first();
    await expect(historyRow).toBeVisible({ timeout: 15000 });
    const historyTable = historyRow.locator('xpath=ancestor::table');
    expect((await historyTable.getByRole('columnheader').allTextContents()).slice(0, 3)).toEqual(['จัดการ', 'Sync', 'เลขที่']);
    await expect(page.getByRole('status').filter({ hasText: 'สำเนาในเครื่อง' })).toBeVisible();
    const lockedActions = historyRow.getByRole('button', { name: 'รายการนี้ซิงก์แล้ว ต้องออนไลน์เพื่อแก้ไขหรือลบ', exact: true });
    await expect(lockedActions).toHaveCount(2);
    for (const action of await lockedActions.all()) await expect(action).toBeDisabled();
    await expect(lockedActions.first()).toHaveText('แก้');
    await expect(lockedActions.first().locator('svg')).toHaveCount(0);
    await expect(lockedActions.last()).toHaveText('');
    await expect(lockedActions.last().locator('svg')).toHaveCount(1);
    for (const pdfButton of await historyTable.getByRole('button', { name: /^แชร์ PDF/ }).all()) {
      await expect(pdfButton).toHaveText('PDF');
      await expect(pdfButton.locator('svg')).toHaveCount(0);
    }
    expect((await readQueue(page)).filter(event => event.id === eventBeforeReload.id)).toHaveLength(0);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: info.outputPath('income-expense-offline-history.png'), fullPage: true });
    await context.setOffline(false);
    await cleanupIncomeExpense(page, eventBeforeReload.payload, eventBeforeReload.id, dbRows[0].revision_no);
  });

  test('blocks a non-current date offline after this device loads the enabled checkbox', async ({ page, context }) => {
    test.setTimeout(120000);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const original = await admin.from('income_expense_approval_settings').select('*').eq('id', true).maybeSingle();
    expect(original.error).toBeNull();
    const marker = `PWA-DATE-GUARD-${Date.now()}`;
    const past = new Date(`${bangkokDateString()}T00:00:00.000Z`);
    past.setUTCDate(past.getUTCDate() - 1);

    try {
      expect((await admin.from('income_expense_approval_settings').upsert({
        id: true,
        non_current_date_requires_approval: true,
      })).error).toBeNull();

      await page.goto('/login');
      await page.fill('input[type="tel"]', phone);
      await page.fill('input[type="password"]', password);
      await page.click('button:has-text("เข้าสู่ระบบ")');
      await expect(page.getByRole('button', { name: 'ภาพรวม', exact: true })).toBeVisible({ timeout: 30000 });
      await page.getByRole('button', { name: 'รับ-จ่าย', exact: true }).click();
      await expect(page.locator('button:has-text("เพิ่มรายรับ")')).toBeVisible({ timeout: 10000 });
      await expect.poll(() => page.evaluate(() => {
        const value = localStorage.getItem('lanflow:income-expense-approval-settings:v1');
        return value ? JSON.parse(value).nonCurrentDateRequiresApproval : null;
      })).toBe(true);

      await context.setOffline(true);
      await page.click('button:has-text("เพิ่มรายรับ")');
      await confirmCurrentBranchIfRequired(page);
      const modal = page.locator('.fixed.inset-0').last();
      await modal.getByLabel('วันที่').fill(past.toISOString().slice(0, 10));
      await modal.locator('table tbody tr').first().locator('input').first().fill(marker);
      await modal.locator('table tbody tr').first().locator('input[type="number"]').first().fill('100');
      await modal.getByRole('button', { name: 'ส่งขออนุมัติ' }).click();

      await expect(page.getByText('รายการต่างจากวันปัจจุบัน ต้องออนไลน์เพื่อส่งคำขออนุมัติ')).toBeVisible();
      await expect(modal).toBeHidden();
      expect((await readQueue(page)).some((event) => event.payload?.title === marker)).toBe(false);
    } finally {
      await context.setOffline(false).catch(() => {});
      if (original.data) {
        expect((await admin.from('income_expense_approval_settings').update({
          applies_to: original.data.applies_to,
          approval_min_amount: original.data.approval_min_amount,
          cash_transfer_delete_requires_approval: original.data.cash_transfer_delete_requires_approval,
          non_current_date_requires_approval: original.data.non_current_date_requires_approval,
        }).eq('id', true)).error).toBeNull();
      } else {
        expect((await admin.from('income_expense_approval_settings').delete().eq('id', true)).error).toBeNull();
      }
    }
  });
});
