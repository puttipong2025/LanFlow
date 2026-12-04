import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { individualTestSql as sql, individualTestTarget, individualContainer } from "./support/individual-bonus-target";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";
import { confirmCurrentBranchIfRequired, selectAppLocation } from "./helpers/select-app-location";
import { waitForBillIssuer } from "./helpers/wait-bill-issuer";
import { readFileSync } from "node:fs";

if (individualContainer !== "supabase_db_lanflow-purchase-product-test") throw new Error("Disposable purchase stack required");
const target = individualTestTarget();
const admin = createClient(target.url, target.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const actor = "dc010000-0000-4000-8000-000000000001", branch = "dc020000-0000-4000-8000-000000000001";
const password = "Dried-browser!2026";
const endpoint = `/api/lanflow/admin/locations/${branch}/purchase-ui`;
const labels = { rubber: "ยาง", cassava: "หัวมัน", dried_cassava: "มันแห้ง" };
type Product = keyof typeof labels;
const path = (product: Product) => product === "dried_cassava" ? "dried-cassava" : product;

test.describe.serial("dried cassava real application", () => {
  test.beforeAll(async () => {
    sql(`begin;set local app.history_retention_cleanup='on';
      delete from public.rubber_bill_approval_requests where location_id='${branch}';
      delete from public.rubber_bills where location_id='${branch}';
      delete from private.rubber_queue_jobs where location_id='${branch}';commit;`);
    const existing = await admin.auth.admin.getUserById(actor);
    if (!existing.data.user) {
      const created = await admin.auth.admin.createUser({ id: actor, phone: "+66899105001", password, phone_confirm: true,
        user_metadata: { name: "Dried manager", lanflow_password_copy_version: actor }, app_metadata: { lanflow_role: "admin" } });
      if (created.error) throw created.error;
    }
    sql(`insert into public.locations(id,name,code,is_active) values('${branch}','Dried browser branch','DRY',true) on conflict do nothing;
      insert into public.profiles(id,phone,name,role,is_active) values('${actor}','0899105001','Dried manager','admin',true) on conflict do nothing;
      update public.profiles set can_access_super_admin_features=true,current_password_plaintext='${password}',current_password_auth_version=id::text where id='${actor}';
      insert into public.user_locations(user_id,location_id,is_primary) values('${actor}','${branch}',true) on conflict do nothing;
      update public.locations set show_rubber_ui=true,show_cassava_ui=true,show_dried_cassava_ui=false,purchase_ui_revision=purchase_ui_revision+1 where id='${branch}';
      update public.rubber_bill_approval_settings set central_price=0,configured_price=0,central_price_revision=1 where product_type='dried_cassava';`);
  });

  async function open(browser: Browser, width = 1280) {
    const cookies = new Map<string, string>();
    const auth = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: {
      getAll: () => [], setAll: (rows: Array<{ name: string; value: string }>) => rows.forEach(row => cookies.set(row.name, row.value)),
    } });
    const login = await auth.auth.signInWithPassword({ phone: "+66899105001", password }); if (login.error) throw login.error;
    const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", viewport: { width, height: 1000 }, storageState: {
      cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" as const })), origins: [],
    } });
    const page = await context.newPage();
    await page.addInitScript(id => localStorage.setItem(`lanflow:rubber-weight-alert:last-checked:v1:${id}`, String(Date.now())), actor);
    await installThresholdAlertHandler(page); await page.goto("/");
    await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toBeVisible();
    await selectAppLocation(page, branch);
    return { page, context };
  }

  async function createBill(page: Page, product: Product, name: string) {
    await page.getByRole("button", { name: `บิล${labels[product]}`, exact: true }).click();
    await page.getByRole("button", { name: `เพิ่มบิล${labels[product]}`, exact: true }).click();
    await confirmCurrentBranchIfRequired(page);
    const modal = page.getByRole("dialog", { name: product === "rubber" ? "บิลเครื่องชั่งเล็ก" : `บิล${labels[product]}`, exact: true });
    await modal.locator('input[name="customerName"]').fill(name);
    const inputs = modal.locator("table").first().locator("tbody tr").first().locator("input");
    await inputs.nth(1).fill("100"); await inputs.nth(4).fill("2"); await inputs.nth(4).blur();
    await expect(modal.locator('input[name="customerName"]')).toHaveValue(name);
    await expect(modal.getByRole("button", { name: "บันทึกบิล", exact: true })).toBeEnabled();
    await modal.getByRole("button", { name: "บันทึกบิล", exact: true }).click();
    await expect(modal).toBeHidden();
  }

  test("hidden default, independent readiness, legacy saves, and authenticated aliases", async ({ browser }) => {
    const guest = await browser.newContext();
    for (const route of ["dried-cassava-bills/feed", "dried-cassava-bills/approval-groups", "dried-cassava-exports"]) {
      expect((await guest.request.get(`http://127.0.0.1:3007/api/lanflow/${route}`)).status()).toBe(401);
    }
    await guest.close();
    const { page, context } = await open(browser);
    await expect(page.getByRole("button", { name: "บิลมันแห้ง", exact: true })).toHaveCount(0);
    expect((await page.request.get(`/api/lanflow/dried-cassava-bills/approval-settings?locationId=${branch}`)).status()).toBe(409);
    await page.getByRole("button", { name: "ตั้งค่าและอนุมัติบิลมันแห้ง", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "ตั้งค่าและอนุมัติบิลมันแห้ง", exact: true });
    await settings.getByLabel("ราคากลางใหม่", { exact: true }).fill("2");
    await settings.getByRole("button", { name: "เปลี่ยนราคากลาง", exact: true }).click();
    await page.getByRole("alertdialog", { name: "ยืนยันเปลี่ยนราคากลาง?", exact: true }).getByRole("button", { name: "ยืนยันราคากลาง", exact: true }).click();
    await expect(settings.getByLabel("ราคากลางใหม่", { exact: true })).toHaveValue("");
    await settings.getByRole("button", { name: "ปิด", exact: true }).click();
    const current = (await (await page.request.get(endpoint)).json()).purchaseUi;
    const saved = await page.request.patch(endpoint, { data: { ...current, dried_cassava: true } }); expect(saved.status(), await saved.text()).toBe(200);
    const receipt = (await saved.json()).purchaseUi;
    expect((await page.request.patch(endpoint, { data: { rubber: true, cassava: true, revision: receipt.revision } })).status()).toBe(200);
    expect((await (await page.request.get(endpoint)).json()).purchaseUi.dried_cassava).toBe(true);
    await page.reload();
    for (let mask = 0; mask < 8; mask++) {
      const prior = (await (await page.request.get(endpoint)).json()).purchaseUi;
      const flags = { rubber: !!(mask & 1), cassava: !!(mask & 2), dried_cassava: !!(mask & 4), revision: prior.revision };
      expect((await page.request.patch(endpoint, { data: flags })).status()).toBe(200);
      await page.reload();
      for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
        await expect(page.getByRole("button", { name: `บิล${labels[product]}`, exact: true })).toHaveCount(flags[product] ? 1 : 0);
      }
    }
    for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
      const response = await page.request.get(`/api/lanflow/${path(product)}-bills/feed?locationId=${branch}`);
      expect(response.status(), await response.text()).toBe(200);
      expect((await page.request.get(`/api/lanflow/${path(product)}-exports?locationId=${branch}`)).status()).toBe(200);
    }
    await page.getByRole("button", { name: "บิลมันแห้ง", exact: true }).click();
    await expect(page.getByRole("button", { name: "เพิ่มบิลมันแห้ง", exact: true })).toBeVisible();
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const titleBox = await page.locator(".landscape-compact-identity h1").evaluate(element => {
        const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect().toJSON();
      });
      const statusBox = await page.locator('.landscape-compact-identity [role="status"]').boundingBox();
      expect(titleBox && statusBox && (titleBox.y + titleBox.height <= statusBox.y || statusBox.y + statusBox.height <= titleBox.y || titleBox.x + titleBox.width <= statusBox.x || statusBox.x + statusBox.width <= titleBox.x)).toBe(true);
      await page.screenshot({ path: `output/dried-cassava/dried-${width}.png`, fullPage: true });
    }
    await context.close();
  });

  test("three-product offline PWA retains shared numbering and dried PDF through reload", async ({ browser }) => {
    test.setTimeout(180_000);
    sql(`update public.rubber_bill_approval_settings set central_price=2,configured_price=2 where product_type in('rubber','cassava');`);
    const { page, context } = await open(browser);
    for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
      await page.getByRole("button", { name: `บิล${labels[product]}`, exact: true }).click();
      await waitForBillIssuer(page, branch);
      await expect.poll(() => page.request.get(`/api/lanflow/${path(product)}-bills/approval-settings?locationId=${branch}`).then(r => r.status())).toBe(200);
      const cacheKey = `lanflow:rubber-bill-approval-settings:v4:${branch}${product === "rubber" ? "" : `:${product}`}`;
      await expect.poll(() => page.evaluate(key => localStorage.getItem(key), cacheKey)).not.toBeNull();
    }
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await createBill(page, "rubber", "Dried test rubber");
    await createBill(page, "cassava", "Dried test head");
    await createBill(page, "dried_cassava", "Dried test dried");
    const queued = await page.evaluate(() => new Promise<Array<{ payload: Record<string, any> }>>((resolve, reject) => {
      const request = indexedDB.open("lanflow_sync_db"); request.onerror = () => reject(request.error);
      request.onsuccess = () => { const db = request.result, tx = db.transaction("sync_queue"), read = tx.objectStore("sync_queue").getAll(); tx.oncomplete = () => { db.close(); resolve(read.result); }; };
    }));
    expect(queued.map(e => e.payload.productType ?? "rubber")).toEqual(["rubber", "cassava", "dried_cassava"]);
    expect(queued.map(e => e.payload.billNumbering.sequence)).toEqual([1, 2, 3]);
    await page.reload();
    await page.getByRole("button", { name: "บิลมันแห้ง", exact: true }).click();
    await expect(page.getByText("Dried test dried", { exact: true })).toBeVisible();
    await expect(page.getByText("Dried test head", { exact: true })).toHaveCount(0);
    const pdf = page.waitForEvent("download");
    await page.getByRole("row").filter({ has: page.getByText("Dried test dried", { exact: true }) }).getByRole("button", { name: "แชร์ PDF ใบรับซื้อมันแห้ง", exact: true }).click();
    const download = await pdf; expect(download.suggestedFilename()).toContain("LanFlow-dried_cassava-bill");
    await download.saveAs("output/dried-cassava/dried-offline.pdf");
    expect(readFileSync("output/dried-cassava/dried-offline.pdf").subarray(0, 5).toString()).toBe("%PDF-");
    await context.setOffline(false);
    await expect.poll(() => sql(`select count(*) from public.rubber_bills where location_id='${branch}' and record_status='active'`), { timeout: 60_000 }).toBe("3");
    expect(sql(`select string_agg(product_type,',' order by local_bill_no) from public.rubber_bills where location_id='${branch}'`)).toBe("rubber,cassava,dried_cassava");
    await context.close();
  });

  test("real WEX rejects invalid cursors and offline restart preserves dried after an old tab overwrites the same revision", async ({ browser }) => {
    test.setTimeout(180_000);
    const { page, context } = await open(browser);
    try {
      const current = (await (await page.request.get(endpoint)).json()).purchaseUi;
      const saved = await page.request.patch(endpoint, { data: { ...current, dried_cassava: true } });
      expect(saved.status()).toBe(200);
      const flags = (await saved.json()).purchaseUi;
      await page.reload();
      await expect(page.getByRole("button", { name: "บิลมันแห้ง", exact: true })).toBeVisible();
      for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
        const cursor = (createdAt: string) => Buffer.from(JSON.stringify({ version: 1,
          ...(product === "rubber" ? {} : { productType: product }), ownerUserId: actor, locationId: branch,
          createdAt, id: "dc030000-0000-4000-8000-000000000001" })).toString("base64url");
        for (const at of ["2026-12-04T00:00:00.123456Z", "2026-02-31T00:00:00.123456Z", "Fri, 04 Dec 2026 00:00:00 GMT"]) {
          const response = await page.request.get(`/api/lanflow/export-vehicle-weigh-bills?${new URLSearchParams({ locationId: branch, cursor: cursor(at) })}`,
            { headers: { "X-Lanflow-Product": product } });
          expect(response.status(), await response.text()).toBe(at.startsWith("2026-12-04") ? 200 : 400);
          expect(response.headers()["cache-control"]).toContain("no-store");
        }
      }
      await expect.poll(() => page.evaluate(({ actor, branch, revision }) =>
        localStorage.getItem(`lanflow:purchase-ui:${actor}:${branch}:dried_cassava:${revision}`), { actor, branch, revision: flags.revision })).not.toBeNull();
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      await page.evaluate(({ actor, branch, flags }) => {
        const legacy = { rubber: flags.rubber, cassava: flags.cassava, revision: flags.revision };
        localStorage.setItem(`lanflow:purchase-ui:${actor}:${branch}:${flags.revision}`, JSON.stringify(legacy));
        const key = `lanflow_bootstrap_cache:${actor}`, snapshot = JSON.parse(localStorage.getItem(key)!);
        snapshot.locations = snapshot.locations.map((location: { id: string; purchaseUi: unknown }) =>
          location.id === branch ? { ...location, purchaseUi: legacy } : location);
        localStorage.setItem(key, JSON.stringify(snapshot));
      }, { actor, branch, flags });
      await context.setOffline(true);
      await page.reload();
      await expect(page.getByRole("button", { name: "บิลมันแห้ง", exact: true })).toBeVisible();
    } finally { await context.close(); }
  });

  test("legacy sync validates scope and PostgreSQL text before returning any discard resolution", async ({ browser }) => {
    const { page, context } = await open(browser);
    try {
      const products = ["rubber", "cassava", "dried_cassava"] as const;
      const base = { operation: "update", clientTempId: "round2-invalid", idempotencyKey: "update:round2-invalid:1",
        locationId: branch, expectedRevisionNo: 1, expectedServerId: "dc030000-0000-4000-8000-000000000099" };
      for (const product of products) {
        const payload = { ...base, ...(product === "rubber" ? {} : { productType: product }) };
        for (const header of products.filter(value => value !== product)) {
          const response = await page.request.post("/api/lanflow/rubber-bills", { headers: { "X-Lanflow-Product": header }, data: payload });
          expect(response.status(), await response.text()).toBe(400);
          const body = await response.json();
          expect(body.errorMessage).toBe("ชนิดสินค้าไม่ตรงกับหน้าที่เลือก");
          expect(body.resolution).toBeUndefined();
        }
        for (const invalid of [{ clientTempId: "x\u0000y" }, { idempotencyKey: "\ud800" }, { clientTempId: "📋".repeat(513) }]) {
          const response = await page.request.post("/api/lanflow/rubber-bills", { headers: { "X-Lanflow-Product": product }, data: { ...payload, ...invalid } });
          expect(response.status(), await response.text()).toBe(400);
          expect((await response.json()).resolution).toBeUndefined();
        }
        const control = await page.request.post("/api/lanflow/rubber-bills", { headers: { "X-Lanflow-Product": product }, data: payload });
        expect(control.status(), await control.text()).toBe(409);
        expect((await control.json()).resolution).toBe("discard_local");
      }
    } finally { await context.close(); }
  });

  test("assigned Admin export pages preserve UUID aliases, microsecond cursors and final-page metadata", async ({ browser }) => {
    const { page, context } = await open(browser);
    const priorExportPermission = sql(`select can_manage_rubber_exports from public.profiles where id='${actor}'`) === "t";
    try {
      sql(`begin;set local app.history_retention_cleanup='on';
        delete from public.rubber_exports where location_id='${branch}' and id::text like 'dc340000%';
        insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,original_weight_total,paid_total,average_price,
          created_by_user_id,created_by_name,created_by_phone,rubber_value_total,product_type,created_at)
        select ('dc340000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'REX-SCAN3-'||n,'2026-12-04',934000+n,
          '${branch}',100,200,2,'${actor}','Synthetic','0899105001',200,
          case when n<=2 then 'rubber' when n<=4 then 'cassava' else 'dried_cassava' end,
          '2026-12-04T00:00:00Z'::timestamptz+n*interval '1 microsecond' from generate_series(1,6) n;
        update public.profiles set can_access_super_admin_features=false,can_manage_rubber_exports=false where id='${actor}';commit;`);
      for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
        const endpoint = `/api/lanflow/${path(product)}-exports`;
        const params = new URLSearchParams({ locationId: branch.toUpperCase(), limit: "1", search: "REX-SCAN3-" });
        const firstResponse = await page.request.get(`${endpoint}?${params}`);
        expect(firstResponse.status(), await firstResponse.text()).toBe(200);
        const first = await firstResponse.json();
        expect(first.exports).toHaveLength(1); expect(first.hasMore).toBe(true);
        expect(first.permissions).toEqual({ canVerify: false, canDelete: false });
        params.set("locationId", branch); params.set("cursor", first.nextCursor);
        const lastResponse = await page.request.get(`${endpoint}?${params}`);
        expect(lastResponse.status(), await lastResponse.text()).toBe(200);
        const last = await lastResponse.json();
        expect(last.exports).toHaveLength(1); expect(last.hasMore).toBe(false); expect(last.nextCursor).toBeNull();
        expect(new Set([first.exports[0].id, last.exports[0].id]).size).toBe(2);
        for (const row of [first.exports[0], last.exports[0]]) expect(row.productType ?? "rubber").toBe(product);
        const ownOptions = await page.request.get(`${endpoint}/options?${new URLSearchParams({ locationId: branch.toUpperCase() })}`);
        expect(ownOptions.status(), await ownOptions.text()).toBe(200);
        expect((await page.request.get(`${endpoint}/options?locationId=not-uuid`)).status()).toBe(400);
        expect((await page.request.get(`${endpoint}/options?locationId=dc340000-0000-4000-8000-000000000099`)).status()).toBe(403);
      }
    } finally {
      await context.close();
      sql(`begin;set local app.history_retention_cleanup='on';
        update public.profiles set can_access_super_admin_features=true,can_manage_rubber_exports=${priorExportPermission} where id='${actor}';
        delete from public.rubber_exports where location_id='${branch}' and id::text like 'dc340000%';commit;`);
    }
  });
  test("export detail UUID aliases preserve real linked work transfers for all products", async ({ browser }) => {
    const { page, context } = await open(browser);
    const exportPrefix = "dc440000-abcd-4000-8000-", transferPrefix = "dc450000-abcd-4000-8000-";
    try {
      sql(`begin;
        insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,
          paid_total,rubber_value_total,average_price,current_weight,work_rate,work_total,expense_destination,
          created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_at,
          age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,product_type)
        select ('${exportPrefix}'||lpad(n::text,12,'0'))::uuid,'REX-SCAN4-'||n,'2026-12-04',944000+n,'${branch}',
          'verified',100,200,200,2,100,0.2,20,'external','${actor}','Synthetic','0899105001','${actor}',now(),
          now(),0,0,0,case when n<=2 then 'rubber' when n<=4 then 'cassava' else 'dried_cassava' end
        from generate_series(1,6) n;
        insert into public.money_transfers(id,location_id,transfer_type,rubber_export_id,net_amount_to_pay,created_by_user_id)
        select ('${transferPrefix}'||lpad(n::text,12,'0'))::uuid,'${branch}','rubber_export_work',
          ('${exportPrefix}'||lpad(n::text,12,'0'))::uuid,20,'${actor}' from generate_series(1,5,2) n;
        commit;`);
      for (const [index, product] of (["rubber", "cassava", "dried_cassava"] as const).entries()) {
        for (const linked of [true, false]) {
          const id = exportPrefix + String(index * 2 + (linked ? 1 : 2)).padStart(12, "0");
          for (const requested of [id, id.toUpperCase(), id.replace("abcd", "AbCd")]) {
            const response = await page.request.get(`/api/lanflow/${path(product)}-exports/${requested}`);
            expect(response.status(), await response.text()).toBe(200);
            const body = await response.json();
            expect(body.id).toBe(id); expect(body.productType ?? "rubber").toBe(product);
            expect(body.hasWorkTransfer).toBe(linked);
          }
          const wrongProduct = product === "rubber" ? "cassava" : "rubber";
          expect((await page.request.get(`/api/lanflow/${wrongProduct}-exports/${id.toUpperCase()}`)).status()).toBe(404);
        }
      }
    } finally {
      await context.close();
      sql(`begin;set local app.history_retention_cleanup='on';
        delete from public.money_transfers where location_id='${branch}' and id::text like '${transferPrefix}%';
        delete from public.rubber_exports where location_id='${branch}' and id::text like '${exportPrefix}%';commit;`);
    }
  });
});
