import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { readFileSync } from "node:fs";
import { individualTestSql as sql, individualTestTarget, individualContainer } from "./support/individual-bonus-target";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";
import { selectAppLocation, confirmCurrentBranchIfRequired } from "./helpers/select-app-location";
import { waitForBillIssuer } from "./helpers/wait-bill-issuer";

if (individualContainer !== "supabase_db_lanflow-purchase-product-test") throw new Error("Visibility tests require disposable purchase stack");
const target = individualTestTarget();
const admin = createClient(target.url, target.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const owner = "fc010000-0000-4000-8000-000000000001", staff = "fc010000-0000-4000-8000-000000000002";
const a = "fc020000-0000-4000-8000-000000000001", b = "fc020000-0000-4000-8000-000000000002";
const password = "Visibility-test!2026";
const endpoint = (id = a) => `/api/lanflow/admin/locations/${id}/purchase-ui`;

test.beforeAll(async () => {
  for (const [id, phone] of [[owner, "0899103101"], [staff, "0899103102"]]) {
    const existing = await admin.auth.admin.getUserById(id);
    if (!existing.data.user) {
      const created = await admin.auth.admin.createUser({ id, phone: "+66" + phone.slice(1), password, phone_confirm: true,
        user_metadata: { name: "Visibility test", lanflow_password_copy_version: id }, app_metadata: { lanflow_role: "admin" } });
      if (created.error) throw created.error;
    }
  }
  sql(`insert into public.locations(id,name,code,is_active) values('${a}','Visibility A','UIVA',true),('${b}','Visibility B','UIVB',true)
    on conflict(id) do update set is_active=true;
    insert into public.profiles(id,phone,name,role,is_active) values('${owner}','0899103101','Visibility manager','admin',true),('${staff}','0899103102','Visibility staff','admin',true) on conflict do nothing;
    update public.profiles set role='admin',is_active=true,can_access_super_admin_features=(id='${owner}'),can_approve_rubber_bills=true,
      current_password_plaintext='${password}',current_password_auth_version=id::text where id in('${owner}','${staff}');
    insert into public.user_locations(user_id,location_id,is_primary) values('${owner}','${a}',true),('${owner}','${b}',false),('${staff}','${a}',true),('${staff}','${b}',false) on conflict do nothing;
    update public.rubber_bill_approval_settings set central_price=2,configured_price=2,central_price_revision=central_price_revision+1 where product_type='cassava';`);
});
test.beforeEach(() => {
  sql(`update public.locations set show_rubber_ui=true,show_cassava_ui=true,purchase_ui_revision=purchase_ui_revision+1 where id in('${a}','${b}');
    update public.profiles set can_access_super_admin_features=true where id='${owner}';`);
});
test.afterAll(() => {
  sql(`update public.locations set show_rubber_ui=true,show_cassava_ui=true,purchase_ui_revision=purchase_ui_revision+1 where id in('${a}','${b}');
    update public.profiles set can_access_super_admin_features=true where id='${owner}';`);
});

async function open(browser: Browser, asStaff = false, width = 1280) {
  const cookies = new Map<string, string>();
  const client = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: {
    getAll: () => [], setAll: (rows: Array<{ name: string; value: string }>) => rows.forEach(row => cookies.set(row.name, row.value)),
  } });
  const login = await client.auth.signInWithPassword({ phone: asStaff ? "+66899103102" : "+66899103101", password });
  if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", viewport: { width, height: 900 }, storageState: {
    cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" as const })), origins: [],
  } });
  const page = await context.newPage();
  // These scenarios exercise product settings and offline work; alert timing has its own suite.
  await page.addInitScript(id => localStorage.setItem(`lanflow:rubber-weight-alert:last-checked:v1:${id}`, String(Date.now())), asStaff ? staff : owner);
  await installThresholdAlertHandler(page); await page.goto("/");
  await expect(page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible();
  await selectAppLocation(page, a);
  return { context, page };
}
async function setUi(page: Page, rubber: boolean, cassava: boolean, id = a) {
  const current = await page.request.get(endpoint(id)); expect(current.status()).toBe(200);
  const { purchaseUi } = await current.json();
  const saved = await page.request.patch(endpoint(id), { data: { rubber, cassava, revision: purchaseUi.revision } });
  expect(saved.status(), await saved.text()).toBe(200); return (await saved.json()).purchaseUi;
}
async function manage(page: Page) {
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  await page.getByRole("button", { name: "สาขา", exact: true }).click();
  const button = page.getByRole("button", { name: "จัดการสินค้า Visibility A", exact: true });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "จัดการสินค้า", exact: true });
  await expect(dialog.getByLabel("ยางพารา", { exact: true })).toBeVisible();
  return { button, dialog };
}

