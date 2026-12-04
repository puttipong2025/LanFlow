import { test, expect, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { individualTestSql as sql, individualTestTarget, individualContainer } from "./support/individual-bonus-target";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";
import { selectAppLocation, confirmCurrentBranchIfRequired } from "./helpers/select-app-location";
import { waitForBillIssuer } from "./helpers/wait-bill-issuer";

if (individualContainer !== "supabase_db_lanflow-purchase-product-test") throw new Error("Currency browser requires disposable database");
const target = individualTestTarget(), user = "74200000-0000-4000-8000-000000000001", location = "74200000-0000-4000-8000-000000000002";
const password = "Currency-fixture!2026";
function cleanupApprovalFixtures(prefix = "Edited-") {
  sql(`begin;select set_config('request.jwt.claim.sub','${user}',true);
    select public.delete_rubber_bill_approval_request(id) from public.rubber_bill_approval_requests
    where location_id='${location}' and requested_by_user_id='${user}' and request_status='pending'
      and proposed_payload->>'customerName' like '${prefix}%';commit;`);
}
function cleanupZeroPurchaseFixtures(prefix = "Hidden-payment-") {
  sql(`update public.rubber_bills set record_status='deleted' where location_id='${location}' and created_by_user_id='${user}'
    and customer_name like '${prefix}%' and net_total=0 and record_status='active';`);
}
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
  sql(`update public.rubber_bill_approval_settings set product_ready=true,central_price=10,configured_price=10,edit_window_minutes=60,non_current_date_requires_approval=false;`);
  sql(`insert into public.stock_products(id,name,unit,is_active) values('74200000-0000-4000-8000-000000000003','Currency browser product','ชิ้น',true) on conflict do nothing;
    insert into public.income_sale_items(id,name,stock_product_id,is_active) values('74200000-0000-4000-8000-000000000004','Currency browser product','74200000-0000-4000-8000-000000000003',true) on conflict do nothing;
    insert into public.stock_entries(id,server_bill_no,tx_date,product_id,product_name,quantity_delta,amount,location_id,tx_type,record_status,created_by_user_id,created_by_name,created_by_phone)
    values('74200000-0000-4000-8000-000000000005','KIP-BROWSER-STOCK',current_date,'74200000-0000-4000-8000-000000000003','Currency browser product',1000,0,'${location}','receive','active','${user}','Currency manager','0897420001') on conflict do nothing;`);
  sql(`begin;select set_config('request.jwt.claim.sub','${user}',true);select public.cancel_cash_count_session(id) from public.cash_count_sessions where location_id='${location}' and status='active' and started_by_user_id='${user}';commit;`);
  cleanupApprovalFixtures();
  cleanupZeroPurchaseFixtures();
});

