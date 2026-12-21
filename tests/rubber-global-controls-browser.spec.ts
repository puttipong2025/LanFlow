import { expect, test, type Page } from "@playwright/test";
import type { RubberApprovalControls } from "../src/lib/rubber-bills/approval-controls";
import { createClient } from "@supabase/supabase-js";
import { bangkokDateString } from "../src/lib/bangkok-date";
import { execFileSync } from "node:child_process";
test.use({ storageState: "playwright/.auth/super_admin.json" });
test.setTimeout(90_000);
async function openApp(page: Page) {
  await page.addLocatorHandler(page.getByRole("alertdialog", { name: "แจ้งเตือน" }), async dialog => {
    await dialog.getByRole("button", { name: "รับทราบ", exact: true }).click();
  });
  await page.goto("/");
}
async function readControls(page: Page): Promise<RubberApprovalControls> {
  const response = await page.request.get("/api/lanflow/rubber-bills/approval-settings/controls");
  expect(response.ok()).toBe(true); return response.json();
}
test("Super Admin saves global time and allowance in one disclosure; groups have no time input", async ({ page }) => {
  const before = await readControls(page);
  try {
    await openApp(page);
    await page.getByRole("button", { name: /^ตั้งค่าและอนุมัติบิลยาง/ }).click();
    const dialog = page.getByRole("dialog", { name: "ตั้งค่าและอนุมัติบิลยาง", exact: true });
    await expect(dialog.getByRole("heading", { name: "ราคากลางยางทั้งระบบ", exact: true })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "เวลาแก้ไขได้ (นาที)", exact: true })).toBeHidden();
    await dialog.getByRole("button", { name: "เปิดการตั้งค่า", exact: true }).click();
    const minutes = dialog.getByRole("textbox", { name: "เวลาแก้ไขได้ (นาที)", exact: true });
    await minutes.fill(String(before.editWindowMinutes === 60 ? 30 : 60));
    await dialog.getByRole("button", { name: "บันทึกเวลาแก้ไข", exact: true }).click();
    await expect.poll(async () => (await readControls(page)).editWindowMinutes).toBe(before.editWindowMinutes === 60 ? 30 : 60);
    const allowance = dialog.getByRole("textbox", { name: "ส่วนต่างอนุมัติบิลยางของ Admin", exact: true });
    await allowance.fill(String(before.adminAllowance === 3 ? 4 : 3));
    await dialog.getByRole("button", { name: "บันทึกส่วนต่างอนุมัติ", exact: true }).click();
    await expect.poll(async () => (await readControls(page)).adminAllowance).toBe(before.adminAllowance === 3 ? 4 : 3);
    await dialog.getByRole("button", { name: "พับการตั้งค่า", exact: true }).click();
    await expect(minutes).toBeHidden();
    await expect(dialog.getByRole("heading", { name: "กลุ่มราคา", exact: true })).toBeVisible();
    await dialog.getByTestId("ungrouped-approval-settings").getByRole("button", { name: "แก้ไข", exact: true }).click();
    await expect(dialog.getByTestId("ungrouped-approval-settings").getByLabel("เวลาแก้ไขได้ (นาที)", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: "output/rubber-implementation/settings-real-browser.png", fullPage: true });
  } finally {
    for (const kind of ["editWindowMinutes", "adminAllowance"] as const) {
      const current = await readControls(page);
      const response = await page.request.put("/api/lanflow/rubber-bills/approval-settings/controls", { data: { kind, value: before[kind], expectedRevision: current.revision } });
      expect(response.ok()).toBe(true);
    }
  }
});