test("four configurations save through the real dialog and apply only after reload", async ({ browser }) => {
  const { page, context } = await open(browser);
  for (const [rubber, cassava] of [[true, false], [false, true], [false, false], [true, true]]) {
    const { dialog } = await manage(page);
    await dialog.getByLabel("ยางพารา", { exact: true }).setChecked(rubber);
    await dialog.getByLabel("หัวมัน", { exact: true }).setChecked(cassava);
    const before = await page.getByRole("button", { name: "บิลหัวมัน", exact: true }).count();
    await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await page.getByRole("button", { name: "บิลหัวมัน", exact: true }).count()).toBe(before);
    await page.reload();
    await expect(page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "บิลยาง", exact: true })).toHaveCount(rubber ? 1 : 0);
    await expect(page.getByRole("button", { name: "ส่งออกหัวมัน", exact: true })).toHaveCount(cassava ? 1 : 0);
    expect((await page.request.get(`/api/lanflow/cassava-exports?locationId=${a}`)).status()).toBe(200);
  }
  await context.close();
});

test("A hidden product does not remove B's global approval entry or its queue branch", async ({ browser }) => {
  const manager = await open(browser); await setUi(manager.page, false, false); await manager.context.close();
  const { page, context } = await open(browser, true);
  await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toHaveCount(0);
  const action = page.getByRole("button", { name: /^อนุมัติบิลหัวมัน/ });
  await expect(action).toBeVisible(); await action.click();
  const modal = page.getByRole("dialog").filter({ hasText: "อนุมัติ" }).first();
  await expect(modal.locator('option[value="' + a + '"]')).toHaveCount(0);
  await expect(modal.locator('option[value="' + b + '"]')).toHaveCount(1);
  await page.getByRole("button", { name: "ปิด", exact: true }).last().click();
  await selectAppLocation(page, b);
  await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "บิลหัวมัน", exact: true }).click();
  await expect(page.getByRole("button", { name: "เพิ่มบิลหัวมัน", exact: true })).toBeVisible();
  await selectAppLocation(page, a);
  await expect(page.getByRole("button", { name: "เพิ่มบิลหัวมัน", exact: true })).toHaveCount(0);
  await context.close();
});

test("concurrent real requests commit once; ordinary Admin and revoked manager cannot save", async ({ browser }) => {
  const first = await open(browser), second = await open(browser);
  const { purchaseUi } = await (await first.page.request.get(endpoint())).json();
  const results = await Promise.all([first.page.request.patch(endpoint(), { data: { rubber: false, cassava: true, revision: purchaseUi.revision } }),
    second.page.request.patch(endpoint(), { data: { rubber: true, cassava: false, revision: purchaseUi.revision } })]);
  expect(results.map(r => r.status()).sort()).toEqual([200, 409]);
  const ordinary = await open(browser, true);
  expect((await ordinary.page.request.patch(endpoint(), { data: { rubber: false, cassava: false, revision: purchaseUi.revision + 1 } })).status()).toBe(403);
  await first.page.reload(); const { dialog } = await manage(first.page);
  sql(`update public.profiles set can_access_super_admin_features=false where id='${owner}';`);
  await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("สิทธิ์");
  await expect(dialog.getByRole("button", { name: "บันทึก", exact: true })).toBeDisabled();
  await first.context.close(); await second.context.close(); await ordinary.context.close();
});

