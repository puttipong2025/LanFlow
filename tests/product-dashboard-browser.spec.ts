import { expect, test, type Browser } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { writeFileSync } from "node:fs";
import { individualTestSql as sql, individualTestTarget, individualContainer } from "./support/individual-bonus-target";
import { selectAppLocation } from "./helpers/select-app-location";

if (individualContainer !== "supabase_db_lanflow-purchase-product-test") throw new Error("Dedicated readout test stack required");
const target = individualTestTarget();
const db = createClient(target.url, target.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const actors = ["f9010000-0000-4000-8000-000000000001", "f9010000-0000-4000-8000-000000000002", "f9010000-0000-4000-8000-000000000003"];
const a = "f9020000-0000-4000-8000-000000000001", b = "f9020000-0000-4000-8000-000000000002", c = "f9020000-0000-4000-8000-000000000003";
const report = "f9030000-0000-4000-8000-000000000001", bigReport = "f9030000-0000-4000-8000-000000000003";
const password = "Readout-test!2026";
const originalSuper = sql(`select id from public.profiles where role='super_admin' and id<>'${actors[0]}' limit 1;`);

function flags(rubber: boolean, cassava: boolean, dried = false) {
  sql(`update public.locations set show_rubber_ui=${rubber},show_cassava_ui=${cassava},show_dried_cassava_ui=${dried},purchase_ui_revision=purchase_ui_revision+1 where id='${a}';`);
}
test.beforeAll(async () => {
  for (let i = 0; i < actors.length; i++) {
    const found = await db.auth.admin.getUserById(actors[i]);
    if (!found.data.user) {
      const created = await db.auth.admin.createUser({ id: actors[i], phone: `+6689910410${i + 1}`, password, phone_confirm: true,
        user_metadata: { lanflow_password_copy_version: actors[i] } });
      if (created.error) throw created.error;
    }
  }
  sql(`begin; set constraints all deferred;
    update public.profiles set role='admin',can_access_super_admin_features=true where role='super_admin' and id<>'${actors[0]}';
    insert into public.locations(id,name,code,is_active) values
    ('${a}','Readout browser A','RBA',true),('${b}','Readout browser B','RBB',true),('${c}','Readout browser C','RBC',true) on conflict do nothing;
    insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
    ('${actors[0]}','0899104101','Readout super','super_admin',true,false),
    ('${actors[1]}','0899104102','Readout manager','admin',true,true),
    ('${actors[2]}','0899104103','Readout ordinary','admin',true,false) on conflict(id) do update set role=excluded.role,is_active=true,can_access_super_admin_features=excluded.can_access_super_admin_features;
    insert into public.user_locations(user_id,location_id,is_primary) select id,'${a}',true from public.profiles where id in('${actors.join("','")}') on conflict do nothing;
    insert into public.rubber_weight_alert_groups(id,threshold_kg,product_type) values('f9050000-0000-4000-8000-000000000001',10000,'rubber') on conflict do nothing;
    insert into public.rubber_weight_alert_group_locations(group_id,location_id,product_type) values('f9050000-0000-4000-8000-000000000001','${a}','rubber') on conflict do nothing;
    insert into public.stock_products(id,name,unit,is_active) values('f9060000-0000-4000-8000-000000000001','Readout stock','ขวด',true) on conflict do nothing;
    insert into public.rubber_bills(id,location_id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,sync_status,record_status,bill_no,bill_date,customer_name,bill_type,weight,rubber_value,average_price,net_total,deduction_total,product_type,created_by_user_id,created_by_name,created_by_phone)
    select ('f9040000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${a}','READOUT-'||n,'READOUT-'||n,'READOUT-'||n,'READOUT-'||n,'synced','active','READOUT-'||n,'2026-12-03','Readout customer','weighing',10*n,20*n,2,20*n-1,1,case when n=1 then 'rubber' when n=2 then 'cassava' else 'dried_cassava' end,'${actors[0]}','fixture','0899104101' from generate_series(1,3) n on conflict do nothing;
    insert into public.rubber_bill_items(bill_id,sequence_no,item_type,description,quantity,price,total,net_weight)
    select id,1,'weigh','Readout priced weight',1,2,rubber_value,net_weight from public.rubber_bills b
    where id in('f9040000-0000-4000-8000-000000000001','f9040000-0000-4000-8000-000000000002','f9040000-0000-4000-8000-000000000003')
    and not exists(select 1 from public.rubber_bill_items i where i.bill_id=b.id and i.item_type='weigh');
    insert into public.rubber_bill_items(bill_id,sequence_no,item_type,description,quantity,total,stock_product_id)
    select 'f9040000-0000-4000-8000-000000000002',2,'deduction','Readout stock deduction',1,1,'f9060000-0000-4000-8000-000000000001'
    where not exists(select 1 from public.rubber_bill_items where bill_id='f9040000-0000-4000-8000-000000000002' and sequence_no=2);
    insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,created_by_user_id,created_by_name,created_by_phone)
    values('${report}','RPT-READOUT','2026-12-03',1,'${a}',now(),'${actors[0]}','fixture','0899104101'),
    ('${bigReport}','RPT-READOUT-BIG','2026-12-03',1,'${c}',now(),'${actors[0]}','fixture','0899104101') on conflict do nothing;
    insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
    select '${report}','${a}','rubber_bill',id,now() from public.rubber_bills where id in('f9040000-0000-4000-8000-000000000001','f9040000-0000-4000-8000-000000000002','f9040000-0000-4000-8000-000000000003') on conflict do nothing;
    insert into public.rubber_bills(location_id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,sync_status,record_status,bill_no,bill_date,customer_name,bill_type,weight,rubber_value,average_price,net_total,product_type,created_by_user_id,created_by_name,created_by_phone)
    select '${c}','READOUT-BIG-'||n,'READOUT-BIG-'||n,'READOUT-BIG-'||n,'READOUT-BIG-'||n,'synced','active','READOUT-BIG-'||n,'2026-12-03','Readout big fixture','weighing',1,2,2,2,case when n%2=0 then 'cassava' else 'rubber' end,'${actors[0]}','fixture','0899104101' from generate_series(1,1001) n on conflict do nothing;
    insert into public.rubber_bill_items(bill_id,sequence_no,item_type,description,quantity,price,total,net_weight)
    select id,1,'weigh','Readout big priced weight',1,2,2,1 from public.rubber_bills b where location_id='${c}' and client_temp_id like 'READOUT-BIG-%'
    and not exists(select 1 from public.rubber_bill_items i where i.bill_id=b.id and i.item_type='weigh');
    insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
    select '${bigReport}','${c}','rubber_bill',id,now() from public.rubber_bills where location_id='${c}' and client_temp_id like 'READOUT-BIG-%' on conflict do nothing;
    insert into public.dashboard_branch_snapshots(location_id,status,source_version,snapshot_version,summary,calculated_at)
    select id,'ready',1,1,private.calculate_dashboard_summary(id),now() from public.locations where id in('${a}','${b}','${c}')
    on conflict(location_id) do update set status='ready',summary=excluded.summary,calculated_at=now();
    update public.dashboard_branch_snapshots set summary=jsonb_set(jsonb_set(summary,'{rubberRemaining,netWeight}','11000'),'{cassava,rubberRemaining,netWeight}','6000') where location_id='${a}';
    commit;`);
});
test.beforeEach(() => flags(true, true));
test.afterEach(() => {
  flags(true, true);
  sql(`update public.profiles set can_access_super_admin_features=true where id='${actors[1]}';`);
});
test.afterAll(() => {
  if (originalSuper) sql(`update public.profiles set role='admin',can_access_super_admin_features=true where id='${actors[0]}';
    update public.profiles set role='super_admin',can_access_super_admin_features=false where id='${originalSuper}';`);
});
async function open(browser: Browser, actor: number, width = 1280, serviceWorkers: "allow" | "block" = "allow") {
  const cookies = new Map<string, string>();
  const client = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: {
    getAll: () => [], setAll: (rows: Array<{ name: string; value: string }>) => rows.forEach(row => cookies.set(row.name, row.value)),
  } });
  const login = await client.auth.signInWithPassword({ phone: `+6689910410${actor + 1}`, password });
  if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", serviceWorkers, viewport: { width, height: 1000 },
    storageState: { cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" as const })), origins: [] } });
  const page = await context.newPage();
  await page.addInitScript(id => localStorage.setItem(`lanflow:rubber-weight-alert:last-checked:v1:${id}`, String(Date.now())), actors[actor]);
  await page.goto("/"); await expect(page.getByRole("button", { name: "รายงาน", exact: true })).toBeVisible({ timeout: 20_000 });
  await selectAppLocation(page, a);
  return { page, context };
}

