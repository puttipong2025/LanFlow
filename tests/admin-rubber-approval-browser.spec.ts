import { expect, test, type Page } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSourceModule } from "./helpers/load-source-module";
import type { Profile } from "../src/types";

test.use({ storageState: "playwright/.auth/super_admin.json" });
test.setTimeout(60_000);

async function handleStartupNotices(page: Page) {
  page.setDefaultTimeout(15_000);
  await page.addLocatorHandler(page.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true }), async alert => {
    await alert.getByRole("button", { name: "รับทราบ", exact: true }).click();
  });
}

test.beforeEach(async ({ page }) => handleStartupNotices(page));

test("account name input preserves valid Unicode through browser text entry", async ({ page }) => {
  const { SuperAdminNameForm } = loadSourceModule<typeof import("../src/components/admin/SuperAdminNameForm")>("src/components/admin/SuperAdminNameForm.tsx", {});
  const { parseProfileName } = loadSourceModule<typeof import("../src/lib/admin-profile-name")>("src/lib/admin-profile-name.ts", {});
  await page.setContent(renderToStaticMarkup(createElement(SuperAdminNameForm, {
    userId: "7d000000-0000-4000-8000-000000000001", name: "", busy: false, onBusyChange: () => {}, onSaved: () => {},
  })));
  const field = page.getByLabel("ชื่อบัญชี", { exact: true });
  for (const name of ["a".repeat(100), "😀".repeat(51), "😀".repeat(100)]) {
    expect(parseProfileName(name)).toBe(name);
    await field.fill(""); await field.focus(); await page.keyboard.insertText(name);
    await expect(field).toHaveValue(name);
  }
  expect(parseProfileName("a".repeat(101))).toBeNull();
  expect(parseProfileName("😀".repeat(101))).toBeNull();
});