test("native dialog supports Escape, focus return, mobile layout and visible conflict recovery", async ({ browser }) => {
  const { page, context } = await open(browser, false, 390);
  const { dialog, button } = await manage(page);
  await expect(dialog).toBeVisible(); await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden(); await expect(button).toBeFocused();
  await button.click(); await expect(dialog.getByLabel("ยางพารา", { exact: true })).toBeVisible();
  await setUi(page, false, false);
  await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("ค่าตั้งเปลี่ยนแล้ว");
  await expect(dialog.getByLabel("ยางพารา", { exact: true })).not.toBeChecked();
  await expect(dialog.getByLabel("หัวมัน", { exact: true })).not.toBeChecked();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: "output/product-ui-visibility-implementation-20261203/mobile-dialog.png", fullPage: true });
  await context.close();
});

test("a lost committed save response is reconciled by reading without replaying", async ({ browser }) => {
  const { page, context } = await open(browser);
  const { dialog } = await manage(page); let writes = 0;
  await dialog.getByLabel("หัวมัน", { exact: true }).uncheck();
  await page.route("**/purchase-ui", async route => {
    if (route.request().method() !== "PATCH") { await route.continue(); return; }
    writes++; const response = await route.fetch(); expect(response.status()).toBe(200); await route.abort("failed");
  });
  await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(dialog).toBeHidden(); expect(writes).toBe(1);
  await expect(page.getByRole("status").filter({ hasText: "บันทึกแล้ว" })).toBeVisible();
  await context.close();
});

