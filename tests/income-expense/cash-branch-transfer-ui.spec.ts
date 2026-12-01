import { expect, test } from "@playwright/test";
import {
  confirmCurrentBranchIfRequired,
  selectAppLocation,
  selectedAppLocationId,
  selectFirstAccessibleOption,
} from "../helpers/select-app-location";
import { createTransferLocationFixture } from "../helpers/transfer-location-fixture";

test.use({ storageState: "playwright/.auth/super_admin.json" });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
      const state = window as typeof window & { cashPdfName?: string };
      state.cashPdfName = data.files?.[0]?.name;
    } });
  });
  await page.addLocatorHandler(page.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true }), async (dialog) => {
    await dialog.getByRole("button", { name: "รับทราบ", exact: true }).click();
  });
});
const transferLocation = createTransferLocationFixture("สาขา cash UI");

async function setOnline(page: import("@playwright/test").Page, online: boolean) {
  await page.context().setOffline(!online);
  await page.evaluate((eventName) => window.dispatchEvent(new Event(eventName)), online ? "online" : "offline");
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(online);
  if (online) await page.waitForTimeout(250);
}

async function openIncomeExpense(page: import("@playwright/test").Page) {
  await page.goto("/");
  const incomeExpenseTab = page.locator('button:has-text("รับ-จ่าย")');
  const phoneInput = page.locator('input[type="tel"]');
  await page.locator('button:has-text("รับ-จ่าย"), input[type="tel"]').first()
    .waitFor({ state: "visible", timeout: 30_000 });
  if (await phoneInput.isVisible()) {
    await page.fill('input[type="tel"]', process.env.TEST_PHONE || "0800000000");
    await page.fill('input[type="password"]', process.env.TEST_PASSWORD || "password123");
    await page.click('button:has-text("เข้าสู่ระบบ")');
  }
  await expect(incomeExpenseTab).toBeVisible({ timeout: 30_000 });
  await incomeExpenseTab.click();
  await expect(page.locator('button:has-text("โยกเงินไปสาขาอื่น")')).toBeVisible({ timeout: 10000 });
}

async function fillCashCounts(modal: import("@playwright/test").Locator, banknote20: string) {
  for (const input of await modal.locator("input").all()) await input.fill("0");
  await modal.getByLabel("แบงค์ 20").fill(banknote20);
}