for (const product of ["ยาง", "หัวมัน", "มันแห้ง"]) test(`real ${product} payment confirms before source save and shares before sync`, async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await page.evaluate(() => {
      Reflect.set(window, "currencyShares", 0);
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
      Object.defineProperty(navigator, "share", { configurable: true, value: async () => { Reflect.set(window, "currencyShares", Number(Reflect.get(window, "currencyShares")) + 1); } });
    });
    await page.getByRole("button", { name: new RegExp(`^บิล${product}(?: มีงานที่จัดการได้ \\d+ รายการ)?$`) }).click();
    await page.getByRole("button", { name: `เพิ่มบิล${product}`, exact: true }).click(); await confirmCurrentBranchIfRequired(page);
    const source = page.getByRole("dialog");
    const name = `Currency purchase ${Date.now()}`;
    await source.locator('input[name="customerName"]').fill(name);
    const fields = source.locator("table").first().locator("tbody tr").first().locator("input");
    await fields.nth(1).fill("1000"); await fields.nth(4).fill("10"); await fields.nth(4).blur();
    await page.route("**/api/lanflow/rubber-bills/command-context?**", route => route.abort());
    await source.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    const payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await expect(payment).toBeVisible();
    await expect(payment.getByRole("button", { name: "จ่ายผสม", exact: true })).toBeEnabled({ timeout: 3000 });
    expect(sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}'`)).toBe("0");
    await expect(payment.getByRole("button", { name: /PDF/ })).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, "currencyShares"))).toBe(0);
    await payment.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
    await expect(payment).toContainText("3,600,000 กีบ"); await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect(payment).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "currencyShares")), { timeout: 30000 }).toBe(1);
    expect(sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}'`)).toBe("0");
    await page.unroute("**/api/lanflow/rubber-bills/command-context?**");
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select currency_payment->>'kip' from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 45000 }).toBe("3600000");
    await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click();
    await page.getByRole("button", { name: new RegExp(`^บิล${product}(?: มีงานที่จัดการได้ \\d+ รายการ)?$`) }).click();
    expect(await page.evaluate(() => Reflect.get(window, "currencyShares"))).toBe(1);
  } finally { await context.close(); }
});
async function open(browser: Browser) {
  const cookies = new Map<string, string>();
  const client = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: { getAll: () => [], setAll: (rows: Array<{ name: string; value: string }>) => rows.forEach(row => cookies.set(row.name, row.value)) } });
  const login = await client.auth.signInWithPassword({ phone: "+66897420001", password }); if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", serviceWorkers: process.env.PURCHASE_PAYMENT_PWA === "1" ? "allow" : "block", viewport: { width: 1280, height: 1000 }, storageState: { cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" })), origins: [] } });
  const page = await context.newPage(); await installThresholdAlertHandler(page); await page.goto("/");
  await expect(page.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible({ timeout: 30000 }); await selectAppLocation(page, location);
  await page.getByRole("button", { name: "รับ-จ่าย", exact: true }).click(); await waitForBillIssuer(page, location);
  return { page, context };
}

async function recordPurchaseShares(page: Page) {
  await page.evaluate(() => {
    Reflect.set(window, "purchaseFiles", []);
    Reflect.set(window, "shareAttempts", 0);
    Reflect.set(window, "shareOutcome", "success");
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => Reflect.get(window, "shareOutcome") !== "unsupported" });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
      Reflect.set(window, "shareAttempts", Number(Reflect.get(window, "shareAttempts")) + 1);
      const outcome = Reflect.get(window, "shareOutcome");
      if (outcome === "cancel") throw new DOMException("cancelled", "AbortError");
      if (outcome === "fail") throw new DOMException("activation required", "NotAllowedError");
      const file = data.files![0], bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      Reflect.get(window, "purchaseFiles").push({ name: file.name, bytes });
    } });
  });
}
async function fillPurchase(page: Page, product: string, name: string) {
  await page.getByRole("button", { name: new RegExp(`^บิล${product}(?: มีงานที่จัดการได้ \\d+ รายการ)?$`) }).click();
  await page.getByRole("button", { name: `เพิ่มบิล${product}`, exact: true }).click(); await confirmCurrentBranchIfRequired(page);
  const form = page.getByRole("dialog"); await form.locator('input[name="customerName"]').fill(name);
  const fields = form.locator("table").first().locator("tbody tr").first().locator("input");
  await fields.nth(1).fill("1000"); await fields.nth(4).fill("10"); await fields.nth(4).blur();
  await expect(form.getByRole("button", { name: "บันทึกบิล", exact: true })).toBeEnabled();
  return form;
}
async function queuedPurchases(page: Page, name: string) {
  return page.evaluate(label => new Promise<Array<{ queueId: number; serverSubmissionAttempted: boolean; operation: string; payload: { customerName: string; commandId: string; currencyPayment?: { mode: string; baht: number; kip: number } } }>>((resolve, reject) => {
    const request = indexedDB.open("lanflow_sync_db"); request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("sync_queue"), read = tx.objectStore("sync_queue").getAll();
      tx.oncomplete = () => { db.close(); resolve(read.result.filter(row => row.payload.customerName === label)); };
    };
  }), name);
}
async function shareCount(page: Page) { return page.evaluate(() => Reflect.get(window, "purchaseFiles").length as number); }

