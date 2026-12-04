import { test, expect, type Browser } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { individualTestSql as sql, individualTestTarget, individualContainer } from "./support/individual-bonus-target";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";
import { selectAppLocation, confirmCurrentBranchIfRequired } from "./helpers/select-app-location";
import { waitForBillIssuer } from "./helpers/wait-bill-issuer";

if (individualContainer !== "supabase_db_lanflow-purchase-product-test") throw new Error("Currency browser requires disposable database");
const target = individualTestTarget(), user = "74200000-0000-4000-8000-000000000001", location = "74200000-0000-4000-8000-000000000002";
const password = "Currency-fixture!2026";
test.beforeAll(async () => {
  const admin = createClient(target.url, target.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  if (!(await admin.auth.admin.getUserById(user)).data.user) {
    const result = await admin.auth.admin.createUser({ id: user, phone: "+66897420001", password, phone_confirm: true,
      user_metadata: { name: "Currency test", lanflow_password_copy_version: user }, app_metadata: { lanflow_role: "admin" } });
    if (result.error) throw result.error;
  }
  sql(`insert into public.locations(id,name,code,is_active) values('${location}','Currency browser','KIPB',true) on conflict do nothing;
    insert into public.profiles(id,phone,name,role,is_active) values('${user}','0897420001','Currency manager','admin',true) on conflict do nothing;
    update public.profiles set is_active=true,can_access_super_admin_features=true,current_password_plaintext='${password}',current_password_auth_version='${user}' where id='${user}';
    insert into public.user_locations(user_id,location_id,is_primary) values('${user}','${location}',true) on conflict do nothing;
    update public.locations set show_kip_ui=true,kip_exchange_rate=600,kip_ui_revision=greatest(1,kip_ui_revision,(select coalesce(max(revision),0) from private.kip_rate_history where location_id='${location}')) where id='${location}';
    update public.locations set show_rubber_ui=true,show_cassava_ui=true,show_dried_cassava_ui=true where id='${location}';
    insert into private.kip_rate_history(location_id,revision,rate,actor_id) select id,kip_ui_revision,600,'${user}' from public.locations where id='${location}' on conflict do nothing;
    update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;
    update public.income_expense_approval_keywords set is_active=false;`);
  sql(`update public.rubber_bill_approval_settings set product_ready=true,central_price=10,configured_price=10,non_current_date_requires_approval=false;`);
  sql(`insert into public.stock_products(id,name,unit,is_active) values('74200000-0000-4000-8000-000000000003','Currency browser product','ชิ้น',true) on conflict do nothing;
    insert into public.income_sale_items(id,name,stock_product_id,is_active) values('74200000-0000-4000-8000-000000000004','Currency browser product','74200000-0000-4000-8000-000000000003',true) on conflict do nothing;
    insert into public.stock_entries(id,server_bill_no,tx_date,product_id,product_name,quantity_delta,amount,location_id,tx_type,record_status,created_by_user_id,created_by_name,created_by_phone)
    values('74200000-0000-4000-8000-000000000005','KIP-BROWSER-STOCK',current_date,'74200000-0000-4000-8000-000000000003','Currency browser product',1000,0,'${location}','receive','active','${user}','Currency manager','0897420001') on conflict do nothing;`);
  sql(`begin;select set_config('request.jwt.claim.sub','${user}',true);select public.cancel_cash_count_session(id) from public.cash_count_sessions where location_id='${location}' and status='active' and started_by_user_id='${user}';commit;`);
});

for (const product of ["ยาง", "หัวมัน", "มันแห้ง"]) test(`real ${product} payment unlocks after source sync and shares confirmed PDF once`, async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await page.evaluate(() => {
      Reflect.set(window, "currencyShares", 0);
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
      Object.defineProperty(navigator, "share", { configurable: true, value: async () => { Reflect.set(window, "currencyShares", Number(Reflect.get(window, "currencyShares")) + 1); } });
    });
    await page.getByRole("button", { name: `บิล${product}`, exact: true }).click();
    await page.getByRole("button", { name: `เพิ่มบิล${product}`, exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    const source = page.getByRole("dialog");
    const name = `Currency purchase ${Date.now()}`;
    await source.locator('input[name="customerName"]').fill(name);
    const fields = source.locator("table").first().locator("tbody tr").first().locator("input");
    await fields.nth(1).fill("1000"); await fields.nth(4).fill("10"); await fields.nth(4).blur();
    await source.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    const payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await expect(payment).toBeVisible();
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 30000 }).toBe("1");
    await expect(payment.getByRole("button", { name: "จ่ายผสม", exact: true })).toBeEnabled({ timeout: 30000 });
    await expect(payment.getByRole("button", { name: /PDF/ })).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, "currencyShares"))).toBe(0);
    await payment.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
    await expect(payment).toContainText("3,600,000 กีบ"); await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect(payment).toHaveCount(0);
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select currency_payment->>'kip' from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 30000 }).toBe("3600000");
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "currencyShares")), { timeout: 30000 }).toBe(1);
    await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    await page.getByRole("button", { name: `บิล${product}`, exact: true }).click();
    expect(await page.evaluate(() => Reflect.get(window, "currencyShares"))).toBe(1);
  } finally { await context.close(); }
});
async function open(browser: Browser) {
  const cookies = new Map<string, string>();
  const client = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: { getAll: () => [], setAll: (rows: Array<{ name: string; value: string }>) => rows.forEach(row => cookies.set(row.name, row.value)) } });
  const login = await client.auth.signInWithPassword({ phone: "+66897420001", password }); if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", viewport: { width: 1280, height: 1000 }, storageState: { cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" })), origins: [] } });
  const page = await context.newPage(); await installThresholdAlertHandler(page); await page.goto("/");
  await expect(page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible({ timeout: 30000 }); await selectAppLocation(page, location);
  await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click(); await waitForBillIssuer(page, location);
  return { page, context };
}
test("real mixed create keeps a draft until confirmation and exchange accepts own rate", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    const name = `Currency payment ${Date.now()}`;
    await page.getByRole("button", { name: "เพิ่มรายจ่าย", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    let dialog = page.getByRole("dialog"); await expect(dialog.getByRole("button", { name: "เพิ่มรายการ", exact: true })).toHaveCount(0);
    await dialog.getByLabel("รายการ", { exact: true }).fill(name); await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
    expect(sql(`select count(*) from public.income_expense where location_id='${location}' and title='${name}'`)).toBe("0");
    await dialog.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await dialog.getByLabel("ยอดจ่าย (บาท)").fill("4000"); await dialog.getByLabel("ยอดจ่าย (กีบ)").fill("3600000");
    await dialog.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click(); await expect(dialog).toHaveCount(0);
    await expect.poll(() => sql(`select currency_payment->>'kip' from public.income_expense where location_id='${location}' and title='${name}'`), { timeout: 30000 }).toBe("3600000");
    await page.reload(); await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    const source = page.getByRole("row").filter({ hasText: name }); await expect(source).toContainText("3,600,000 กีบ"); await expect(source.getByRole("button", { name: "PDF", exact: true })).toBeEnabled();
    const exchangeCount = () => Number(sql(`select count(*) from public.income_expense where location_id='${location}' and currency_payment->>'kind'='exchange' and currency_payment->>'rate'='635'`));
    const beforeExchange = exchangeCount();
    await page.getByRole("button", { name: "แลกเงิน", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    dialog = page.getByRole("dialog", { name: "แลกเงิน", exact: true });
    await dialog.getByLabel("จำนวนบาทที่นำไปแลก").fill("15000"); await dialog.getByLabel("อัตราของรายการนี้", { exact: false }).fill("635");
    await expect(dialog).toContainText("9,525,000 กีบ"); await dialog.getByRole("button", { name: "ยืนยันแลกเงิน" }).click(); await expect(dialog).toHaveCount(0);
    await expect.poll(exchangeCount, { timeout: 30000 }).toBe(beforeExchange + 1);
  } finally { await context.close(); }
});
test("sale keeps product rows and mobile general source form has no amount", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await page.setViewportSize({ width: 375, height: 900 }); await page.getByRole("button", { name: "เพิ่มรายรับ", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    let dialog = page.getByRole("dialog"); await expect(dialog.locator('input[type="number"]')).toHaveCount(0);
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
    await dialog.getByLabel("รายการ", { exact: true }).fill("Keyboard currency draft"); await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
    await dialog.getByRole("button", { name: "รับกีบ", exact: true }).click(); await dialog.getByLabel("ยอดรับ (กีบ)").fill("-1");
    await expect(dialog.getByRole("button", { name: "ยืนยันรับ", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0);
    expect(sql(`select count(*) from public.income_expense where location_id='${location}' and title='Keyboard currency draft'`)).toBe("0");
    await page.getByRole("button", { name: "เพิ่มรายรับ", exact: true }).click(); await confirmCurrentBranchIfRequired(page); dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "บิลขาย", exact: true }).click(); dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "เพิ่มรายการ", exact: true })).toBeVisible();
    await expect(dialog.getByRole("columnheader", { name: "จำนวน", exact: true })).toBeVisible();
  } finally { await context.close(); }
});

