import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { individualTestSql as sql, individualTestTarget, individualContainer } from "./support/individual-bonus-target";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";
import { confirmCurrentBranchIfRequired } from "./helpers/select-app-location";
import { waitForBillIssuer } from "./helpers/wait-bill-issuer";
import { readFileSync } from "node:fs";
import { selectAppLocation } from "./helpers/select-app-location";

if (individualContainer !== "supabase_db_lanflow-purchase-product-test") throw new Error("Purchase tests require their dedicated disposable stack");
const target = individualTestTarget();
const admin = createClient(target.url, target.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const actor = "ca010000-0000-4000-8000-000000000099", branch = "ca020000-0000-4000-8000-000000000099";
const password = "Purchase-product-test!2026";

test.beforeAll(async () => {
  sql(`begin;set local app.history_retention_cleanup='on';
    delete from public.rubber_bill_approval_requests where location_id='${branch}';
    delete from public.rubber_bills where location_id='${branch}';
    delete from private.rubber_queue_jobs where location_id='${branch}';
    update public.rubber_bill_approval_settings set central_price=0,configured_price=0,central_price_revision=1
      where product_type='cassava';commit;`);
  const existing = await admin.auth.admin.getUserById(actor);
  const created = existing.data.user ? existing : await admin.auth.admin.createUser({ id: actor, phone: "+66899102099", password, phone_confirm: true,
    user_metadata: { name: "Purchase browser manager", lanflow_password_copy_version: actor }, app_metadata: { lanflow_role: "admin" } });
  if (created.error) throw created.error;
  sql(`insert into public.locations(id,name,code,is_active) values('${branch}','Purchase browser branch','CPBR',true) on conflict do nothing;
    insert into public.profiles(id,phone,name,role,is_active) values('${actor}','0899102099','Purchase browser manager','admin',true) on conflict do nothing;
    update public.profiles set role='admin',is_active=true,can_access_super_admin_features=true,
      current_password_plaintext='${password}',current_password_auth_version='${actor}' where id='${actor}';
    insert into public.user_locations(user_id,location_id,is_primary) values('${actor}','${branch}',true) on conflict do nothing;`);
});

async function open(browser: Browser, width = 1280, today?: string) {
  const cookies = new Map<string, string>();
  const auth = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: {
    getAll: () => [], setAll: (rows: Array<{ name: string; value: string }>) => rows.forEach(row => cookies.set(row.name, row.value)),
  } });
  const login = await auth.auth.signInWithPassword({ phone: "+66899102099", password }); if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", viewport: { width, height: 1000 },
    storageState: { cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" as const })), origins: [] } });
  const page = await context.newPage();
  if (today) {
    await page.clock.setFixedTime(new Date(today));
    await page.addInitScript(id => localStorage.setItem(`lanflow:rubber-weight-alert:last-checked:v1:${id}`, String(Date.now())), actor);
  }
  await installThresholdAlertHandler(page); await page.goto("/");
  await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toBeVisible();
  return { page, context };
}

async function purchasePage(page: Page, product: "rubber" | "cassava") {
  await page.getByRole("button", { name: product === "cassava" ? "บิลหัวมัน" : "บิลยาง", exact: true }).click();
  await expect(page.getByRole("button", { name: product === "cassava" ? "เพิ่มบิลหัวมัน" : "เพิ่มบิลยาง", exact: true })).toBeVisible();
}

async function createBill(page: Page, product: "rubber" | "cassava", name: string) {
  await purchasePage(page, product);
  await page.getByRole("button", { name: product === "cassava" ? "เพิ่มบิลหัวมัน" : "เพิ่มบิลยาง", exact: true }).click();
  await confirmCurrentBranchIfRequired(page);
  const modal = page.getByRole("dialog", { name: product === "cassava" ? "บิลหัวมัน" : "บิลเครื่องชั่งเล็ก", exact: true });
  await modal.locator('input[name="customerName"]').fill(name);
  const inputs = modal.locator("table").first().locator("tbody tr").first().locator("input");
  await inputs.nth(1).fill("100"); await inputs.nth(4).fill("2"); await inputs.nth(4).blur();
  await expect(modal.getByRole("button", { name: "บันทึกบิล", exact: true })).toBeEnabled();
  await modal.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
  await expect(modal).toBeHidden();
}