for (const actor of [0, 1, 2]) test(`role ${actor} respects inspection exceptions across all eight visibility settings`, async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, context } = await open(browser, actor, actor === 2 ? 390 : 1280);
  try {
    for (const rubber of [true, false]) for (const cassava of [true, false]) for (const dried of [true, false]) {
      flags(rubber, cassava, dried); await page.reload();
      await expect(page.getByRole("heading", { name: /รับ–จ่ายสุทธิสะสม/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: /ภาพรวมบิลยาง/ })).toHaveCount(actor < 2 || rubber ? 1 : 0);
      await expect(page.getByRole("heading", { name: /ภาพรวมหัวมัน/ })).toHaveCount(actor < 2 || cassava ? 1 : 0);
      await expect(page.getByRole("heading", { name: /ภาพรวมมันแห้ง/ })).toHaveCount(actor < 2 || dried ? 1 : 0);
      await expect(page.getByRole("button", { name: "บิลยาง", exact: true })).toHaveCount(rubber ? 1 : 0);
      await expect(page.getByRole("button", { name: "บิลหัวมัน", exact: true })).toHaveCount(cassava ? 1 : 0);
      await expect(page.getByRole("button", { name: "บิลมันแห้ง", exact: true })).toHaveCount(dried ? 1 : 0);
      await page.locator('button[aria-controls="location-selector-listbox"]').click();
      const entry = page.locator(`[role="option"][data-location-id="${a}"]`);
      await expect(entry.locator('[aria-label="สรุปยางพารา"]')).toHaveCount(actor < 2 || rubber ? 1 : 0);
      await expect(entry.locator('[aria-label="สรุปหัวมัน"]')).toHaveCount(actor < 2 || cassava ? 1 : 0);
      await expect(entry.locator('[aria-label="สรุปมันแห้ง"]')).toHaveCount(actor < 2 || dried ? 1 : 0);
      if (actor < 2 && (!rubber || !cassava)) await expect(entry.getByText("ซ่อนในสาขา").first()).toBeVisible();
      await entry.click();
      await page.getByRole("button", { name: "ตรวจสถานะสาขา", exact: true }).click();
      const dialog = page.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true }); await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: /^ยาง ·/ })).toHaveCount(actor < 2 || rubber ? 1 : 0);
      await expect(dialog.getByRole("button", { name: /^หัวมัน ·/ })).toHaveCount(actor < 2 || cassava ? 1 : 0);
      await expect(dialog.getByRole("button", { name: /^มันแห้ง ·/ })).toHaveCount(actor < 2 || dried ? 1 : 0);
      if (actor < 2 || cassava) {
        await dialog.getByRole("button", { name: /^หัวมัน · 0$/ }).click();
        await expect(dialog.getByRole("status")).toContainText("ไม่มีรายการ");
        await expect(dialog.getByRole("button", { name: /^หัวมัน ·/ })).toHaveAttribute("aria-pressed", "true");
      }
      await dialog.getByRole("button", { name: "รับทราบ", exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.screenshot({ path: test.info().outputPath(`role-${actor}.png`), fullPage: true });
  } finally { await context.close(); }
});