test("HTTP missing-source recovery treats branch UUID casing equally without granting a foreign branch", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    sql(`update public.profiles set can_access_super_admin_features=false where id='${user}';`);
    // Use an alphabetic UUID owned only by this disposable fixture to exercise real UUID casing.
    const alphabetic = "ab200000-0000-4000-8000-000000000001";
    sql(`insert into public.locations(id,name,code,is_active) values('${alphabetic}','UUID scope fixture','UUIDSCOPE',true) on conflict do nothing;
      insert into public.user_locations(user_id,location_id,is_primary) values('${user}','${alphabetic}',false) on conflict do nothing;`);
    for (const product of ["rubber", "cassava", "dried_cassava"]) {
      for (const branch of [location, alphabetic, alphabetic.toUpperCase(), "ab200000-0000-4000-8000-000000000099"]) {
        const response = await page.request.post("/api/lanflow/rubber-bills", {
          headers: product === "rubber" ? {} : { "X-Lanflow-Product": product },
          data: { operation: "update", expectedRevisionNo: 1, expectedServerId: "ab200000-0000-4000-8000-000000000022",
            locationId: branch, clientTempId: "uuid-scope-absent-source", idempotencyKey: "uuid-scope-recovery",
            ...(product === "rubber" ? {} : { productType: product }) },
        });
        expect(response.status()).toBe(409);
        const result = await response.json();
        expect(result.resolution).toBe(branch.endsWith("0099") ? undefined : "discard_local");
      }
    }
    expect(sql(`select count(*) from public.rubber_bills where client_temp_id='uuid-scope-absent-source'`)).toBe("0");
  } finally {
    sql(`update public.profiles set can_access_super_admin_features=true where id='${user}';
      delete from public.user_locations where user_id='${user}' and location_id='ab200000-0000-4000-8000-000000000001';
      delete from public.locations where id='ab200000-0000-4000-8000-000000000001';`);
    await context.close();
  }
});

test("PWA payment survives offline reload and never shares retrospectively", async ({ browser }) => {
  test.skip(process.env.PURCHASE_PAYMENT_PWA !== "1", "Requires the production service worker");
  const { page, context } = await open(browser); const name = `PWA-payment-${Date.now()}`;
  const downloads: string[] = []; page.on("download", file => downloads.push(file.suggestedFilename()));
  try {
    const warm = await fillPurchase(page, "ยาง", name);
    page.once("dialog", dialog => dialog.accept());
    await warm.getByRole("button", { name: "ปิด", exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 45000 }).toBe(true);
    await expect(page.getByRole("status").filter({ hasText: /ออฟไลน์.*%/ })).toBeVisible({ timeout: 60000 });
    await context.setOffline(true); await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /^บิลยาง(?: มีงานที่จัดการได้ \d+ รายการ)?$/ })).toBeVisible({ timeout: 30000 });
    await recordPurchaseShares(page);
    const form = await fillPurchase(page, "ยาง", name);
    await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    const payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect.poll(() => shareCount(page)).toBe(1);
    const [event] = await queuedPurchases(page, name); expect(event.payload.currencyPayment?.kip).toBe(3600000);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /^บิลยาง(?: มีงานที่จัดการได้ \d+ รายการ)?$/ })).toBeVisible({ timeout: 30000 });
    await recordPurchaseShares(page);
    await page.getByRole("button", { name: /^บิลยาง(?: มีงานที่จัดการได้ \d+ รายการ)?$/ }).click();
    await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
    expect((await queuedPurchases(page, name))[0].payload.commandId).toBe(event.payload.commandId);
    expect(await shareCount(page)).toBe(0);
    await context.setOffline(false);
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}' and currency_payment->>'kip'='3600000'`); }, { timeout: 45000 }).toBe("1");
    await expect.poll(() => queuedPurchases(page, name)).toHaveLength(0);
    expect(await shareCount(page)).toBe(0); expect(downloads).toHaveLength(0);
  } finally { await context.setOffline(false); await context.close(); }
});