test("sale source changes wait for native reconciliation and retain stock ownership", async ({ browser }) => {
  const { page, context } = await open(browser);
  const product = "74200000-0000-4000-8000-000000000003";
  const balance = () => Number(sql(`select sum(quantity_delta) from public.acid_stock_movements where location_id='${location}' and product_id='${product}'`));
  try {
    const before = balance();
    await page.getByRole("button", { name: "เพิ่มรายรับ", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    let dialog = page.getByRole("dialog"); await dialog.getByRole("button", { name: "บิลขาย", exact: true }).click(); dialog = page.getByRole("dialog");
    await dialog.locator("table select").selectOption("74200000-0000-4000-8000-000000000004");
    let amounts = dialog.locator("table tbody tr").first().locator("input"); await amounts.nth(0).fill("10"); await amounts.nth(1).fill("1000"); await amounts.nth(1).blur();
    const response = page.waitForResponse(response => response.url().endsWith('/api/lanflow/income-expense') && response.request().method() === 'POST' && response.request().postDataJSON()?.operation === 'create');
    await dialog.getByRole("button", { name: "บันทึกบิล", exact: true }).click(); const created = await (await response).json();
    dialog = page.getByRole("dialog", { name: "เลือกวิธีรับ", exact: true }); await expect(dialog).toBeVisible();
    expect(balance()).toBe(before - 10);
    expect(sql(`select currency_payment is null from public.income_expense where id='${created.id}'`)).toBe("t");
    await dialog.getByRole("button", { name: "รับผสม", exact: true }).click(); await dialog.getByLabel("ยอดรับ (บาท)").fill("4000"); await dialog.getByRole("button", { name: "ยืนยันรับ", exact: true }).click();
    await expect(dialog).toHaveCount(0); expect(balance()).toBe(before - 10);
    await expect.poll(() => sql(`select currency_payment->>'kip' from public.income_expense where id='${created.id}'`)).toBe("3600000");
    const row = page.getByRole("row").filter({ hasText: created.serverBillNo });
    await row.getByRole("button", { name: "แก้ไข", exact: true }).click(); dialog = page.getByRole("dialog");
    amounts = dialog.locator("table tbody tr").first().locator("input"); await amounts.nth(0).fill("12"); await amounts.nth(0).blur();
    await dialog.getByRole("button", { name: "บันทึกบิล", exact: true }).click(); dialog = page.getByRole("dialog", { name: "เลือกวิธีรับ", exact: true });
    expect(sql(`select cost from public.income_expense where id='${created.id}'`)).toBe("10000.00");
    await dialog.getByRole("button", { name: "ย้อนกลับ", exact: true }).click(); dialog = page.getByRole("dialog");
    await expect(dialog.locator("table tbody tr").first().locator("input").nth(0)).toHaveValue("12");
    await dialog.getByRole("button", { name: "บันทึกบิล", exact: true }).click(); dialog = page.getByRole("dialog", { name: "เลือกวิธีรับ", exact: true });
    await dialog.getByRole("button", { name: "รับผสม", exact: true }).click(); await dialog.getByLabel("ยอดรับ (บาท)").fill("4000");
    await expect(dialog).toContainText("4,800,000 กีบ"); await dialog.getByRole("button", { name: "ยืนยันรับ", exact: true }).click();
    await expect(dialog).toHaveCount(0); expect(balance()).toBe(before - 12);
    expect(sql(`select cost||':'||(currency_payment->>'kip') from public.income_expense where id='${created.id}'`)).toBe("12000.00:4800000");
  } finally { await context.close(); }
});

test("offline kip queues once and hiding the switch retains confirmed native history", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    const name = `Offline kip ${Date.now()}`;
    await page.getByRole("button", { name: "เพิ่มรายรับ", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("รายการ", { exact: true }).fill(name);
    await context.setOffline(true);
    await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
    await dialog.getByRole("button", { name: "รับกีบ", exact: true }).click(); await dialog.getByLabel("ยอดรับ (กีบ)").fill("600250");
    await dialog.getByRole("button", { name: "ยืนยันรับ", exact: true }).click(); await expect(dialog).toHaveCount(0);
    expect(sql(`select count(*) from public.income_expense where location_id='${location}' and title='${name}'`)).toBe("0");
    const queued = await page.evaluate(() => new Promise<Array<{ payload: { title?: string; currencyPayment?: { kip: number } } }>>((resolve, reject) => {
      const request = indexedDB.open("lanflow_sync_db"); request.onerror = () => reject(request.error);
      request.onsuccess = () => { const db = request.result, tx = db.transaction("sync_queue"), read = tx.objectStore("sync_queue").getAll(); tx.oncomplete = () => { db.close(); resolve(read.result); }; };
    }));
    expect(queued.filter(row => row.payload.title === name)).toHaveLength(1);
    expect(queued.find(row => row.payload.title === name)?.payload.currencyPayment?.kip).toBe(600250);
    await context.setOffline(false);
    await expect.poll(() => sql(`select count(*) from public.income_expense where location_id='${location}' and title='${name}'`), { timeout: 30000 }).toBe("1");
    const endpoint = `/api/lanflow/admin/locations/${location}/kip-settings`;
    const settings = (await (await page.request.get(endpoint)).json()).settings;
    const hide = await page.request.patch(endpoint, { data: { ...settings, visible: false } }); expect(hide.status()).toBe(200);
    await page.reload(); await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    await expect(page.getByRole("button", { name: "แลกเงิน", exact: true })).toHaveCount(0);
    const row = page.getByRole("row").filter({ hasText: name }); await expect(row).toContainText("600,250 กีบ");
    await expect(row.getByRole("button", { name: "การรับ", exact: true })).toHaveCount(0);
    await expect(row.getByRole("button", { name: "PDF", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "เพิ่มรายจ่าย", exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    dialog = page.getByRole("dialog"); await expect(dialog.locator('input[type="number"]').first()).toBeVisible();
    await expect(dialog.getByRole("button", { name: "จ่ายกีบ", exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "ปิด", exact: true }).click();
    await page.getByRole("button", { name: "นับเงิน", exact: true }).click();
    await page.getByRole("button", { name: "เริ่มนับเงิน", exact: true }).click();
    await expect(page.getByRole("button", { name: /เปิดนับกีบเฉพาะรอบนี้/ })).toBeVisible();
    await expect(page.getByLabel("จำนวนธนบัตร 100000 กีบ", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: /เปิดนับกีบเฉพาะรอบนี้/ }).click();
    await expect(page.getByLabel("จำนวนธนบัตร 100000 กีบ", { exact: true })).toBeVisible();
    expect((await (await page.request.get(endpoint)).json()).settings.visible).toBe(false);
    const sessionResponse = await page.request.get(`/api/lanflow/cash-counts/session?locationId=${location}`);
    expect(sessionResponse.status(), await sessionResponse.text()).toBe(200);
    const session = (await sessionResponse.json()).session;
    expect((await page.request.delete('/api/lanflow/cash-counts/session', { data: { sessionId: session.id } })).status()).toBe(200);
  } finally {
    await context.setOffline(false);
    const endpoint = `/api/lanflow/admin/locations/${location}/kip-settings`;
    const settings = (await (await page.request.get(endpoint)).json()).settings;
    await page.request.patch(endpoint, { data: { ...settings, visible: true } });
    await context.close();
  }
});