test("manager capability revocation removes inspection and cross-branch access", async ({ browser }) => {
  flags(false, false);
  const { page, context } = await open(browser, 1);
  try {
    expect((await page.request.get(`/api/lanflow/dashboard/snapshot?locationId=${b}`)).status()).toBe(200);
    sql(`update public.profiles set can_access_super_admin_features=false where id='${actors[1]}';`);
    await page.reload(); await expect(page.getByRole("heading", { name: /รับ–จ่ายสุทธิสะสม/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /ภาพรวมบิลยาง|ภาพรวมหัวมัน/ })).toHaveCount(0);
    expect((await page.request.get(`/api/lanflow/dashboard/snapshot?locationId=${b}`)).status()).toBe(403);
  } finally { await context.close(); }
});

test("hidden products keep manager approval counts, source branches and existing settings reachable", async ({ browser }) => {
  flags(false, false);
  const { page, context } = await open(browser, 1);
  try {
    await page.route("**/rest/v1/rpc/get_purchase_pending_approval_counts", route => route.fulfill({ json: {
      rubber: 2, cassava: 4, byLocation: { [a]: { rubber: 2, cassava: 4 } },
    } }));
    await page.reload();
    await expect(page.getByRole("button", { name: "ตั้งค่าและอนุมัติบิลยาง รออนุมัติ 2 รายการ", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "ตั้งค่าและอนุมัติบิลหัวมัน รออนุมัติ 4 รายการ", exact: true }).click();
    const approval = page.getByRole("dialog", { name: "ตั้งค่าและอนุมัติบิลหัวมัน", exact: true });
    await expect(approval.locator(`option[value="${a}"]`)).toHaveCount(1);
    await expect(approval.locator(`option[value="${a}"]`)).toContainText("ซ่อนในสาขา");
    await approval.getByRole("button", { name: "ปิด", exact: true }).click();
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByRole("button", { name: "การแจ้งเตือน", exact: true }).click();
    await expect(page.getByRole("button", { name: "น้ำหนักยาง/มัน", exact: true })).toBeVisible();
    await expect(page.getByText("น้ำหนักหัวมัน", { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test("visibility changes with an open result apply on reload without preserving stale product selection", async ({ browser }) => {
  const { page, context } = await open(browser, 2);
  try {
    await page.getByRole("button", { name: "ตรวจสถานะสาขา", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true });
    await dialog.getByRole("button", { name: /^หัวมัน ·/ }).click();
    flags(true, false);
    await page.reload();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "ตรวจสถานะสาขา", exact: true }).click();
    await expect(dialog.getByRole("button", { name: /^หัวมัน ·/ })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /^ยาง ·/ })).toHaveAttribute("aria-pressed", "true");
  } finally { await context.close(); }
});

test("failed manager manual checks do not turn the next automatic round into inspection", async ({ browser }) => {
  flags(false, false);
  const { page, context } = await open(browser, 1);
  try {
    await page.clock.install();
    await page.route("**/api/lanflow", async route => {
      const response = await route.fetch(), data = await response.json();
      await route.fulfill({ response, json: { ...data, rubberWeightAlertConfig: { thresholdKg: 10000, intervalMinutes: 1 } } });
    });
    let fail = true, calls = 0;
    await page.route("**/api/lanflow/threshold-alert", route => {
      calls++;
      return route.fulfill(fail ? { status: 500, json: {} } : { json: {
        config: { thresholdKg: 10000, intervalMinutes: 1 }, configuredCount: 2, configuredWeightCount: 1, checkedCount: 2, unavailable: [],
        candidates: [{ kind: "weight", locationId: a, locationName: "Readout browser A", groupId: "g", groupOrder: 1, value: 11000, threshold: 10000, calculatedAt: new Date().toISOString() }],
      } });
    });
    await page.reload();
    await page.getByRole("button", { name: "ตรวจสถานะสาขา", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "ตรวจการแจ้งเตือนไม่สำเร็จ" })).toBeVisible();
    expect(calls).toBe(2);
    fail = false;
    await page.clock.fastForward(60_000);
    await expect.poll(() => calls).toBe(3);
    await expect(page.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true })).toBeHidden();
  } finally { await context.close(); }
});