test.describe.serial("Cash branch transfer UI @cash-transfer-ui", () => {
  test.beforeAll(() => transferLocation.setup());
  test.afterAll(() => transferLocation.cleanup());

  test("coalesces two same-tick create clicks and reuses the draft identity on retry", async ({ page }) => {
    await setOnline(page, true);
    await openIncomeExpense(page);
    await page.click('button:has-text("โยกเงินไปสาขาอื่น")');
    await confirmCurrentBranchIfRequired(page);
    const modal = page.locator(".fixed.inset-0").last();
    await selectFirstAccessibleOption(page, modal.getByLabel("สาขาปลายทาง"));
    await fillCashCounts(modal, "1");

    const payloads: unknown[] = [];
    await page.route("**/api/lanflow/cash-branch-transfers", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      payloads.push(route.request().postDataJSON());
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (payloads.length === 1) {
        await route.fulfill({ status: 500, json: { error: "จำลองการขาดการตอบกลับ" } });
        return;
      }
      await route.fulfill({ json: { id: crypto.randomUUID(), status: "synced" } });
    });

    const save = modal.getByRole("button", { name: "บันทึกรายการ" });
    await save.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect.poll(() => payloads.length).toBe(1);
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(() => payloads.length).toBe(2);
    expect(payloads[1]).toMatchObject({
      clientTempId: (payloads[0] as { clientTempId: string }).clientTempId,
      idempotencyKey: (payloads[0] as { idempotencyKey: string }).idempotencyKey,
    });
  });

  test("system manager can toggle post-receipt delete approval", async ({ page }) => {
    await setOnline(page, true);
    await openIncomeExpense(page);
    await page.getByRole("button", { name: /ตั้งค่าและอนุมัติรับ-จ่าย/ }).click();
    const modal = page.locator(".fixed.inset-0").last();
    const toggle = modal.getByRole("checkbox", {
      name: /ขออนุมัติก่อนลบรายการโยกเงินที่ปลายทางรับแล้ว/,
    });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await modal.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(page.getByText("บันทึกการตั้งค่าอนุมัติแล้ว")).toBeVisible();
    await toggle.check();
    await modal.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(toggle).toBeChecked();
    await modal.getByLabel("ปิด", { exact: true }).click();
  });

  test("prefills and locks receive counts, unlocks a mismatch, exposes share PDF, and requests post-receipt deletion", async ({ page }) => {
    // This full create/receive/delete workflow also compiles several routes in dev.
    test.setTimeout(120_000);
    await setOnline(page, true);
    await openIncomeExpense(page);
    const sourceLocationId = await selectedAppLocationId(page);
    expect(sourceLocationId).toBeTruthy();
    await page.click('button:has-text("โยกเงินไปสาขาอื่น")');
    await confirmCurrentBranchIfRequired(page);
    const createModal = page.locator(".fixed.inset-0").last();
    await expect(createModal.getByText("โยกเงินไปสาขาอื่น (เงินสด)")).toBeVisible();
    await expect(createModal.getByText("โอนธนาคาร", { exact: true })).toHaveCount(0);

    const targetSelect = createModal.getByLabel("สาขาปลายทาง");
    const targetLocationId = await selectFirstAccessibleOption(page, targetSelect);
    await expect(createModal.locator("input")).toHaveCount(9);
    for (const input of await createModal.locator("input").all()) await expect(input).toHaveValue("0");
    await expect(createModal.locator("label", { hasText: "แบงค์ 20" })).toContainText("ใบ");
    await expect(createModal.locator("label", { hasText: "เหรียญ 5" })).toContainText("เหรียญ");
    await expect(createModal).not.toContainText("ฉบับ");
    const createBanknote1000Input = createModal.getByLabel("แบงค์ 1,000");
    await createBanknote1000Input.focus();
    await createBanknote1000Input.blur();
    await expect(createBanknote1000Input).toHaveValue("0");
    await fillCashCounts(createModal, "1");
    await createModal.getByLabel("แบงค์ 100", { exact: true }).fill("1");
    await createModal.getByLabel("เหรียญ 2", { exact: true }).fill("1");
    await createModal.getByLabel("เหรียญ 1", { exact: true }).fill("1");
    const marker = `cash-ui-${Date.now()}`;
    await createModal.locator('textarea[placeholder="หมายเหตุ (ไม่บังคับ)"]').fill(marker);
    const [createResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().includes("/api/lanflow/cash-branch-transfers") && response.request().method() === "POST"),
      createModal.locator('button:has-text("บันทึก")').click(),
    ]);
    expect(createResponse.ok()).toBeTruthy();
    await expect(page.getByText("บันทึกรายการเงินสด รอปลายทางรับเงิน")).toBeVisible();
    const transfer = await createResponse.json() as { id: string };
    expect(transfer.id).toBeTruthy();
    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & { cashPdfName?: string }).cashPdfName
    )).toContain(`CASH-${transfer.id.slice(0, 8).toUpperCase()}`);
    const displayNo = `CASH-${transfer.id.slice(0, 8)}`;
    const sourceRow = page.locator("table tbody tr", { hasText: displayNo });
    await expect(sourceRow).toBeVisible();
    const shareButton = sourceRow.locator('button[aria-label*="แชร์ PDF รายละเอียดเงินสด"]');
    const deleteButton = sourceRow.locator('button[aria-label="ลบรายการโยกเงิน"]');
    await expect(shareButton).toBeEnabled();
    await expect(shareButton).toHaveClass(/bg-actionSecondary/);
    await expect(deleteButton).toHaveClass(/bg-danger/);
    const openSourceButton = sourceRow.locator('button[aria-label="เปิดรายการต้นทาง"]');
    await expect(openSourceButton).toHaveClass(/shrink-0/);
    await openSourceButton.click();
    const pendingDetails = page.locator(".fixed.inset-0").last();
    await expect(pendingDetails.getByText("รอรับเงิน", { exact: true })).toBeVisible({ timeout: 15_000 });
    await setOnline(page, false);
    await expect(pendingDetails.locator('button:has-text("แก้ไขก่อนตรวจรับ")')).toBeDisabled();
    await expect(pendingDetails.locator('button:has-text("ลบถาวร")')).toHaveCount(0);
    await pendingDetails.locator('button:has-text("ปิด")').last().click();
    await expect(page.locator('button:has-text("โยกเงินใช้ได้เมื่อออนไลน์")')).toBeDisabled();

    await setOnline(page, true);
    await selectAppLocation(page, targetLocationId!);
    await expect(page.locator('button:has-text("รอรับเงิน")')).toBeVisible({ timeout: 10000 });
    await page.locator(`button[data-transfer-id="${transfer.id}"]`).click();
    const receiptModal = page.locator(".fixed.inset-0").last();
    await expect(receiptModal.locator("input")).toHaveCount(9);
    for (const input of await receiptModal.locator("input").all()) await expect(input).toHaveAttribute("readonly", "");
    const banknote1000Input = receiptModal.getByLabel("แบงค์ 1,000");
    await expect(banknote1000Input).toHaveValue("0");
    await expect(receiptModal.getByLabel("แบงค์ 20", { exact: true })).toHaveValue("1");
    await expect(receiptModal.getByRole("button", { name: "ยืนยันรับเงิน" })).toBeEnabled();
    const unlockButton = receiptModal.getByRole("button", { name: "ยอดรับไม่ตรง" });
    await expect(unlockButton).toHaveAttribute("aria-expanded", "false");
    await unlockButton.click();
    const unlockedButton = receiptModal.getByRole("button", { name: "แก้ไขยอดรับแล้ว" });
    await expect(unlockedButton).toHaveAttribute("aria-expanded", "true");
    await expect(unlockedButton).toBeDisabled();
    await expect(banknote1000Input).toBeFocused();
    for (const input of await receiptModal.locator("input").all()) await expect(input).not.toHaveAttribute("readonly", "");
    await fillCashCounts(receiptModal, "0");
    const banknote20Row = receiptModal.locator("tbody tr", { hasText: "แบงค์ 20" });
    await expect(banknote20Row).toContainText("-1");
    await expect(receiptModal.getByText("ผลต่างรวม:")).toContainText("-฿123");
    await setOnline(page, false);
    await expect(receiptModal.locator('button:has-text("ยืนยันรับเงิน")')).toBeDisabled();

    await setOnline(page, true);
    const receiptButton = receiptModal.locator('button:has-text("ยืนยันรับเงิน")');
    await expect(receiptButton).toBeEnabled();
    await expect(receiptButton).toHaveClass(/bg-commit/);
    const [receiptResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().includes("/receive") && response.request().method() === "POST"),
      receiptButton.click(),
    ]);
    expect(receiptResponse.ok()).toBeTruthy();
    await expect(page.getByText("ยืนยันรับเงินและบันทึกผลต่างแล้ว")).toBeVisible();
    const receivedRow = page.locator("table tbody tr", { hasText: displayNo });
    await expect(receivedRow).toContainText("รับเงินแล้ว");
    await expect(receivedRow).toContainText("ผลต่าง");
    await receivedRow.locator('button[aria-label="เปิดรายการต้นทาง"]').click();
    const receivedDetails = page.locator(".fixed.inset-0").last();
    await expect(receivedDetails.getByText(/รับเงินแล้ว · ผลต่าง/)).toBeVisible();
    await expect(receivedDetails.locator('button:has-text("ยอมรับผลต่าง")')).toHaveCount(0);
    await expect(receivedDetails.locator('button:has-text("ลบถาวร")')).toHaveCount(0);
    await receivedDetails.locator('button:has-text("ปิด")').last().click();

    await selectAppLocation(page, sourceLocationId!);
    const sourceReceivedRow = page.locator("table tbody tr", { hasText: displayNo });
    await expect(sourceReceivedRow).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    const [deleteResponse] = await Promise.all([
      page.waitForResponse((response) =>
          response.url().includes(`/cash-branch-transfers/${transfer.id}`)
        && response.request().method() === "DELETE"
      ),
      sourceReceivedRow.locator('button[aria-label="ลบรายการโยกเงิน"]').click(),
    ]);
    expect(deleteResponse.ok()).toBeTruthy();
    await expect(page.getByText("ส่งคำขอลบไปที่ ตั้งค่าและอนุมัติรับ-จ่าย แล้ว")).toBeVisible();
    await page.getByRole("button", { name: /ตั้งค่าและอนุมัติรับ-จ่าย/ }).click();
    const approvalModal = page.locator(".fixed.inset-0").last();
    const deleteRequestRow = approvalModal.locator("tbody tr", { hasText: displayNo });
    await expect(deleteRequestRow).toContainText("ลบถาวรรายการโยกเงิน");
    await expect(deleteRequestRow.locator("td").nth(5)).not.toHaveText("—");
    await expect(deleteRequestRow.locator("td").nth(6)).toHaveText("—");
    page.once("dialog", (dialog) => dialog.accept());
    const [decisionResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().includes("/cash-branch-transfers/delete-requests/")
        && response.url().endsWith("/decide") && response.request().method() === "POST"),
      deleteRequestRow.locator('button[title="อนุมัติการลบ"]').click(),
    ]);
    expect(decisionResponse.status()).toBe(200);
    expect(await decisionResponse.json()).toMatchObject({ status: "approved" });
    await expect(page.getByText("อนุมัติและลบรายการแล้ว")).toBeVisible({ timeout: 15_000 });
    await expect(deleteRequestRow.locator("td").nth(6)).not.toHaveText("—");
  });

  test("queue badge auto-refreshes while the destination module remains open", async ({ browser }) => {
    test.setTimeout(60000);
    const sourceContext = await browser.newContext({ storageState: "playwright/.auth/super_admin.json" });
    const targetContext = await browser.newContext({ storageState: "playwright/.auth/super_admin.json" });
    try {
      const sourcePage = await sourceContext.newPage();
      const targetPage = await targetContext.newPage();
      await targetPage.clock.install();
      for (const candidate of [sourcePage, targetPage]) {
        await candidate.addLocatorHandler(candidate.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true }), async (dialog) => {
          await dialog.getByRole("button", { name: "รับทราบ", exact: true }).click();
        });
      }
      await openIncomeExpense(sourcePage);
      await openIncomeExpense(targetPage);

      await sourcePage.click('button:has-text("โยกเงินไปสาขาอื่น")');
      await confirmCurrentBranchIfRequired(sourcePage);
      const createModal = sourcePage.locator(".fixed.inset-0").last();
      const targetSelect = createModal.getByLabel("สาขาปลายทาง");
      const targetLocationId = await selectFirstAccessibleOption(sourcePage, targetSelect);
      await selectAppLocation(targetPage, targetLocationId);
      const marker = `cash-refresh-${Date.now()}`;
      await createModal.locator('textarea[placeholder="หมายเหตุ (ไม่บังคับ)"]').fill(marker);
      await fillCashCounts(createModal, "0");
      await createModal.getByLabel("แบงค์ 500", { exact: true }).fill("1");
      await createModal.getByLabel("แบงค์ 100", { exact: true }).fill("2");
      await createModal.getByLabel("แบงค์ 50", { exact: true }).fill("1");
      await createModal.getByLabel("แบงค์ 20", { exact: true }).fill("1");
      await createModal.getByLabel("เหรียญ 5", { exact: true }).fill("1");
      await createModal.getByLabel("เหรียญ 2", { exact: true }).fill("1");
      const [createResponse] = await Promise.all([
        sourcePage.waitForResponse((response) => response.url().includes("/api/lanflow/cash-branch-transfers") && response.request().method() === "POST"),
        createModal.locator('button:has-text("บันทึก")').click(),
      ]);
      expect(createResponse.ok()).toBeTruthy();
      const transfer = await createResponse.json() as { id: string };
      // The amount can preexist in fixture data, so prove polling by the newly-created server id.
      await targetPage.clock.runFor(61_000);
      await expect(targetPage.locator(`button[data-transfer-id="${transfer.id}"]`)).toBeVisible({ timeout: 20000 });
      const deleted = await targetContext.request.delete(`/api/lanflow/cash-branch-transfers/${transfer.id}`);
      const result = await deleted.json() as { status: string; requestId?: string };
      if (result.requestId) {
        await targetContext.request.post(
          `/api/lanflow/cash-branch-transfers/delete-requests/${result.requestId}/decide`,
          { data: { decision: "approved" } },
        );
      }
    } finally {
      await sourceContext.close();
      await targetContext.close();
    }
  });
});