test("real product routes isolate prices and lists and retain shared authorization", async ({ browser }) => {
  const guest = await browser.newContext();
  for (const path of ["cassava-bills/feed", "cassava-bills/approval-groups", "cassava-exports"]) {
    expect((await guest.request.get(`http://127.0.0.1:3007/api/lanflow/${path}`)).status()).toBe(401);
  }
  expect((await guest.request.post("http://127.0.0.1:3007/api/lanflow/cassava-bills", { data: {} })).status()).toBe(401);
  await guest.close();
  const { page, context } = await open(browser);
  const receiptCursor = (product: "rubber" | "cassava") => Buffer.from(JSON.stringify({
    version: 1, ownerUserId: actor, destinationLocationId: branch, search: "", sameLocation: true,
    verifiedAt: "2026-12-02T00:00:00Z", id: branch, ...(product === "cassava" ? { productType: product } : {}),
  })).toString("base64url");
  for (const product of ["rubber", "cassava"] as const) {
    const url = `/api/lanflow/${product}-bills/branch-receipts?destinationLocationId=${branch}&cursor=`;
    expect((await page.request.get(url + receiptCursor(product))).status()).toBe(200);
    expect((await page.request.get(url + receiptCursor(product === "rubber" ? "cassava" : "rubber"))).status()).toBe(400);
    const contextUrl = `/api/lanflow/${product}-bills/command-context?`;
    for (const clientTempId of ["x".repeat(512), "📋".repeat(512)]) {
      expect((await page.request.get(contextUrl + new URLSearchParams({ locationId: branch, clientTempId }))).status()).toBe(200);
    }
    for (const clientTempId of ["x\u0000y", "x".repeat(513), "📋".repeat(513)]) {
      expect((await page.request.get(contextUrl + new URLSearchParams({ locationId: branch, clientTempId }))).status()).toBe(400);
    }
  }
  const initial = await page.request.get("/api/lanflow/cassava-bills/approval-groups"); expect(initial.status()).toBe(200);
  const cassava = await initial.json(); expect(cassava.centralPrice.value).toBe(0);
  const rubber = await (await page.request.get("/api/lanflow/rubber-bills/approval-groups")).json();
  const blocked = await page.request.get(`/api/lanflow/cassava-bills/approval-settings?locationId=${branch}`); expect(blocked.status()).toBe(409);
  await page.getByRole("button", { name: "ตั้งค่าและอนุมัติบิลหัวมัน", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "ตั้งค่าและอนุมัติบิลหัวมัน", exact: true });
  await expect(settings.getByText("ยังไม่ตั้งค่า", { exact: true }).first()).toBeVisible();
  await settings.getByLabel("ราคากลางใหม่", { exact: true }).fill("2");
  await settings.getByRole("button", { name: "เปลี่ยนราคากลาง", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ยืนยันเปลี่ยนราคากลาง?", exact: true }).getByRole("button", { name: "ยืนยันราคากลาง", exact: true }).click();
  await expect(settings.getByLabel("ราคากลางใหม่", { exact: true })).toHaveValue("");
  await settings.getByRole("button", { name: "ปิด", exact: true }).click();
  const after = await (await page.request.get("/api/lanflow/rubber-bills/approval-groups")).json(); expect(after.centralPrice).toEqual(rubber.centralPrice);
  const policy = await page.request.get(`/api/lanflow/cassava-bills/approval-settings?locationId=${branch}`); expect(policy.status()).toBe(200);
  expect((await policy.json()).centralPrice).toBe(2);
  expect((await page.request.get(`/api/lanflow/cassava-exports?locationId=${branch}`)).status()).toBe(200);
  await purchasePage(page, "cassava");
  for (const label of ["อ่านใบชั่ง (OCR)", "บัตรคิว", "คิวกำหนดเอง", "จับเวลา"]) await expect(page.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth,
      elements: [...document.querySelectorAll<HTMLElement>("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && e.scrollWidth > e.clientWidth)
        .slice(0, 12).map(e => ({ tag: e.tagName, class: e.className, width: e.getBoundingClientRect().width, right: e.getBoundingClientRect().right })) }));
    await page.screenshot({ path: `test-results/purchase-product/cassava-${width}.png`, fullPage: true });
    expect(overflow.scroll, JSON.stringify(overflow)).toBeLessThanOrEqual(width);
  }
  await page.screenshot({ path: "test-results/purchase-product/cassava-desktop.png", fullPage: true });
  await context.close();
});

test("offline PWA persists mixed-product outbox on reload and syncs shared consecutive numbers", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, context } = await open(browser);
  const pageErrors: string[] = []; page.on("pageerror", e => pageErrors.push(e.message));
  await purchasePage(page, "cassava"); await waitForBillIssuer(page, branch);
  await expect.poll(() => page.request.get(`/api/lanflow/cassava-bills/approval-settings?locationId=${branch}`).then(r => r.status())).toBe(200);
  await purchasePage(page, "rubber");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  // Let the existing readiness worker finish precaching the shared form and app shell.
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length), { timeout: 30_000 }).toBeGreaterThan(0);
  await context.setOffline(true);
  await createBill(page, "rubber", "Purchase offline rubber one");
  await createBill(page, "cassava", "Purchase offline cassava");
  await createBill(page, "rubber", "Purchase offline rubber two");
  const queued = await page.evaluate(() => new Promise<Array<{ payload: Record<string, any> }>>((resolve, reject) => {
    const request = indexedDB.open("lanflow_sync_db"); request.onerror = () => reject(request.error);
    request.onsuccess = () => { const db = request.result, tx = db.transaction("sync_queue"), read = tx.objectStore("sync_queue").getAll();
      tx.oncomplete = () => { db.close(); resolve(read.result); }; };
  }));
  expect(queued).toHaveLength(3);
  expect(queued.map(e => e.payload.productType ?? "rubber")).toEqual(["rubber", "cassava", "rubber"]);
  expect(queued.map(e => e.payload.billNumbering.sequence)).toEqual([1, 2, 3]);
  const secondTab = await context.newPage(); await installThresholdAlertHandler(secondTab); await secondTab.goto("/");
  await Promise.all([
    createBill(page, "cassava", "Purchase offline cassava other tab race"),
    createBill(secondTab, "rubber", "Purchase offline rubber other tab race"),
  ]);
  await secondTab.close();
  await page.reload(); await purchasePage(page, "cassava");
  await expect(page.getByText("Purchase offline cassava", { exact: true })).toBeVisible();
  await expect(page.getByText("Purchase offline rubber one", { exact: true })).toHaveCount(0);
  const pdf = page.waitForEvent("download");
  await page.getByRole("row").filter({ has: page.getByText("Purchase offline cassava", { exact: true }) })
    .getByRole("button", { name: "แชร์ PDF ใบรับซื้อหัวมัน", exact: true }).click();
  const download = await pdf;
  expect(download.suggestedFilename()).toContain("LanFlow-cassava-bill");
  await download.saveAs("output/cassava-implementation/cassava-offline.pdf");
  expect(readFileSync("output/cassava-implementation/cassava-offline.pdf").subarray(0, 5).toString()).toBe("%PDF-");
  await context.setOffline(false);
  await expect.poll(() => sql(`select count(*) from public.rubber_bills where location_id='${branch}' and record_status='active'`), { timeout: 60_000 }).toBe("5");
  expect(sql(`select string_agg(product_type,',' order by local_bill_no) from public.rubber_bills where location_id='${branch}'`)).toMatch(/^rubber,cassava,rubber,(cassava,rubber|rubber,cassava)$/);
  expect(sql(`select count(distinct server_bill_no) from public.rubber_bills where location_id='${branch}'`)).toBe("5");
  expect(pageErrors).toEqual([]);
  const feed = await page.request.get(`/api/lanflow/income-expense/feed?locationId=${branch}`);
  expect(feed.status()).toBe(200);
  const daily = (await feed.json()).rows.filter((row: { relationSourceType?: string }) => row.relationSourceType === "rubber_bill_daily");
  expect(daily).toHaveLength(2);
  expect(daily.map((row: { productType: string }) => row.productType).sort()).toEqual(["cassava", "rubber"]);
  expect(daily.reduce((sum: number, row: { cost: number }) => sum + row.cost, 0)).toBe(1000);
  await page.screenshot({ path: "test-results/purchase-product/cassava-after-sync.png", fullPage: true });
  await context.close();
});