for (const status of [401, 403]) test(`open branch results close when refresh returns ${status}`, async ({ browser }) => {
  const { page, context } = await open(browser, 1, 390, "block");
  try {
    await page.getByRole("button", { name: "ตรวจสถานะสาขา", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: "แจ้งเตือน", exact: true });
    await expect(dialog).toBeVisible();
    await page.route("**/api/lanflow/threshold-alert", route => route.fulfill({ status, json: { error: "สิทธิ์เปลี่ยนแล้ว" } }));
    await page.evaluate(() => window.dispatchEvent(new Event("lanflow:cash-count-lock-changed")));
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("alert").filter({ hasText: status === 403 ? "ไม่มีสิทธิ์ตรวจการแจ้งเตือน" : "ตรวจการแจ้งเตือนไม่สำเร็จ" })).toBeVisible();
  } finally { await context.close(); }
});

test("real report and deletion pages retain microsecond-separated rows after the first 50", async ({ browser }) => {
  const branch = "f9020000-0000-4000-8000-000000000004";
  sql(`insert into public.locations(id,name,code,is_active) values('${branch}','Readout microsecond paging','RMP',true) on conflict do nothing;
    insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,created_by_user_id,created_by_name,created_by_phone,created_at)
    select ('f9030000-0000-4000-8000-'||lpad((1000+n)::text,12,'0'))::uuid,'RPT-MICRO-'||n,'2026-12-03',n,'${branch}',
      '2026-12-03T12:00:00Z'::timestamptz+n*interval '1 microsecond','${actors[0]}','fixture','0899104101',
      '2026-12-03T12:00:00Z'::timestamptz+n*interval '1 microsecond' from generate_series(1,52) n on conflict do nothing;
    insert into public.document_deletion_audits(id,document_kind,source_id,document_no,location_id,deleted_by_user_id,deleted_by_name,deleted_at)
    select ('f9070000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'report_batch',
      ('f9080000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'RPT-DELETED-MICRO-'||n,'${branch}','${actors[0]}','fixture',
      '2026-12-03T12:00:00Z'::timestamptz+n*interval '1 microsecond' from generate_series(1,52) n on conflict do nothing;`);
  const { page, context } = await open(browser, 1);
  try {
    for (const view of ["current", "deletions"]) {
      const url = `/api/lanflow/reports?locationId=${branch}&view=${view}`;
      const firstResponse = await page.request.get(url); expect(firstResponse.status()).toBe(200);
      const first = await firstResponse.json(), key = view === "current" ? "reports" : "deletions";
      expect(first[key]).toHaveLength(50); expect(first.hasMore).toBe(true);
      const secondResponse = await page.request.get(`${url}&cursor=${encodeURIComponent(first.nextCursor)}`); expect(secondResponse.status()).toBe(200);
      const second = await secondResponse.json(); expect(second[key]).toHaveLength(2); expect(second.hasMore).toBe(false);
      expect(new Set([...first[key], ...second[key]].map((row: { id: string }) => row.id)).size).toBe(52);
      expect(first[key][0][view === "current" ? "reportNo" : "documentNo"]).toBe(view === "current" ? "RPT-MICRO-52" : "RPT-DELETED-MICRO-52");
    }
  } finally { await context.close(); }
});