test("another account's draft and offline snapshot survive a manager change until online reload", async ({ browser }) => {
  const manager = await open(browser), worker = await open(browser, true);
  await worker.page.getByRole("button", { name: "บิลยาง", exact: true }).click();
  await worker.page.getByRole("button", { name: "เพิ่มบิลยาง", exact: true }).click(); await confirmCurrentBranchIfRequired(worker.page);
  const draft = worker.page.getByRole("dialog", { name: "บิลเครื่องชั่งเล็ก", exact: true });
  await draft.locator('input[name="customerName"]').fill("Visibility other account draft");
  await setUi(manager.page, false, false);
  await expect(draft.locator('input[name="customerName"]')).toHaveValue("Visibility other account draft");
  await worker.page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => worker.page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
  await worker.context.setOffline(true); await setUi(manager.page, true, false);
  await expect(draft.locator('input[name="customerName"]')).toHaveValue("Visibility other account draft");
  worker.page.once("dialog", dialog => dialog.accept());
  await draft.getByRole("button", { name: "ปิด", exact: true }).click();
  await worker.page.reload();
  await expect(worker.page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toBeVisible();
  await worker.context.setOffline(false);
  await expect(worker.page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toBeVisible();
  await worker.page.reload();
  await expect(worker.page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible();
  await expect(worker.page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toHaveCount(0);
  await manager.context.close(); await worker.context.close();
});

test("older tabs keep drafts, cannot downgrade receipts, and hidden offline queues still sync", async ({ browser }) => {
  test.setTimeout(150_000);
  sql(`begin;set local app.history_retention_cleanup='on';delete from public.rubber_bill_approval_requests where location_id='${a}';delete from public.rubber_bills where location_id='${a}';delete from private.rubber_queue_jobs where location_id='${a}';commit;`);
  const { page, context } = await open(browser);
  await page.getByRole("button", { name: "บิลยาง", exact: true }).click(); await waitForBillIssuer(page, a);
  // Offline creation still requires each product's existing cached price policy.
  await expect.poll(() => page.evaluate(id => localStorage.getItem(`lanflow:rubber-bill-approval-settings:v4:${id}`), a)).not.toBeNull();
  await page.getByRole("button", { name: "บิลหัวมัน", exact: true }).click(); await waitForBillIssuer(page, a);
  await page.getByRole("button", { name: "เพิ่มบิลหัวมัน", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
  const draft = page.getByRole("dialog", { name: "บิลหัวมัน", exact: true });
  await draft.locator('input[name="customerName"]').fill("Visibility offline cassava");
  const other = await context.newPage(); await installThresholdAlertHandler(other); await other.goto("/"); await selectAppLocation(other, a);
  const { dialog } = await manage(other);
  await dialog.getByLabel("ยางพารา", { exact: true }).uncheck(); await dialog.getByLabel("หัวมัน", { exact: true }).uncheck();
  await dialog.getByRole("button", { name: "บันทึก", exact: true }).click(); await expect(dialog).toBeHidden();
  await expect(draft.locator('input[name="customerName"]')).toHaveValue("Visibility offline cassava");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
  await context.setOffline(true);
  const inputs = draft.locator("table").first().locator("tbody tr").first().locator("input");
  await inputs.nth(1).fill("100"); await inputs.nth(4).fill("2"); await inputs.nth(4).blur();
  await draft.getByRole("button", { name: "บันทึกบิล", exact: true }).click(); await expect(draft).toBeHidden();
  await expect(page.getByText("Visibility offline cassava", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "บิลยาง", exact: true }).click();
  await page.getByRole("button", { name: "เพิ่มบิลยาง", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
  const rubberDraft = page.getByRole("dialog", { name: "บิลเครื่องชั่งเล็ก", exact: true });
  await rubberDraft.locator('input[name="customerName"]').fill("Visibility offline rubber");
  await expect(rubberDraft.locator('input[name="customerName"]')).toHaveValue("Visibility offline rubber");
  const rubberInputs = rubberDraft.locator("table").first().locator("tbody tr").first().locator("input");
  await rubberInputs.nth(1).fill("100"); await rubberInputs.nth(4).fill("2"); await rubberInputs.nth(4).blur();
  await expect(rubberDraft.locator('input[name="customerName"]')).toHaveValue("Visibility offline rubber");
  await rubberDraft.getByRole("button", { name: "บันทึกบิล", exact: true }).click(); await expect(rubberDraft).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "บิลยาง", exact: true })).toHaveCount(0);
  await context.setOffline(false);
  await expect.poll(() => sql(`select count(*) from public.rubber_bills where location_id='${a}' and customer_name='Visibility offline cassava' and record_status='active'`), { timeout: 60_000 }).toBe("1");
  await expect.poll(() => sql(`select count(distinct server_bill_no) from public.rubber_bills where location_id='${a}' and customer_name in('Visibility offline cassava','Visibility offline rubber') and record_status='active'`), { timeout: 60_000 }).toBe("2");
  await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toHaveCount(0);
  expect((await page.request.get(`/api/lanflow/cassava-bills/feed?locationId=${a}`)).status()).toBe(200);
  await context.close();
});

test("hidden rubber and cassava source bills/exports remain open after their callbacks", async ({ browser }) => {
  const sourceA = "fe020000-0000-4000-8000-000000000001";
  if (sql(`select count(*) from public.locations where id='${sourceA}'`) === "0") {
    const fixture = readFileSync("supabase/tests/purchase_product_integration_test.sql", "utf8").split("create temp table product_bonus_input")[0]
      .replaceAll("ba0", "fe0").replaceAll("08991111", "08991151").replaceAll("'INA'", "'UIEA'").replaceAll("'INB'", "'UIEB'")
      .replaceAll("Individual A", "Visibility sources A").replaceAll("Individual B", "Visibility sources B")
      .replaceAll("IND-", "UI-SOURCE-").replaceAll("CASSAVA-", "UI-CASSAVA-")
      .replace(",0,0,0,'branch',", ",0.01,0,case when n=1 then 98 else 10 end,'branch',")
      .replace("average_price,980,2,work_rate,other_operating_cost,work_total,expense_destination,", "average_price,980,2,work_rate,other_operating_cost,9.8,expense_destination,");
    sql(fixture + "commit;");
  }
  const { page, context } = await open(browser);
  await setUi(page, false, false, sourceA); await page.reload(); await selectAppLocation(page, sourceA);
  for (const product of ["rubber", "cassava"] as const) {
    await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    const rows = (await (await page.request.get(`/api/lanflow/income-expense/feed?locationId=${sourceA}`)).json()).rows;
    const source = rows.find((row: { relationSourceType?: string; productType?: string }) => row.relationSourceType === "rubber_bill_daily" && (row.productType ?? "rubber") === product);
    expect(source).toBeTruthy();
    expect(rows.some((row: { relationSourceType?: string; productType?: string }) => row.relationSourceType === "rubber_export" && (row.productType ?? "rubber") === product)).toBe(true);
    const row = page.getByRole("row").filter({ hasText: product === "cassava" ? "หัวมัน" : "ยาง" }).filter({ has: page.getByRole("button", { name: "เปิดรายการต้นทาง", exact: true }) }).first();
    await row.getByRole("button", { name: "เปิดรายการต้นทาง", exact: true }).click();
    await expect(page.getByRole("button", { name: product === "cassava" ? "เพิ่มบิลหัวมัน" : "เพิ่มบิลยาง", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "ค้นหา" })).toHaveValue(source.relationSourceDate);
    await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    const exportRow = page.getByRole("row").filter({ hasText: product === "cassava" ? "หัวมัน" : "ยาง" }).filter({ has: page.getByRole("button", { name: "ดูรายการส่งออกยาง", exact: true }) }).first();
    await exportRow.getByRole("button", { name: "ดูรายการส่งออกยาง", exact: true }).click();
    await expect(page.getByRole("dialog", { name: product === "cassava" ? "REX-UI-CASSAVA-10" : "REX-UI-SOURCE-1", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "ปิด", exact: true }).last().click();
    await expect(page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    await expect(page.getByRole("button", { name: product === "cassava" ? "บิลหัวมัน" : "บิลยาง", exact: true })).toHaveCount(0);
  }
  await page.screenshot({ path: "output/product-ui-visibility-implementation-20261203/hidden-financial-sources.png", fullPage: true });
  // Preview a bonus from another active branch. Its source opener must preserve
  // the draft on Cancel and switch branch/document together on one Confirm.
  await selectAppLocation(page, a);
  await page.clock.setFixedTime(new Date("2020-01-15T12:00:00+07:00"));
  await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
  await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption("fe010000-0000-4000-8000-000000000002");
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(sourceA);
  await page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true }).click();
  await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
  for (const [product, rate] of [["ยางพารา", "0.03"], ["หัวมัน", "0.1"]]) {
    const section = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: `Visibility sources A · ${product}`, exact: true }) });
    for (const [label, value] of [["อัตราโบนัสต่อกิโลกรัม (บาท)", rate], ["เป้าน้ำหนักลดลง (%)", "2"], ["เป้าอายุสินค้า (วัน)", "4"], ["สัดส่วนน้ำหนักลดลง (%)", "70"], ["สัดส่วนอายุสินค้า (%)", "30"]]) {
      await section.getByLabel(label, { exact: true }).fill(value); await section.getByLabel(label, { exact: true }).blur();
    }
  }
  await page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click();
  await page.getByText("บิลรับซื้อและผลส่งออก (2)", { exact: true }).click();
  const sourceButton = page.getByRole("button", { name: "เปิด REX-UI-CASSAVA-10", exact: true });
  const leave = page.getByRole("alertdialog", { name: "ออกจากการประเมินโบนัส", exact: true });
  await sourceButton.click(); await expect(leave).toBeVisible();
  await expect(page.locator('button[aria-controls="location-selector-listbox"]')).toHaveAttribute("data-location-id", a);
  await leave.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(sourceButton).toBeVisible();
  await expect(page.locator('button[aria-controls="location-selector-listbox"]')).toHaveAttribute("data-location-id", a);
  await sourceButton.click(); await leave.getByRole("button", { name: "ออกจากหน้านี้", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "REX-UI-CASSAVA-10", exact: true })).toBeVisible();
  await expect(page.locator('button[aria-controls="location-selector-listbox"]')).toHaveAttribute("data-location-id", sourceA);
  await expect(leave).toHaveCount(0);
  await context.close();
});