for (const product of ["ยาง", "หัวมัน", "มันแห้ง"]) test(`${product}: offline baht kip mixed commit once and share real PDF without downloads`, async ({ browser }) => {
  const { page, context } = await open(browser); const downloads: string[] = []; page.on("download", file => downloads.push(file.suggestedFilename()));
  try {
    await recordPurchaseShares(page);
    for (const [index, mode] of ["บาท", "กีบ", "ผสม"].entries()) {
      const name = `Offline-${product}-${mode}-${Date.now()}`;
      const form = await fillPurchase(page, product, name);
      await context.setOffline(true);
      await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
      const payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
      await expect.poll(() => payment.evaluate(element => element.contains(document.activeElement))).toBe(true);
      expect(await payment.evaluate(element => element.matches(":modal"))).toBe(true);
      await page.keyboard.press("Shift+Tab");
      // Native dialog may hand focus to browser chrome (body), never a background app control.
      expect(await payment.evaluate(element => element.contains(document.activeElement) || document.activeElement === document.body)).toBe(true);
      await payment.getByRole("button", { name: "ปิด", exact: true }).focus();
      await page.keyboard.press("Tab");
      expect(await payment.evaluate(element => element.contains(document.activeElement))).toBe(true);
      expect(await queuedPurchases(page, name)).toHaveLength(0);
      await payment.getByRole("button", { name: `จ่าย${mode}`, exact: true }).click();
      if (mode === "ผสม") await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
      if (product === "ยาง" && mode === "ผสม") {
        await page.setViewportSize({ width: 375, height: 900 });
        mkdirSync("output/purchase-payment", { recursive: true });
        await page.screenshot({ path: "output/purchase-payment/mobile-payment.png", fullPage: true });
        expect(await payment.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      }
      await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
      await expect(payment).toHaveCount(0);
      await expect.poll(() => shareCount(page), { timeout: 15000 }).toBe(index + 1);
      const [event] = await queuedPurchases(page, name);
      expect(event.operation).toBe("create"); expect(event.serverSubmissionAttempted).toBe(false);
      expect(event.payload.currencyPayment).toMatchObject(mode === "บาท" ? { mode: "baht", baht: 10000, kip: 0 }
        : mode === "กีบ" ? { mode: "kip", baht: 0, kip: 6000000 } : { mode: "mixed", baht: 4000, kip: 3600000 });
      const file = await page.evaluate(i => Reflect.get(window, "purchaseFiles")[i] as { name: string; bytes: number[] }, index);
      expect(Buffer.from(file.bytes).subarray(0, 5).toString()).toBe("%PDF-"); expect(file.bytes.length).toBeGreaterThan(1000);
      mkdirSync("output/purchase-payment", { recursive: true });
      writeFileSync(`output/purchase-payment/${product}-${mode}.pdf`, Buffer.from(file.bytes));
      expect(downloads).toHaveLength(0);
      await context.setOffline(false);
      await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 45000 }).toBe("1");
      await expect.poll(() => queuedPurchases(page, name)).toHaveLength(0);
      expect(await shareCount(page)).toBe(index + 1);
    }
  } finally { await context.setOffline(false); await context.close(); }
});