for (const view of ["current", "deletions"] as const) test(`changing branches clears old ${view} pagination even if the new branch load fails`, async ({ browser }) => {
  const { page, context } = await open(browser, 1, 1280, "block");
  try {
    let failure = true;
    await page.route(/\/api\/lanflow\/reports\?/, route => {
      const params = new URL(route.request().url()).searchParams;
      const row = {
        id: report, reportNo: "RPT-SCOPE-A", locationId: a, locationName: "Readout browser A", cutoffAt: "2026-12-03T12:00:00Z",
        createdByName: "fixture", createdAt: "2026-12-03T12:00:00Z", itemCount: 0, status: "active", isLatestActive: true, rubberExportLockNo: null,
        documentKind: "report_batch", documentNo: "RPT-SCOPE-A", deletedAt: "2026-12-03T12:00:00Z", deletedByName: "fixture",
      };
      const key = params.get("view") === "deletions" ? "deletions" : "reports";
      return route.fulfill(params.get("locationId") === a ? { json: { [key]: [row], hasMore: true, nextCursor: "branch-A-only-cursor" } }
        : failure ? { status: 503, json: { error: "BRANCH_B_REPORT_UNAVAILABLE" } } : { json: { [key]: [], hasMore: false, nextCursor: null } });
    });
    await page.getByRole("button", { name: "รายงาน", exact: true }).click();
    if (view === "deletions") await page.getByRole("button", { name: "ประวัติการลบ", exact: true }).click();
    const more = page.getByRole("button", { name: view === "deletions" ? "โหลดประวัติเพิ่ม" : "โหลดเพิ่ม", exact: true });
    await expect(more).toBeVisible();
    await selectAppLocation(page, b);
    await expect(page.getByRole("heading", { name: "ชุดรายงาน — Readout browser B", exact: true })).toBeVisible();
    await expect(page.getByText("BRANCH_B_REPORT_UNAVAILABLE", { exact: true })).toBeVisible();
    await expect(more).toHaveCount(0);
    await expect(page.getByText("RPT-SCOPE-A", { exact: true })).toHaveCount(0);
    failure = false;
    await page.getByRole("button", { name: "รีเฟรช", exact: true }).click();
    await expect(page.getByText(view === "deletions" ? "ยังไม่มีประวัติการลบรายงาน" : "ยังไม่มีรายงาน", { exact: true })).toBeVisible();
    await expect(more).toHaveCount(0);
  } finally { await context.close(); }
});