for (const dried of [false, true]) test(`actual bonus UI reviews and confirms one result with ${dried ? "three" : "two"} separate product rates`, async ({ browser }) => {
  const fixture = readFileSync(`supabase/tests/${dried ? "dried_cassava_test.sql" : "purchase_product_integration_test.sql"}`, "utf8")
    .split(dried ? "-- Forward contracts and legacy compatibility." : "create temp table product_bonus_input")[0]
    .replaceAll("ba0", "bb0")
    .replace(/(insert into public\.(?:locations|profiles|user_locations)[^;]+);/g, "$1 on conflict do nothing;");
  const employee = "bb010000-0000-4000-8000-000000000002", location = "bb020000-0000-4000-8000-000000000001";
  sql(fixture + "commit;");
  const { page, context } = await open(browser, 390, "2020-01-15T12:00:00+07:00");
  try {
    await selectAppLocation(page, location);
    await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(employee);
    await page.getByLabel("กำหนดวันให้สาขา").selectOption(location);
    await page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true }).click();
    await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
    for (const [product, rate] of [["ยางพารา", "0.03"], ["หัวมัน", "0.1"], ...(dried ? [["มันแห้ง", "0.2"]] : [])]) {
      const section = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: `Individual A · ${product}`, exact: true }) });
      for (const [label, value] of [["อัตราโบนัสต่อกิโลกรัม (บาท)", rate], ["เป้าน้ำหนักลดลง (%)", "2"],
        ["เป้าอายุสินค้า (วัน)", "4"], ["สัดส่วนน้ำหนักลดลง (%)", "70"], ["สัดส่วนอายุสินค้า (%)", "30"]]) {
        await section.getByLabel(label, { exact: true }).fill(value); await section.getByLabel(label, { exact: true }).blur();
      }
    }
    await page.getByLabel("เงินนับครบต่อวัน (บาท)", { exact: true }).fill("10");
    await page.getByLabel("เงินนับครบต่อวัน (บาท)", { exact: true }).blur();
    await page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click();
    const amount = dried ? 340 : 140;
    await expect(page.getByText(`ยอดโบนัสรวม ${amount}.00 บาท`, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/purchase-product/combined-bonus-mobile.png", fullPage: true });
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
    expect(Number(sql(`select snapshot->>'amount' from public.individual_bonuses where profile_id='${employee}'`))).toBe(amount);
    await page.getByText(`บิลรับซื้อและผลส่งออก (${dried ? 3 : 2})`, { exact: true }).click();
    const exportNo = dried ? "REX-DRIED-10" : "REX-CASSAVA-10";
    await page.getByRole("button", { name: `เปิด ${exportNo}`, exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText(exportNo);
    await expect(page.getByRole("dialog")).toContainText(`มูลค่า${dried ? "มันแห้ง" : "หัวมัน"}`);
  } finally {
    await context.close().catch(() => {});
    sql(`begin;select set_config('request.jwt.claim.sub','${actor}',true);
      update public.rubber_bill_approval_settings set central_price_updated_by_user_id=null,updated_by_user_id=null where product_type in('cassava','dried_cassava');
      delete from public.individual_bonuses where profile_id='${employee}';
      delete from public.cash_counts where id::text like 'bb070000%';delete from public.cash_count_sessions where id::text like 'bb090000%';
      delete from public.rubber_export_items where export_id::text like 'bb030000%';delete from public.rubber_exports where id::text like 'bb030000%';
      delete from public.report_items where id::text like 'bb060000%';delete from public.report_batches where id::text like 'bb050000%';
      delete from public.rubber_bills where id::text like 'bb040000%';delete from public.time_payroll_attendance_exceptions where profile_id::text like 'bb010000%';
      delete from public.time_payroll_active_periods where profile_id::text like 'bb010000%';
      set constraints all immediate;
      delete from public.dashboard_money_events where location_id::text like 'bb020000%';
      delete from public.dashboard_branch_snapshots where location_id::text like 'bb020000%';
      delete from public.user_locations where user_id::text like 'bb010000%';
      delete from public.profiles where id::text like 'bb010000%';delete from public.locations where id::text like 'bb020000%';commit;`);
  }
});
