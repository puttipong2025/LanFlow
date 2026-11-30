import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { individualActor, individualEmployee, individualA, individualB, individualFixture, individualInput } from "./support/individual-bonus-fixture";
import { individualTestSql, individualTestTarget } from "./support/individual-bonus-target";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";
import { selectAppLocation } from "./helpers/select-app-location";

const target = individualTestTarget();
const admin = createClient(target.url, target.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const password = "Individual-bonus-test!2026";
async function cleanup() {
  individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);delete from public.individual_bonuses;delete from private.individual_bonus_receipts;
    delete from public.cash_counts where id::text like 'ba070000%';delete from public.cash_count_sessions where id::text like 'ba090000%';
    delete from public.rubber_export_items where export_id::text like 'ba030000%';delete from public.rubber_exports where id::text like 'ba030000%';
    delete from public.report_items where id::text like 'ba060000%';delete from public.report_batches where id::text like 'ba050000%';delete from public.rubber_bills where id::text like 'ba040000%';
    delete from public.time_payroll_attendance_exceptions where profile_id::text like 'ba010000%';delete from public.time_payroll_active_periods where profile_id::text like 'ba010000%';commit;`);
  await admin.auth.admin.deleteUser(individualActor);
  individualTestSql("delete from public.user_locations where user_id::text like 'ba010000%';delete from public.profiles where id::text like 'ba010000%';delete from public.locations where id::text like 'ba020000%';");
}
test.beforeAll(async () => {
  await cleanup();
  individualTestSql(individualFixture());
  const version = crypto.randomUUID();
  const created = await admin.auth.admin.createUser({ id: individualActor, phone: "+66899111101", password, phone_confirm: true,
    user_metadata: { name: "Individual manager", lanflow_password_copy_version: version }, app_metadata: { lanflow_role: "admin" } });
  if (created.error) throw created.error;
  const changed = await admin.from("profiles").update({ current_password_plaintext: password, current_password_auth_version: version }).eq("id", individualActor);
  if (changed.error) throw changed.error;
});
test.beforeEach(() => individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);delete from public.individual_bonuses;delete from private.individual_bonus_receipts;commit;`));
test.afterAll(cleanup);
async function open(browser: Browser, width = 1280) {
  const cookies = new Map<string, string>();
  const auth = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: { getAll: () => [], setAll: (rows: { name: string; value: string }[]) => { rows.forEach(row => cookies.set(row.name, row.value)); } } });
  const login = await auth.auth.signInWithPassword({ phone: "+66899111101", password }); if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", viewport: { width, height: 1000 },
    storageState: { cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" as const })), origins: [] } });
  const page = await context.newPage(); await installThresholdAlertHandler(page);
  await page.goto("/"); await selectAppLocation(page, individualA);
  await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
  await expect(page.getByRole("button", { name: "สร้างโบนัส", exact: true })).toBeEnabled();
  return { page, context };
}
async function prepare(page: Page) {
  await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
  await page.getByLabel("เดือน", { exact: true }).fill("2020-01");
  await expect(page.getByRole("button", { name: "2020-01-01 เต็มวัน ยังไม่เลือกสาขา", exact: true })).toBeEnabled();
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualA);
  await page.getByRole("button", { name: "2020-01-01 เต็มวัน ยังไม่เลือกสาขา", exact: true }).click();
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualB);
  await page.getByRole("button", { name: "2020-01-02 ครึ่งวัน ยังไม่เลือกสาขา", exact: true }).click();
  await page.getByRole("button", { name: "ตั้งค่ารายสาขา", exact: true }).click();
  const sections = page.locator('fieldset section');
  for (const [name, settings] of [["Individual A", individualInput().branches[0]], ["Individual B", individualInput().branches[1]]] as const) {
    const section = sections.filter({ has: page.getByRole("heading", { name, exact: true }) });
    for (const [label, value] of [["อัตราโบนัสต่อกิโลกรัม (บาท)", settings.rate], ["เงินนับครบต่อวัน (บาท)", settings.countRate], ["เป้าน้ำหนักลดลง (%)", settings.lossTarget], ["เป้าอายุยาง (วัน)", settings.ageTarget], ["สัดส่วนน้ำหนักลดลง (%)", settings.lossWeight], ["สัดส่วนอายุยาง (%)", settings.ageWeight]] as const) {
      await section.getByLabel(label, { exact: true }).fill(String(value)); await section.getByLabel(label, { exact: true }).blur();
    }
  }
  await page.getByRole("button", { name: "คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByText("ยอดโบนัสรวม 77.00 บาท", { exact: true })).toBeVisible();
}
test("three steps use real SQL and save/delete exactly one individual result", async ({ browser }) => {
  const { page, context } = await open(browser); await prepare(page);
  await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
  await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
  expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("1");
  await page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "ลบผลโบนัส", exact: true }).click();
  await expect(page.getByText("ยังไม่มีผลโบนัส กดสร้างโบนัสเพื่อเริ่มประเมินพนักงาน", { exact: true })).toBeVisible();
  expect(individualTestSql("select count(*) from private.individual_bonus_days")).toBe("0");
  await context.close();
});
test("committed response loss and reload recover the same identity", async ({ browser }) => {
  const { page, context } = await open(browser); await prepare(page); let lost = false;
  await page.route("**/api/lanflow/branch-bonuses", async route => {
    const body = route.request().postDataJSON();
    if (body.action !== "confirmIndividual" || lost) return route.continue();
    lost = true; const response = await route.fetch(); expect(response.status()).toBe(200); await route.abort();
  });
  await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
  await expect(page.getByRole("button", { name: "ตรวจผลคำขอเดิม", exact: true })).toBeVisible();
  await page.reload(); await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
  await page.getByRole("button", { name: "ตรวจผลคำขอเดิม", exact: true }).click();
  await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
  expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("1"); await context.close();
});
test("mobile layout and Header changes retain the multi-branch assessment", async ({ browser }) => {
  const { page, context } = await open(browser, 390); await prepare(page);
  await selectAppLocation(page, individualB);
  await page.getByRole("alertdialog", { name: "ออกจากการประเมินโบนัส" }).getByRole("button", { name: "ออกจากหน้านี้" }).click();
  await expect(page.getByText("ยอดโบนัสรวม 77.00 บาท", { exact: true })).toBeVisible();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: "test-results/individual-bonus-browser/individual-review.png", fullPage: true });
  await context.close();
});
test("opens source in its own branch and restores the assessment when returning", async ({ browser }) => {
  const { page, context } = await open(browser); await prepare(page);
  const second = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: "Individual B · 37.00 บาท", exact: true }) });
  await second.getByText("บิลรับซื้อและผลส่งออก (1)", { exact: true }).click();
  await second.getByRole("button", { name: "เปิด REX-IND-2", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ออกจากการประเมินโบนัส" }).getByRole("button", { name: "ออกจากหน้านี้", exact: true }).click();
  await expect(page.getByRole("heading", { name: "โบนัสรายบุคคล", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
  await expect(page.getByRole("button", { name: "2020-01-02 ครึ่งวัน Individual B", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "ตั้งค่ารายสาขา", exact: true }).click();
  await page.getByRole("button", { name: "คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByText("ยอดโบนัสรวม 77.00 บาท", { exact: true })).toBeVisible();
  await context.close();
});
test("changed count data requires review and never saves the displayed old amount", async ({ browser }) => {
  const { page, context } = await open(browser); await prepare(page);
  individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);delete from public.cash_counts where id='ba070000-0000-4000-8000-000000000003';commit;`);
  await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
  await expect(page.getByText("ข้อมูลเปลี่ยนแล้ว กรุณาคำนวณและตรวจยอดใหม่", { exact: true })).toBeVisible();
  expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("0");
  await page.getByRole("button", { name: "ตั้งค่ารายสาขา", exact: true }).click();
  await page.getByRole("button", { name: "คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByText("ยอดโบนัสรวม 62.00 บาท", { exact: true })).toBeVisible();
  await context.close();
});


test("keyboard selection and recipient change clear days and expose linked field errors", async ({ browser }) => {
  const { page, context } = await open(browser);
  await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
  await page.getByLabel("เดือน", { exact: true }).fill("2020-01");
  const first = page.getByRole("button", { name: "2020-01-01 เต็มวัน ยังไม่เลือกสาขา", exact: true });
  await expect(first).toBeEnabled();
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualA);
  await first.focus(); await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "2020-01-01 เต็มวัน Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption("ba010000-0000-4000-8000-000000000003");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(first).toBeEnabled(); await first.focus(); await page.keyboard.press("Space");
  await page.getByRole("button", { name: "ตั้งค่ารายสาขา", exact: true }).click();
  const loss = page.getByLabel("เป้าน้ำหนักลดลง (%)", { exact: true });
  await expect(loss).toHaveAttribute("aria-invalid", "true");
  await expect(loss).toHaveAttribute("aria-describedby", /individual-settings-/);
  await loss.fill("2"); await loss.blur();
  const age = page.getByLabel("เป้าอายุยาง (วัน)", { exact: true });
  await age.fill("4"); await age.blur();
  await expect(age).toHaveAttribute("aria-invalid", "false");
  await page.getByRole("button", { name: "คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Other employee", exact: true })).toBeVisible();
  await context.close();
});