test("going offline closes a pending report deletion without sending a delete", async ({ browser }) => {
  const { page, context } = await open(browser, 1, 390, "block");
  try {
    await page.route(/\/api\/lanflow\/reports\?/, route => route.fulfill({ json: { reports: [{
      id: report, reportNo: "RPT-OFFLINE-GUARD", locationId: a, locationName: "Readout browser A", cutoffAt: "2026-12-03T12:00:00Z",
      createdByName: "fixture", createdAt: "2026-12-03T12:00:00Z", itemCount: 0, status: "active", isLatestActive: true, rubberExportLockNo: null,
    }], hasMore: false, nextCursor: null } }));
    let deletes = 0;
    await page.route(`**/api/lanflow/reports/${report}`, route => {
      if (route.request().method() === "DELETE") deletes++;
      return route.fulfill({ status: 503, json: { error: "No mutation is permitted in this test" } });
    });
    // Warm the offline destination before disconnecting the dev application.
    await page.getByRole("button", { name: "บิลยาง", exact: true }).click();
    await expect(page.getByRole("button", { name: "เพิ่มบิลยาง", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "รายงาน", exact: true }).click();
    await page.getByRole("button", { name: "ลบรายงานล่าสุดเพื่อปลดล็อกรายการ", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: "ลบ RPT-OFFLINE-GUARD แบบถาวร?", exact: true });
    await expect(dialog.getByRole("button", { name: "ลบ", exact: true })).toBeEnabled();
    await context.setOffline(true);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "เพิ่มบิลยาง", exact: true })).toBeVisible();
    expect(deletes).toBe(0);
    await context.setOffline(false);
    await page.getByRole("button", { name: "รายงาน", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(deletes).toBe(0);
  } finally { await context.close(); }
});