test("cancel before payment creates nothing; share failure retries without saving or downloading; cancellation stays quiet", async ({ browser }) => {
  const { page, context } = await open(browser); const downloads: string[] = []; page.on("download", file => downloads.push(file.suggestedFilename()));
  try {
    await recordPurchaseShares(page);
    const name = `Retry-${Date.now()}`; const form = await fillPurchase(page, "ยาง", name);
    await context.setOffline(true);
    await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    let payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
    expect(await queuedPurchases(page, name)).toHaveLength(0);
    await expect(form.locator('input[name="customerName"]')).toHaveValue(name);
    await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(form.locator('input[name="customerName"]')).toBeVisible();
    expect(await queuedPurchases(page, name)).toHaveLength(0);
    await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await page.evaluate(() => Reflect.set(window, "shareOutcome", "fail"));
    await payment.getByRole("button", { name: "จ่ายบาท", exact: true }).click();
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    const retry = page.getByRole("dialog", { name: "แชร์ PDF บิลรับซื้อ", exact: true });
    await expect(retry).toBeVisible(); expect(await shareCount(page)).toBe(0);
    const [saved] = await queuedPurchases(page, name); expect(saved).toBeTruthy();
    await page.evaluate(() => Reflect.set(window, "shareOutcome", "success"));
    await retry.getByRole("button", { name: "แชร์ PDF อีกครั้ง" }).click(); await expect(retry).toHaveCount(0);
    expect(await shareCount(page)).toBe(1);
    expect((await queuedPurchases(page, name))[0].payload.commandId).toBe(saved.payload.commandId);
    const row = page.getByRole("row").filter({ hasText: name });
    await page.evaluate(() => Reflect.set(window, "shareOutcome", "cancel"));
    await row.getByRole("button", { name: /แชร์ PDF/ }).click();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "shareAttempts"))).toBe(3);
    await expect(page.getByRole("dialog", { name: "กำลังสร้าง PDF" })).toHaveCount(0);
    await expect(retry).toHaveCount(0); expect(await shareCount(page)).toBe(1);
    await page.evaluate(() => Reflect.set(window, "shareOutcome", "unsupported"));
    await row.getByRole("button", { name: /แชร์ PDF/ }).click();
    await expect(retry).toContainText("ไม่รองรับ"); expect(downloads).toHaveLength(0);
    await retry.getByRole("button", { name: "ปิด", exact: true }).click();
    await row.getByRole("button", { name: "การจ่าย", exact: true }).click();
    payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายกีบ", exact: true }).click();
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect(payment).toHaveCount(0);
    await expect.poll(async () => (await queuedPurchases(page, name))[0]?.payload.currencyPayment?.kip).toBe(6000000);
    expect((await queuedPurchases(page, name))[0].payload.commandId).toBe(saved.payload.commandId);
  } finally { await context.setOffline(false); await context.close(); }
});