const a = "7e000000-0000-4000-8000-000000000001", b = "7e000000-0000-4000-8000-000000000002";
const person = (id: string, name: string, total: number) => ({ id, name, total, create: total - 2, update: 1, delete: 1, latestAt: "2026-12-01T03:00:00Z" });
test("unified history keeps creator view and renders approval summary/detail with retained historical names", async ({ page }) => {
  // SQL tests verify the real aggregate. A bounded response fixture makes UI identity cases deterministic.
  await page.route("**/api/lanflow/dashboard/approver-history?*", async route => {
    const actor = new URL(route.request().url()).searchParams.get("actor");
    await route.fulfill({ json: { retentionDays: 15, availableFrom: "2026-11-17", availableTo: "2026-12-01", totalPeople: 2,
      totalRows: actor ? 1 : 0, totals: { all: 32, create: 28, update: 2, delete: 2 },
      actor: actor ? person(a, "Approval Current Name", 20) : null,
      people: actor ? [] : [person(a, "Approval Current Name", 20), person(b, "Another Approver", 12)], locations: [],
      rows: actor ? [{ id: b, approvedAt: "2026-12-01T03:00:00Z", operation: "update", locationId: b, locationName: "Fixture Branch", actorName: "Approval Historical Name", billNo: "RB-FIXTURE-01" }] : [] } });
  });
  await openApp(page);
  await page.getByRole("button", { name: "ตรวจประวัติ", exact: true }).click();
  // Startup notices are outside the browser's native modal top layer; don't let a
  // background notice handler intercept actions inside this dialog.
  await page.removeLocatorHandler(page.getByRole("alertdialog", { name: "แจ้งเตือน" }));
  const dialog = page.getByRole("dialog", { name: "ตรวจประวัติ", exact: true });
  await expect(dialog.getByRole("combobox", { name: /บัญชีผู้สร้างรายการ/ })).toBeVisible();
  await dialog.getByRole("button", { name: "ผู้อนุมัติบิลยาง", exact: true }).click();
  await expect(dialog.getByRole("row").filter({ hasText: "Approval Current Name" })).toContainText("20");
  await expect(dialog.getByRole("columnheader", { name: "รวมอนุมัติ ↓" })).toHaveAttribute("aria-sort", "descending");
  await dialog.getByRole("row").filter({ hasText: "Approval Current Name" }).getByRole("button", { name: "ดูรายการ →" }).click();
  await expect(dialog.getByText("Approval Historical Name", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "ดูการเก็บประวัติ →", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: /เก็บประวัติ|การเก็บ/ }).first()).toBeVisible();
  await dialog.getByRole("button", { name: "← กลับประวัติผู้อนุมัติ" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ตรวจประวัติ", exact: true })).toBeFocused();
});

test("ordinary Admin cannot open approval history or write global controls through direct API", async ({ browser }) => {
  const context = await browser.newContext({ storageState: "playwright/.auth/admin.json" });
  try {
    const page = await context.newPage();
    expect((await page.request.get("/api/lanflow/dashboard/approver-history")).status()).toBe(403);
    expect((await page.request.put("/api/lanflow/rubber-bills/approval-settings/controls", { data: { kind: "editWindowMinutes", value: 60, expectedRevision: 1 } })).status()).toBe(403);
    await openApp(page);
    await page.getByRole("button", { name: "ตรวจประวัติ", exact: true }).click();
    await expect(page.getByRole("button", { name: "ผู้อนุมัติบิลยาง", exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test("delegated Admin checks the group cap at confirmation and can still cancel", async ({ page, browser }) => {
  test.setTimeout(150000);
  const userId = process.env.ADMIN_SCOPE_TEST_USER_ID;
  test.skip(!userId, "Requires disposable local Admin fixture");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  expect(new URL(url).hostname).toBe("127.0.0.1");
  const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const location = crypto.randomUUID(), requests = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const controls = await readControls(page);
  const cap = Number((controls.centralPrice + 1 + controls.adminAllowance).toFixed(2));
  const groupApi = "/api/lanflow/rubber-bills/approval-groups";
  const limitApi = "/api/lanflow/rubber-bills/approval-settings/max-price-allowance";
  const originalMaximum = (await (await page.request.get(groupApi)).json()).maxPriceAllowance.value;
  let group: { id: string; revisionNo: number } | undefined;
  const path = `/api/lanflow/admin/users/${userId}/rubber-approval-access`;
  const granted = await page.request.patch(path, { data: { canApproveRubberBills: true } });
  expect(granted.ok()).toBe(true);
  let context: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  const check = (result: { error: unknown }) => { expect(result.error).toBeNull(); };
  try {
    check(await service.from("locations").insert({ id: location, name: "Approval Price Browser Fixture", code: `F${location.slice(0, 8)}`, is_active: true }));
    check(await service.from("user_locations").insert({ user_id: userId, location_id: location, is_primary: false }));
    if (originalMaximum < 1) expect((await page.request.put(limitApi, {
      data: { maxPriceAllowance: 1, expectedMaxPriceAllowance: originalMaximum },
    })).ok()).toBe(true);
    const created = await page.request.post(groupApi, { data: { locationIds: [location], priceAllowance: 1 } });
    expect(created.ok(), await created.text()).toBe(true);
    group = (await created.json()).group;
    await openApp(page);
    await page.getByRole("button", { name: /^ตั้งค่าและอนุมัติบิลยาง/ }).click();
    await page.removeLocatorHandler(page.getByRole("alertdialog", { name: "แจ้งเตือน" }));
    const card = page.getByTestId("approval-group-list").locator("article").filter({ hasText: "Approval Price Browser Fixture" });
    await expect(card).toContainText(`เพดานอนุมัติ Admin ${cap.toFixed(2)} บาท/กก. = ราคากลุ่ม ${(controls.centralPrice + 1).toFixed(2)} + ส่วนต่างอนุมัติ ${controls.adminAllowance.toFixed(2)}`, { timeout: 30000 });
    for (const [index, id] of requests.entries()) {
      const price = index === 0 ? cap : Number((cap + 0.00001).toFixed(5));
      check(await service.from("rubber_bill_approval_requests").insert({ id, product_type: "rubber", operation: "create", location_id: location, client_temp_id: id, idempotency_key: id,
        base_revision_no: 0, matched_reasons: ["price"], requested_by_user_id: userId, requested_by_name: "Browser Fixture", requested_by_phone: "fixture",
        proposed_payload: { operation: "create", expectedRevisionNo: 0, locationId: location, clientTempId: id, idempotencyKey: id,
          localBillNo: `PriceFixture-${index}`, billDate: bangkokDateString(), billType: "weighing", customerName: `Price Customer ${index}`,
          inputMethod: "manual", deductWeight: 0, acidPackCount: 0,
          items: [{ itemType: "weigh", title: "Weigh", netWeight: 100, inWeight: 100, outWeight: 0, unitPrice: price, sequenceNo: 1 }] } }));
    }
    context = await browser.newContext({ storageState: "playwright/.auth/admin.json" });
    const admin = await context.newPage(); await openApp(admin);
    await admin.getByRole("button", { name: /^อนุมัติบิลยาง/ }).click();
    await admin.removeLocatorHandler(admin.getByRole("alertdialog", { name: "แจ้งเตือน" }));
    const modal = admin.getByRole("dialog", { name: "อนุมัติบิลยาง", exact: true });
    await modal.getByLabel("สาขา", { exact: true }).selectOption(location);
    const allowed = modal.locator("article").filter({ hasText: "Price Customer 0" });
    const blocked = modal.locator("article").filter({ hasText: "Price Customer 1" });
    await expect(allowed.getByRole("button", { name: "อนุมัติ", exact: true })).toBeEnabled();
    await expect(blocked.getByRole("button", { name: "ลบคำขอถาวร", exact: true })).toBeEnabled();
    await blocked.getByRole("button", { name: "อนุมัติ", exact: true }).click();
    const confirm = admin.getByRole("alertdialog", { name: "อนุมัติคำขอนี้?" });
    await expect(confirm).toContainText(`ราคาสูงกว่าเพดาน ${cap.toFixed(2)}`);
    await expect(confirm.getByRole("button", { name: "ยืนยันอนุมัติ" })).toBeDisabled();
    await expect(confirm).toContainText("System Manager");
    await admin.screenshot({ path: "output/rubber-implementation/price-boundary-real-browser.png", fullPage: true });
    await confirm.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    const cancelled = modal.locator("article").filter({ hasText: "Price Customer 2" });
    await cancelled.getByRole("button", { name: "ลบคำขอถาวร", exact: true }).click();
    await admin.getByRole("alertdialog", { name: "ลบคำขอถาวร?" }).getByRole("button", { name: "ยืนยันลบคำขอ" }).click();
    await expect(cancelled).toHaveCount(0, { timeout: 45000 });
    await allowed.getByRole("button", { name: "อนุมัติ", exact: true }).click();
    await admin.getByRole("alertdialog", { name: "อนุมัติคำขอนี้?" }).getByRole("button", { name: "ยืนยันอนุมัติ", exact: true }).click();
    await expect.poll(async () => {
      const result = await service.from("rubber_bill_approval_requests").select("request_status").eq("id", requests[0]).single();
      return result.data?.request_status;
    }, { timeout: 45000 }).toBe("approved");
    const pickup = await page.request.post(`/api/lanflow/rubber-bills/approval-requests/${requests[1]}/approve`);
    expect(pickup.ok()).toBe(true);
    const updated = await page.request.put(`${groupApi}/${group!.id}`, {
      data: { locationIds: [location], priceAllowance: 2, revisionNo: group!.revisionNo },
    });
    expect(updated.ok(), await updated.text()).toBe(true);
    group = (await updated.json()).group;
    await page.bringToFront();
    // A second device changes the policy while this settings dialog stays open.
    // The existing controls poll must refresh membership without per-card polling.
    await expect(card).toContainText(`เพดานอนุมัติ Admin ${(cap + 1).toFixed(2)} บาท/กก.`, { timeout: 30000 });
    await page.screenshot({ path: "output/rubber-implementation/live-group-cap-real-browser.png", fullPage: true });
    const history = await page.request.get(`/api/lanflow/dashboard/approver-history?locationId=${location}`);
    expect(history.ok()).toBe(true);
    expect((await history.json()).totals).toEqual({ all: 2, create: 2, update: 0, delete: 0 });
  } finally {
    await context?.close().catch(() => undefined);
    if (group) expect((await page.request.delete(`${groupApi}/${group.id}?revision=${group.revisionNo}`)).ok()).toBe(true);
    if (originalMaximum < 1) expect((await page.request.put(limitApi, {
      data: { maxPriceAllowance: originalMaximum, expectedMaxPriceAllowance: 1 },
    })).ok()).toBe(true);
    // Remove only this generated local branch, including actual bills and terminal receipts.
    execFileSync("docker", ["exec", "supabase_db_webapp", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `
      begin;set local session_replication_role=replica;
      do $$ declare target uuid:='${location}'; item record; begin
        if not exists(select 1 from public.locations where id=target and name='Approval Price Browser Fixture') then return; end if;
        delete from public.rubber_bill_items where bill_id in(select id from public.rubber_bills where location_id=target);
        for item in select c.table_schema,c.table_name from information_schema.columns c
          join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name
          where c.column_name='location_id' and c.table_schema in ('public','private') and t.table_type='BASE TABLE'
        loop execute format('delete from %I.%I where location_id=$1',item.table_schema,item.table_name) using target; end loop;
        delete from public.locations where id=target;
      end $$;commit;`], { windowsHide: true, stdio: "pipe" });
    expect((await page.request.patch(path, { data: { canApproveRubberBills: false } })).ok()).toBe(true);
  }
});
