import { test, expect, type Page } from "@playwright/test";
import { buildGroupCommand, type BranchSettingsState } from "../src/lib/lanflow/branch-settings-groups";
const a = "f0250000-0000-4000-8000-000000000002", b = "f0250000-0000-4000-8000-000000000003";
const endpoint = "/api/lanflow/admin/branch-settings-groups";
const state = async (page: Page) => (await page.request.get("/__fixture/state")).json() as Promise<BranchSettingsState>;
async function draft(page: Page, names = ["ป่ากุงใหญ่", "ภูหล่น"]) {
  await page.getByRole("button", { name: "＋ สร้างกลุ่ม", exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const name of names) await dialog.getByRole("checkbox", { name, exact: true }).check();
  await expect(dialog.getByRole("combobox", { name: "สาขาต้นแบบ" })).toHaveCount(0);
  return dialog;
}
test.beforeEach(async ({ page, request }) => { await request.post("/__fixture/reset"); await page.goto("/"); await expect(page.getByRole("heading", { name: "ยังไม่จัดกลุ่ม", exact: true })).toBeVisible(); });
test("failed current reads cannot expose a writable settings draft", async ({ page }) => {
  let posts = 0;
  await page.route(`**${endpoint}`, route => {
    if (route.request().method() === "POST") { posts++; return route.continue(); }
    return route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Unavailable"}' });
  });
  await page.reload();
  await expect(page.getByRole("button", { name: "ลองโหลดอีกครั้ง" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "＋ สร้างกลุ่ม", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posts).toBe(0);
});
test("one ungrouped card persists settings with no members and seeds drafts without a template", async ({ page }) => {
  await expect(page.locator("article")).toHaveCount(1);
  for (const name of ["ป่ากุงใหญ่", "ภูหล่น", "ดงตาหวัง"]) await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  const initial = await state(page);
  expect(initial.ungrouped.settings).toMatchObject({ purchaseUi: { rubber: true, cassava: false, dried_cassava: false }, kipSettings: { visible: false, rate: 0 }, fscSettings: { enabled: false, mode: "legacy" } });
  let dialog = await draft(page, ["ป่ากุงใหญ่", "ภูหล่น", "ดงตาหวัง"]);
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click(); await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: /จัดการ UI เงินกีบและอัตรา ยังไม่จัดกลุ่ม/ }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "แสดง UI เงินกีบทั้งหมด" }).check();
  await dialog.getByRole("spinbutton", { name: "1 บาท = กี่กีบ" }).fill("650");
  await dialog.getByRole("button", { name: "ยืนยันบันทึก", exact: true }).click(); await expect(dialog).not.toBeVisible();
  const empty = await state(page);
  expect(empty.ungrouped.settings.kipSettings).toMatchObject({ visible: true, rate: 650 });
  expect(empty.locations.every(l => l.kipSettings.rate === 0)).toBe(true);
  await page.getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "ยืนยันลบกลุ่ม" }).click();
  await expect(page.getByRole("alertdialog")).not.toBeVisible();
  expect((await state(page)).locations.every(l => l.groupId === null && l.kipSettings.rate === 650)).toBe(true);
  dialog = await draft(page);
  await expect(dialog.getByRole("spinbutton", { name: "1 บาท = กี่กีบ" })).toHaveValue("650");
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await page.screenshot({ path: "output/branch-settings-plan/v2-ungrouped-real.png", fullPage: true });
});
test("create uses a single draft for all settings; cancel never writes the source", async ({ page }) => {
  const before = await state(page), dialog = await draft(page);
  await dialog.getByRole("checkbox", { name: "หัวมัน", exact: true }).uncheck();
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => localStorage.getItem("lanflow:branch-settings-command:f0250000-0000-4000-8000-000000000001"))).toBeNull();
});
test("uppercase request UUID acknowledges one committed command and supports receipt lookup", async ({ page }) => {
  const before = await state(page), source = before.locations.find(l => l.id === a)!;
  const command = buildGroupCommand(before, crypto.randomUUID(), [a,b], source);
  command.requestId = command.requestId.toUpperCase();
  const saved = await page.request.post(endpoint, { data: command });
  expect((await state(page)).groups).toHaveLength(1);
  expect((await page.request.get(`${endpoint}?requestId=${command.requestId.toLowerCase()}`)).status()).toBe(200);
  expect.soft(saved.status()).toBe(200);
  expect.soft((await page.request.get(`${endpoint}?requestId=${command.requestId}`)).status()).toBe(200);
  expect.soft((await page.request.post(endpoint, { data: command })).status()).toBe(200);
  expect((await state(page)).groups).toHaveLength(1);
});
test("create and update shared product, kip and every FSC setting against the real route and SQL", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  const dialog = await draft(page);
  await dialog.getByRole("checkbox", { name: "หัวมัน", exact: true }).uncheck();
  await dialog.getByRole("checkbox", { name: "แสดง UI เงินกีบทั้งหมด" }).check();
  await dialog.getByRole("spinbutton", { name: "1 บาท = กี่กีบ" }).fill("650");
  await dialog.getByRole("checkbox", { name: "พิมพ์คูปองท้ายบิลหัวมันและมันแห้ง" }).check();
  await dialog.getByRole("radio", { name: "non FSC & FSC", exact: true }).check();
  await dialog.getByRole("spinbutton", { name: "อัตรา FSC (บาท/กก.)" }).fill("2");
  await dialog.getByRole("radio", { name: "ข้อความเอง", exact: true }).check();
  await dialog.getByRole("textbox", { name: "ข้อความในกรอบ", exact: true }).fill("ข้อความกลุ่ม");
  for (const label of ["หัวประกาศ", "หัวข้อเตรียมเอกสาร", "รายการเอกสาร", "ข้อความลูกค้าใหม่", "ข้อความวันหมดเขต"]) await dialog.getByRole("textbox", { name: label, exact: true }).fill(`ทดสอบ ${label}`);
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  await expect(dialog).not.toBeVisible();
  const saved = await state(page); expect(saved.groups).toHaveLength(1);
  for (const id of [a,b]) {
    const location = saved.locations.find(l => l.id === id)!;
    expect(location.kipSettings.rate).toBe(650); expect(location.kipSettings.revision).toBe(id === a ? 3 : 21);
    expect(location.fscSettings.rate).toBe(2); expect(location.fscSettings.notice?.promotion?.text).toBe("ข้อความกลุ่ม");
    expect(location.fscSettings.enabled).toBe(true); expect(location.purchaseUi.cassava).toBe(false);
  }
  await page.getByRole("button", { name: /จัดการสินค้า กลุ่ม/ }).click();
  await page.getByRole("dialog").getByRole("checkbox", { name: "มันแห้ง", exact: true }).check();
  await page.getByRole("button", { name: "ยืนยันบันทึก", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const updated = await state(page);
  for (const id of [a,b]) expect(updated.locations.find(l => l.id === id)?.kipSettings.revision).toBe(saved.locations.find(l => l.id === id)?.kipSettings.revision);
  await page.screenshot({ path: "output/branch-settings-plan/desktop-real.png", fullPage: true });
  await page.getByRole("button", { name: /จัดการสินค้า กลุ่ม/ }).click();
  for (const name of ["ยางพารา", "หัวมัน", "มันแห้ง"]) await page.getByRole("dialog").getByRole("checkbox", { name, exact: true }).uncheck();
  await page.getByRole("button", { name: "ยืนยันบันทึก", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect((await state(page)).groups[0].settings.purchaseUi).toMatchObject({ rubber: false, cassava: false, dried_cassava: false });
  await expect(page.getByRole("button", { name: /จัดการสินค้า กลุ่ม/ })).toHaveAccessibleName(/ซ่อนสินค้าทั้งหมด/);
  expect(errors).toEqual([]);
});
test("other groups stay visible but disabled; detach and delete restore the current ungrouped policy", async ({ page }) => {
  let dialog = await draft(page, ["ป่ากุงใหญ่"]);
  await dialog.getByRole("spinbutton", { name: "1 บาท = กี่กีบ" }).fill("650");
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click(); await expect(dialog).not.toBeVisible();
  dialog = await draft(page, ["ภูหล่น"]);
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click(); await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "แก้ไขกลุ่ม", exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "แก้ไขกลุ่ม", exact: true }).last().click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name: /ป่ากุงใหญ่.*อยู่ในกลุ่ม/ })).toBeDisabled();
  await expect(dialog.getByRole("checkbox", { name: "ภูหล่น", exact: true })).toBeChecked();
  await page.screenshot({ path: "output/branch-settings-plan/v2-member-picker-real.png", fullPage: true });
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await page.getByRole("button", { name: "ลบ", exact: true }).last().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "ยืนยันลบกลุ่ม" }).click();
  await expect(page.getByRole("alertdialog")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "แก้ไขกลุ่ม", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "แก้ไขกลุ่ม", exact: true }).click();
  dialog = page.getByRole("dialog"); await dialog.getByRole("checkbox", { name: "ภูหล่น", exact: true }).check();
  await dialog.getByRole("button", { name: "ยืนยันบันทึก" }).click(); await expect(dialog).not.toBeVisible();
  expect((await state(page)).locations.find(l => l.id === b)?.kipSettings.rate).toBe(650);
  await page.getByRole("button", { name: "แก้ไขกลุ่ม", exact: true }).click();
  dialog = page.getByRole("dialog"); await dialog.getByRole("checkbox", { name: "ภูหล่น", exact: true }).uncheck();
  await dialog.getByRole("button", { name: "ยืนยันบันทึก" }).click(); await expect(dialog).not.toBeVisible();
  expect((await state(page)).locations.find(l => l.id === b)).toMatchObject({ groupId: null, kipSettings: { visible: false, rate: 0 } });
  await page.getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "ยืนยันลบกลุ่ม" }).click();
  await expect(page.getByRole("alertdialog")).not.toBeVisible(); expect((await state(page)).groups).toHaveLength(0);
});
test("lost acknowledgement reconciles the committed command without a duplicate create", async ({ page }) => {
  let posts = 0;
  await page.route(`**${endpoint}`, async route => {
    if (route.request().method() !== "POST") { await route.continue(); return; }
    posts++; await route.fetch(); await route.abort("failed");
  });
  const dialog = await draft(page);
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  await expect(dialog).not.toBeVisible(); expect(posts).toBe(1); expect((await state(page)).groups).toHaveLength(1);
});
test("pending command survives reload and explicit recovery uses the saved identity", async ({ page }) => {
  await page.route(`**${endpoint}`, async route => {
    if (route.request().method() === "POST") { await route.fetch(); await route.abort("failed"); } else await route.continue();
  });
  await page.route(`**${endpoint}?requestId=*`, route => route.fulfill({ status: 503, contentType: "application/json", body: '{}' }));
  const dialog = await draft(page); await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  await expect(dialog.getByRole("button", { name: "ตรวจผลคำสั่งค้าง" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "ตรวจผลคำสั่งค้าง", exact: true })).toBeVisible();
  await page.unroute(`**${endpoint}?requestId=*`);
  await page.getByRole("button", { name: "ตรวจผลคำสั่งค้าง", exact: true }).click();
  await expect(page.getByRole("button", { name: "ตรวจผลคำสั่งค้าง", exact: true })).not.toBeVisible();
  expect((await state(page)).groups).toHaveLength(1);
});
test("stale source and offline preserve the draft and prevent an unreviewed write", async ({ page, context }) => {
  const dialog = await draft(page);
  await context.setOffline(true);
  await expect(dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" })).toBeDisabled();
  await context.setOffline(false);
  const current = await state(page), settings = structuredClone(current.locations.find(l => l.id === a)!); settings.purchaseUi.rubber = false;
  const response = await page.request.post(endpoint, { data: buildGroupCommand(current, crypto.randomUUID(), [a], settings) }); expect(response.status()).toBe(200);
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  await expect(dialog.getByRole("alert")).toContainText("เปลี่ยนแล้ว");
  expect((await state(page)).groups).toHaveLength(1);
  await dialog.getByRole("button", { name: "โหลดค่าปัจจุบัน" }).click();
  await expect(dialog.getByRole("checkbox", { name: /ป่ากุงใหญ่.*อยู่ในกลุ่ม/ })).toBeDisabled();
  await expect(dialog.getByRole("checkbox", { name: /ป่ากุงใหญ่.*อยู่ในกลุ่ม/ })).not.toBeChecked();
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  await expect(dialog).not.toBeVisible();
  expect((await state(page)).groups.find(g => g.locationIds.includes(b))?.locationIds).toEqual([b]);
});
test("mobile form and card fit viewport and keyboard cancellation returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await draft(page);
  await page.keyboard.press("Escape"); await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "＋ สร้างกลุ่ม", exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "output/branch-settings-plan/mobile-real.png", fullPage: true });
});
test("a newly inactive draft member remains visible so the user can remove it after refresh", async ({ page }) => {
  const dialog = await draft(page);
  await page.request.post(`/__fixture/deactivate?id=${a}`);
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ไม่พบกลุ่มหรือสาขา");
  await dialog.getByRole("button", { name: "โหลดค่าปัจจุบัน" }).click();
  const inactive = dialog.getByRole("checkbox", { name: /ป่ากุงใหญ่.*ปิดใช้งาน/ });
  await expect(inactive).toBeVisible(); await inactive.uncheck();
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click(); await expect(dialog).not.toBeVisible();
  expect((await state(page)).groups[0].locationIds).toEqual([b]);
});
test("a confirmed save remains successful if pending-command storage cleanup fails", async ({ page }) => {
  await page.evaluate(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith("lanflow:branch-settings-command:")) throw new DOMException("Storage unavailable", "SecurityError");
      return remove.call(this, key);
    };
  });
  const dialog = await draft(page);
  const receipt = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "ยืนยันสร้างกลุ่ม" }).click();
  expect((await receipt).status()).toBe(200);
  expect((await state(page)).groups).toHaveLength(1);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "ตรวจผลคำสั่งค้าง", exact: true })).not.toBeVisible();
});