test("edited bill shares latest allocation before sync; corrections and price approvals never share prematurely", async ({ browser }) => {
  const { page, context } = await open(browser); const downloads: string[] = []; page.on("download", file => downloads.push(file.suggestedFilename()));
  const name = `Edited-${Date.now()}`, changedName = `${name}-changed`;
  const process = () => sql(`select private.process_rubber_queue_batch(20,'${location}');`);
  try {
    await recordPurchaseShares(page);
    const form = await fillPurchase(page, "ยาง", name);
    await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    let payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect.poll(() => shareCount(page)).toBe(1);
    await expect.poll(() => { process(); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 45000 }).toBe("1");
    let row = page.getByRole("row").filter({ hasText: name });
    await expect(row.getByText("ซิงก์แล้ว", { exact: true })).toBeVisible();
    await context.setOffline(true);
    await expect(row.getByRole("button", { name: /ออนไลน์เพื่อแก้ไข/ }).first()).toBeDisabled();
    await context.setOffline(false);
    await row.getByRole("button", { name: "แก้ไข", exact: true }).click();
    const edit = page.getByRole("dialog"); await edit.locator('input[name="customerName"]').fill(changedName);
    await edit.locator("table").first().locator("tbody tr").first().locator("input").nth(4).fill("9");
    await edit.locator("table").first().locator("tbody tr").first().locator("input").nth(4).blur();
    await page.route("**/api/lanflow/rubber-bills/command-context?**", route => route.abort());
    await edit.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
    await expect(payment).toContainText("3,000,000 กีบ");
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect.poll(() => shareCount(page)).toBe(2);
    expect(sql(`select net_total from public.rubber_bills where location_id='${location}' and customer_name='${name}'`)).toBe("10000.00");
    expect((await queuedPurchases(page, changedName))[0].payload.currencyPayment?.kip).toBe(3000000);
    await page.unroute("**/api/lanflow/rubber-bills/command-context?**");
    await expect.poll(() => { process(); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${changedName}' and net_total=9000`); }, { timeout: 45000 }).toBe("1");
    row = page.getByRole("row").filter({ hasText: changedName });
    await expect(row.getByText("ซิงก์แล้ว", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: "การจ่าย", exact: true }).click();
    payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายกีบ", exact: true }).click();
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click(); await expect(payment).toHaveCount(0);
    await expect.poll(() => { process(); return sql(`select count(*) from public.rubber_bill_approval_requests where location_id='${location}' and proposed_payload->>'customerName'='${changedName}' and request_status='pending' and matched_reasons @> array['currency_correction']::text[]`); }, { timeout: 45000 }).toBe("1");
    expect(await shareCount(page)).toBe(2);
    expect(sql(`select currency_payment->>'kip' from public.rubber_bills where location_id='${location}' and customer_name='${changedName}'`)).toBe("3000000");
    const expensive = await fillPurchase(page, "ยาง", `${name}-approval`);
    await expensive.locator("table").first().locator("tbody tr").first().locator("input").nth(4).fill("99");
    await expensive.locator("table").first().locator("tbody tr").first().locator("input").nth(4).blur();
    await expensive.getByRole("button", { name: "ส่งขออนุมัติ", exact: true }).click();
    payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายบาท", exact: true }).click();
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click(); await expect(payment).toHaveCount(0);
    await expect.poll(() => { process(); return sql(`select count(*) from public.rubber_bill_approval_requests where location_id='${location}' and proposed_payload->>'customerName'='${name}-approval' and request_status='pending'`); }, { timeout: 45000 }).toBe("1");
    expect(await shareCount(page)).toBe(2); expect(downloads).toHaveLength(0);
  } finally { await context.setOffline(false); await context.close(); cleanupApprovalFixtures(name); }
});

test("hidden currency UI retains direct baht purchase and zero edits reconcile their allocation", async ({ browser }) => {
  const { page, context } = await open(browser); const endpoint = `/api/lanflow/admin/locations/${location}/kip-settings`;
  const name = `Hidden-payment-${Date.now()}`;
  try {
    const settings = (await (await page.request.get(endpoint)).json()).settings;
    expect((await page.request.patch(endpoint, { data: { ...settings, visible: false } })).status()).toBe(200);
    await page.reload(); await recordPurchaseShares(page);
    const source = await fillPurchase(page, "ยาง", name);
    await source.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    await expect(source).toHaveCount(0); await expect.poll(() => shareCount(page)).toBe(1);
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 45000 }).toBe("1");
    const visibleSettings = (await (await page.request.get(endpoint)).json()).settings;
    expect((await page.request.patch(endpoint, { data: { ...visibleSettings, visible: true } })).status()).toBe(200);
    await page.reload(); await recordPurchaseShares(page);
    await page.getByRole("button", { name: /^บิลยาง(?: มีงานที่จัดการได้ \d+ รายการ)?$/ }).click();
    let row = page.getByRole("row").filter({ hasText: name });
    await row.getByRole("button", { name: "การจ่าย", exact: true }).click();
    const payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายกีบ", exact: true }).click();
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select currency_payment->>'kip' from public.rubber_bills where location_id='${location}' and customer_name='${name}'`); }, { timeout: 45000 }).toBe("6000000");
    row = page.getByRole("row").filter({ hasText: name }); await expect(row.getByText("ซิงก์แล้ว", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: "แก้ไข", exact: true }).click();
    const edit = page.getByRole("dialog");
    await edit.locator("table").first().locator("tbody tr").first().locator("input").nth(4).fill("0");
    await edit.locator("table").first().locator("tbody tr").first().locator("input").nth(4).blur();
    await edit.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    await expect(edit).toHaveCount(0);
    await expect.poll(() => { sql(`select private.process_rubber_queue_batch(20,'${location}');`); return sql(`select count(*) from public.rubber_bills where location_id='${location}' and customer_name='${name}' and net_total=0 and currency_payment->>'mode'='baht' and currency_payment->>'kip'='0'`); }, { timeout: 45000 }).toBe("1");
    expect(await shareCount(page)).toBe(1); // First payment only; zero amount never auto-shares.
  } finally {
    cleanupZeroPurchaseFixtures(name);
    const settings = (await (await page.request.get(endpoint)).json()).settings;
    await page.request.patch(endpoint, { data: { ...settings, visible: true } });
    await context.close();
  }
});

test("failed local commit keeps payment draft; a same-tick double confirmation commits once", async ({ browser }) => {
  const { page, context } = await open(browser); const name = `Local-failure-${Date.now()}`;
  try {
    await recordPurchaseShares(page);
    const form = await fillPurchase(page, "มันแห้ง", name);
    await context.setOffline(true); await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    const payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายผสม", exact: true }).click(); await payment.getByLabel("ยอดจ่าย (บาท)").fill("4000");
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (value, key) {
        const request = original.call(this, value, key);
        if (this.name === "sync_queue") { IDBObjectStore.prototype.add = original; this.transaction.abort(); }
        return request;
      };
    });
    const confirm = payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true });
    await confirm.click(); await expect(payment.getByRole("alert")).toBeVisible();
    expect(await queuedPurchases(page, name)).toHaveLength(0); expect(await shareCount(page)).toBe(0);
    await expect(payment.getByLabel("ยอดจ่าย (บาท)")).toHaveValue("4000");
    // Deliberate same-task race: React has not yet rerendered the disabled button.
    await confirm.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await expect(payment).toHaveCount(0); await expect.poll(() => shareCount(page)).toBe(1);
    const events = await queuedPurchases(page, name); expect(events).toHaveLength(1); expect(events[0].payload.currencyPayment?.kip).toBe(3600000);
  } finally { await context.setOffline(false); await context.close(); }
});

test("a second tab starting submission prevents payment from replacing its open snapshot", async ({ browser }) => {
  const { page, context } = await open(browser); const name = `Two-tabs-${Date.now()}`;
  try {
    await recordPurchaseShares(page);
    const second = await context.newPage(); await second.goto("/");
    await expect(second.getByRole("button", { name: "รับ-จ่าย", exact: true })).toBeVisible();
    const form = await fillPurchase(page, "ยาง", name);
    await context.setOffline(true); await form.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    let payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายบาท", exact: true }).click();
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect.poll(() => shareCount(page)).toBe(1);
    const [before] = await queuedPurchases(page, name);
    await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "การจ่าย", exact: true }).click();
    payment = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
    await payment.getByRole("button", { name: "จ่ายกีบ", exact: true }).click();
    // The other tab advances the actual shared IndexedDB state at the uploader boundary.
    await second.evaluate(id => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("lanflow_sync_db"); request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction("sync_queue", "readwrite"), store = tx.objectStore("sync_queue"), read = store.get(id);
        read.onsuccess = () => store.put({ ...read.result, serverSubmissionAttempted: true });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => { db.close(); reject(tx.error); };
      };
    }), before.queueId);
    await payment.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
    await expect(payment.getByRole("alert")).toContainText("ถูกเปลี่ยน");
    const [after] = await queuedPurchases(page, name);
    expect(after.payload).toEqual(before.payload); expect(after.serverSubmissionAttempted).toBe(true);
    expect(await shareCount(page)).toBe(1);
  } finally { await context.close(); }
});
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
    const startingCount = page.waitForResponse(response => response.url().endsWith("/api/lanflow/cash-counts/session") && response.request().method() === "POST");
    await page.getByRole("button", { name: "เริ่มนับเงิน", exact: true }).click();
    const countResponse = await startingCount; expect(countResponse.status(), await countResponse.text()).toBe(200);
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