test("pending self-name save blocks close and Escape, then unlocks after failure", async ({ page }) => {
  const response = await page.request.get("/api/auth/me");
  expect(response.ok()).toBe(true);
  const { profile } = await response.json() as { profile: Profile };
  let release!: () => void, markSent!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const sent = new Promise<void>(resolve => { markSent = resolve; });
  await page.route("**/api/lanflow/admin/self-name", async route => {
    markSent(); await held;
    await route.fulfill({ status: 503, json: { errorMessage: "Controlled name save failure" } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  await page.getByRole("textbox", { name: "ค้นหาพนักงาน" }).fill(profile.phone);
  await page.getByRole("row").filter({ hasText: profile.phone }).getByRole("button", { name: "จัดการ", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "จัดการพนักงาน" });
  await dialog.getByLabel("ชื่อบัญชี", { exact: true }).fill("Pending test name");
  await dialog.getByRole("button", { name: "บันทึกชื่อบัญชี", exact: true }).click();
  await sent;
  try {
    await expect(dialog.getByRole("button", { name: "กำลังดำเนินการ ไม่สามารถปิดได้", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
  } finally { release(); }
  await expect(dialog.getByRole("alert")).toHaveText("Controlled name save failure");
  await expect(dialog.getByRole("button", { name: "ปิด", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "ปิด", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("Super Admin changes own display name, including table, header, cache and reload", async ({ page }) => {
  const response = await page.request.get("/api/auth/me");
  expect(response.ok()).toBe(true);
  const { profile } = await response.json() as { profile: Profile };
  const name = `Super Admin renamed ${Date.now()}`;
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByRole("textbox", { name: "ค้นหาพนักงาน" }).fill(profile.phone);
    const row = page.getByRole("row").filter({ hasText: profile.phone });
    await row.getByRole("button", { name: "จัดการ", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "จัดการพนักงาน" });
    await dialog.getByLabel("ชื่อบัญชี", { exact: true }).fill(name);
    await dialog.getByRole("button", { name: "บันทึกชื่อบัญชี", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("บันทึกชื่อแล้ว");
    await expect(row).toContainText(name);
    await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem(`lanflow_bootstrap_cache:${id}`) ?? "{}").profile?.name, profile.id)).toBe(name);
    await page.reload();
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByRole("textbox", { name: "ค้นหาพนักงาน" }).fill(profile.phone);
    await expect(page.getByRole("row").filter({ hasText: profile.phone })).toContainText(name);
    expect((await (await page.request.get("/api/auth/me")).json()).profile.role).toBe("super_admin");
  } finally {
    const restored = await page.request.patch("/api/lanflow/admin/self-name", { data: { name: profile.name } });
    expect(restored.ok()).toBe(true);
  }
});

test("standalone Admin grant works end to end without exposing system settings", async ({ page, browser }) => {
  const userId = process.env.ADMIN_SCOPE_TEST_USER_ID || "00000000-0000-4000-8000-000000000002";
  const path = `/api/lanflow/admin/users/${userId}/rubber-approval-access`;
  const usersResponse = await page.request.get("/api/lanflow/admin/users");
  expect(usersResponse.ok()).toBe(true);
  const users = (await usersResponse.json()).users as Profile[];
  const admin = users.find(user => user.id === userId)!;
  expect(admin.canAccessSystemManager).toBe(false);
  const original = admin.canApproveRubberBills === true;
  const adminContext = await browser.newContext({ storageState: "playwright/.auth/admin.json" });
  try {
    expect((await page.request.patch(path, { data: { canApproveRubberBills: false } })).ok()).toBe(true);
    await page.goto("/");
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByRole("textbox", { name: "ค้นหาพนักงาน" }).fill(admin.phone);
    const row = page.getByRole("row").filter({ hasText: admin.phone });
    await row.getByRole("button", { name: "จัดการ", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "จัดการพนักงาน" });
    await dialog.getByRole("button", { name: "เปิดสิทธิ์อนุมัติบิลยาง", exact: true }).click();
    await page.getByRole("button", { name: "ยืนยัน", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "ปิดสิทธิ์อนุมัติบิลยาง", exact: true })).toBeVisible();
    await expect(dialog.getByText("อนุมัติบิลยางได้เฉพาะสาขาที่ได้รับมอบหมาย", { exact: true })).toBeVisible();
    const adminPage = await adminContext.newPage();
    await handleStartupNotices(adminPage);
    await adminPage.goto("/");
    await expect(adminPage.getByRole("button", { name: "อนุมัติบิลยาง", exact: true })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: /ตั้งค่าและอนุมัติรับ-จ่าย/ })).toHaveCount(0);
    const current = (await (await adminPage.request.get("/api/auth/me")).json()).profile as Profile;
    expect(current.canApproveRubberBills).toBe(true);
    expect(current.canAccessSystemManager).toBe(false);
    expect(current.locationIds.sort()).toEqual(admin.locationIds.sort());
    expect((await adminPage.request.patch("/api/lanflow/admin/self-name", { data: { name: "Not allowed" } })).status()).toBe(403);
    expect((await adminPage.request.patch(path, { data: { canApproveRubberBills: false } })).status()).toBe(403);
    const unassigned = users.flatMap(user => user.locationIds).find(location => !current.locationIds.includes(location));
    if (unassigned) expect((await adminPage.request.get(`/api/lanflow/rubber-bills/feed?locationId=${unassigned}&mode=pending_approval`)).status()).toBe(403);
    await adminPage.getByRole("button", { name: "อนุมัติบิลยาง", exact: true }).click();
    const approval = adminPage.getByRole("dialog", { name: "อนุมัติบิลยาง", exact: true });
    await expect(approval).toBeVisible();
    await expect(approval.getByText("ตั้งค่าระบบ", { exact: true })).toHaveCount(0);
    await expect(approval.getByText("ราคากลางยาง", { exact: true })).toHaveCount(0);
    await expect(approval.getByRole("alert")).toHaveCount(0);
    await expect(approval.getByLabel("สาขา", { exact: true }).locator("option")).toHaveCount(current.locationIds.length + 1);
    expect((await page.request.patch(path, { data: { canApproveRubberBills: false } })).ok()).toBe(true);
    await adminPage.reload();
    await expect(adminPage.getByRole("button", { name: "อนุมัติบิลยาง", exact: true })).toHaveCount(0);
  } finally {
    expect((await page.request.patch(path, { data: { canApproveRubberBills: original } })).ok()).toBe(true);
    await adminContext.close();
  }
});