test("actual report APIs retain both hidden products, stock labels and more than 1000 items; preview print and PDF agree", async ({ browser }) => {
  test.setTimeout(180_000); flags(false, false);
  const { page, context } = await open(browser, 2, 1280, "block");
  try {
    const detailResponse = await page.request.get(`/api/lanflow/reports/${report}`); expect(detailResponse.status()).toBe(200);
    const details = await detailResponse.json();
    expect(details.rubberBills).toHaveLength(3);
    expect(details.rubberBills.filter((r: { productType?: string }) => r.productType === "cassava")).toHaveLength(1);
    expect(details.stock.find((r: { type: string }) => r.type === "หักจากบิลหัวมัน")).toBeTruthy();
    expect((await page.request.get(`/api/lanflow/reports/${bigReport}`)).status()).toBe(404);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
      Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
        const file = data.files?.[0];
        (window as typeof window & { __readoutPdf?: { name: string; size: number; bytes: number[] } }).__readoutPdf = {
          name: file?.name ?? "", size: file?.size ?? 0, bytes: file ? Array.from(new Uint8Array(await file.arrayBuffer())) : [],
        };
      } });
    });
    await page.reload(); await page.getByRole("button", { name: "รายงาน", exact: true }).click();
    await page.getByRole("button", { name: "ดูรายงาน RPT-READOUT", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "ชุดรายงาน LanFlow" }); await expect(preview).toBeVisible();
    await expect(preview.getByRole("heading", { name: "1.1 ยางพารา", exact: true })).toBeVisible();
    await expect(preview.getByRole("heading", { name: "1.2 หัวมัน", exact: true })).toBeVisible();
    await expect(preview.getByRole("heading", { name: "1.3 มันแห้ง", exact: true })).toBeVisible();
    await expect(preview.getByText("หักจากบิลหัวมัน", { exact: true })).toBeVisible();
    await preview.getByRole("button", { name: "แชร์ PDF", exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __readoutPdf?: { size: number } }).__readoutPdf?.size ?? 0)).toBeGreaterThan(1000);
    const pdfBytes = await page.evaluate(() => (window as typeof window & { __readoutPdf?: { bytes: number[] } }).__readoutPdf!.bytes);
    writeFileSync(test.info().outputPath("mixed-report.pdf"), Buffer.from(pdfBytes));
    const printed = await context.newPage(); await printed.addInitScript(() => { window.print = () => {}; });
    await printed.goto(`/reports/${report}/print`);
    await expect(printed.getByRole("heading", { name: "1.1 ยางพารา", exact: true })).toBeVisible();
    await expect(printed.getByRole("heading", { name: "1.2 หัวมัน", exact: true })).toBeVisible();
    await expect(printed.getByRole("heading", { name: "1.3 มันแห้ง", exact: true })).toBeVisible();
    await expect(printed.getByText("หักจากบิลหัวมัน", { exact: true })).toBeVisible();
    await printed.screenshot({ path: test.info().outputPath("mixed-report-print.png"), fullPage: true });
    // Exercise single-product and empty presentation using the authenticated mixed detail as a base.
    let variant = details;
    await page.route(`**/api/lanflow/reports/${report}`, route => route.fulfill({ json: variant }));
    await printed.route(`**/api/lanflow/reports/${report}`, route => route.fulfill({ json: variant }));
    for (const product of ["rubber", "cassava", "empty"]) {
      variant = { ...details, rubberBills: details.rubberBills.filter((r: { productType?: string }) => (r.productType ?? "rubber") === product) };
      await page.reload(); await page.getByRole("button", { name: "รายงาน", exact: true }).click();
      await page.getByRole("button", { name: "ดูรายงาน RPT-READOUT", exact: true }).click();
      for (const label of ["1.1 ยางพารา", "1.2 หัวมัน", "1.3 มันแห้ง"]) await expect(preview.getByRole("heading", { name: label, exact: true })).toBeVisible();
      await preview.getByRole("button", { name: "แชร์ PDF", exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as typeof window & { __readoutPdf?: { size: number } }).__readoutPdf?.size ?? 0)).toBeGreaterThan(1000);
      const bytes = await page.evaluate(() => (window as typeof window & { __readoutPdf?: { bytes: number[] } }).__readoutPdf!.bytes);
      writeFileSync(test.info().outputPath(`${product}-report.pdf`), Buffer.from(bytes));
      await printed.reload();
      for (const [name, expected] of [["READOUT-1", product === "rubber"], ["READOUT-2", product === "cassava"]] as const) {
        await expect(preview.locator("section").first().getByText(name, { exact: true })).toHaveCount(expected ? 1 : 0);
        await expect(printed.locator("section").first().getByText(name, { exact: true })).toHaveCount(expected ? 1 : 0);
      }
    }
    const privileged = await open(browser, 0);
    try {
      const large = await privileged.page.request.get(`/api/lanflow/reports/${bigReport}`); expect(large.status()).toBe(200);
      const body = await large.json(); expect(body.rubberBills).toHaveLength(1001);
      expect(new Set(body.rubberBills.map((r: { number: string }) => r.number)).size).toBe(1001);
    } finally { await privileged.context.close(); }
  } finally { await context.close(); }
});
