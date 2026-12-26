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
async function open(browser: Browser, width = 1280, today = "2020-01-15T12:00:00+07:00") {
  const cookies = new Map<string, string>();
  const auth = createBrowserClient(target.url, target.anonKey, { isSingleton: false, cookies: { getAll: () => [], setAll: (rows: { name: string; value: string }[]) => { rows.forEach(row => cookies.set(row.name, row.value)); } } });
  const login = await auth.auth.signInWithPassword({ phone: "+66899111101", password }); if (login.error) throw login.error;
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3007", viewport: { width, height: 1000 },
    storageState: { cookies: [...cookies].map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 3600, httpOnly: false, secure: false, sameSite: "Lax" as const })), origins: [] } });
  const page = await context.newPage(); await page.clock.setFixedTime(new Date(today)); await installThresholdAlertHandler(page);
  await page.goto("/"); await selectAppLocation(page, individualA);
  const [initialContext] = await Promise.all([page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/lanflow/branch-bonuses" && url.searchParams.get("model") === "individual" && url.searchParams.get("view") === "context";
  }), page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click()]);
  expect(initialContext.status()).toBe(200);
  await expect(page.getByRole("button", { name: "สร้างโบนัส", exact: true })).toBeEnabled();
  return { page, context };
}
async function prepare(page: Page) {
  await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
  await expect(page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true })).toBeEnabled();
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualA);
  await page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true }).click();
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualB);
  await page.getByRole("button", { name: "2020-01-02 ยังไม่เลือกสาขา", exact: true }).click();
  await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
  const sections = page.locator('fieldset section');
  for (const [name, settings] of [["Individual A", individualInput().branches[0]], ["Individual B", individualInput().branches[1]]] as const) {
    const section = sections.filter({ has: page.getByRole("heading", { name: `${name} · ยางพารา`, exact: true }) });
    for (const [label, value] of [["อัตราโบนัสต่อกิโลกรัม (บาท)", settings.rate], ["เงินนับครบต่อวัน (บาท)", settings.countRate], ["เป้าน้ำหนักลดลง (%)", settings.lossTarget], ["เป้าอายุสินค้า (วัน)", settings.ageTarget], ["สัดส่วนน้ำหนักลดลง (%)", settings.lossWeight], ["สัดส่วนอายุสินค้า (%)", settings.ageWeight]] as const) {
      await section.getByLabel(label, { exact: true }).fill(String(value)); await section.getByLabel(label, { exact: true }).blur();
    }
  }
  await page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByText("ยอดโบนัสรวม 99.00 บาท", { exact: true })).toBeVisible();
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
  await expect(page.getByText("ยอดโบนัสรวม 99.00 บาท", { exact: true })).toBeVisible();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: "test-results/individual-bonus-browser/individual-review.png", fullPage: true });
  await context.close();
});
test("opens source in its own branch and restores the assessment when returning", async ({ browser }) => {
  const { page, context } = await open(browser); await prepare(page);
  const second = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: "Individual B · 59.00 บาท", exact: true }) });
  await second.getByText("บิลรับซื้อและผลส่งออก (1)", { exact: true }).click();
  await second.getByRole("button", { name: "เปิด REX-IND-2", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ออกจากการประเมินโบนัส" }).getByRole("button", { name: "ออกจากหน้านี้", exact: true }).click();
  await expect(page.getByRole("heading", { name: "โบนัสรายบุคคล", exact: true })).toHaveCount(0); await page.getByRole("dialog", { name: "REX-IND-2", exact: true }).getByRole("button", { name: "ปิด", exact: true }).click();
  await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
  await expect(page.getByRole("button", { name: "2020-01-02 Individual B", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
  await page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByText("ยอดโบนัสรวม 99.00 บาท", { exact: true })).toBeVisible();
  await context.close();
});
test("changed count data requires review and never saves the displayed old amount", async ({ browser }) => {
  const { page, context } = await open(browser); await prepare(page);
  const removedCount = individualTestSql("select row_to_json(c)::text from public.cash_counts c where id='ba070000-0000-4000-8000-000000000003'");
  try {
    individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);delete from public.cash_counts where id='ba070000-0000-4000-8000-000000000003';commit;`);
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect(page.getByText("ข้อมูลเปลี่ยนแล้ว กรุณาคำนวณและตรวจยอดใหม่", { exact: true })).toBeVisible();
    expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("0");
    await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
    await page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click();
    await expect(page.getByText("ยอดโบนัสรวม 84.00 บาท", { exact: true })).toBeVisible();
  } finally {
    individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);insert into public.cash_counts select (jsonb_populate_record(null::public.cash_counts,'${removedCount.replaceAll("'", "''")}'::jsonb)).*;commit;`);
    await context.close();
  }
});


test("keyboard selection and recipient change clear days and expose linked field errors", async ({ browser }) => {
  const { page, context } = await open(browser);
  await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
  const first = page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true });
  await expect(first).toBeEnabled();
  await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualA);
  await first.focus(); await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "2020-01-01 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("พนักงานผู้รับโบนัส").selectOption("ba010000-0000-4000-8000-000000000003");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(first).toBeEnabled(); await first.focus(); await page.keyboard.press("Space");
  await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
  const loss = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: "Individual A · ยางพารา", exact: true }) }).getByLabel("เป้าน้ำหนักลดลง (%)", { exact: true });
  await expect(loss).toHaveAttribute("aria-invalid", "true");
  await expect(loss).toHaveAttribute("aria-describedby", /individual-settings-/);
  await loss.fill("2"); await loss.blur();
  const age = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: "Individual A · ยางพารา", exact: true }) }).getByLabel("เป้าอายุสินค้า (วัน)", { exact: true });
  await age.fill("4"); await age.blur();
  await expect(age).toHaveAttribute("aria-invalid", "false");
  await page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Other employee", exact: true })).toBeVisible();
  await context.close();
});


test("Thai month navigation without month/year fields selects arbitrary dates", async ({ browser }) => {
  const { page, context } = await open(browser, 390, "2020-12-15T12:00:00+07:00");
  individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);delete from public.time_payroll_active_periods where profile_id='${individualEmployee}';update public.time_payroll_attendance_exceptions set status='OFF' where profile_id='${individualEmployee}';commit;`);
  try {
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
    await expect(page.getByText("ธันวาคม 2563", { exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "เดือน", exact: true })).toHaveCount(0);
    await expect(page.getByRole("spinbutton", { name: "ปี พ.ศ.", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "เดือนก่อนหน้า", exact: true }).click();
    await expect(page.getByText("พฤศจิกายน 2563", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "เดือนถัดไป", exact: true }).click();
    await page.getByRole("button", { name: "เดือนถัดไป", exact: true }).click();
    await expect(page.getByText("มกราคม 2564", { exact: true })).toBeVisible();
    const day = page.getByRole("button", { name: "2021-01-02 ยังไม่เลือกสาขา", exact: true });
    await expect(day).toBeEnabled(); await day.click();
    await page.getByRole("button", { name: "ถัดไป: ตั้งค่ารายสาขา", exact: true }).click();
    await page.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
    await expect(page.getByRole("button", { name: "2021-01-02 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/individual-bonus-browser/selected-dates-thai-${width}.png`, fullPage: true });
    }
    await expect(page.getByText(/เต็มวัน|ครึ่งวัน|ปฏิทินค่าแรง/)).toHaveCount(0);
  } finally {
    individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);insert into public.time_payroll_active_periods(profile_id,start_on,end_on,created_by,updated_by) values('${individualEmployee}','2020-01-01','2020-01-31','${individualActor}','${individualActor}');update public.time_payroll_attendance_exceptions set status='HALF_DAY' where profile_id='${individualEmployee}' and work_date='2020-01-02';commit;`);
    await context.close();
  }
});


test("failed month context never leaves the previous month selectable and retry preserves input", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
    const january = page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true });
    await expect(january).toBeEnabled(); await january.click();
    let fail = true;
    await page.route("**/api/lanflow/branch-bonuses?**", async route => {
      const url = new URL(route.request().url());
      if (fail && url.searchParams.get("view") === "context" && url.searchParams.get("month") === "2020-02") {
        return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "ทดสอบโหลดปฏิทินไม่สำเร็จ" }) });
      }
      return route.continue();
    });
    await page.getByRole("button", { name: "เดือนถัดไป", exact: true }).click();
    await expect(page.getByText("ทดสอบโหลดปฏิทินไม่สำเร็จ", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "2020-01-02 ยังไม่เลือกสาขา", exact: true })).toHaveCount(0);
    fail = false; await page.getByRole("button", { name: "โหลดข้อมูลใหม่", exact: true }).click();
    await expect(page.getByRole("button", { name: "2020-02-01 ยังไม่เลือกสาขา", exact: true })).toBeEnabled();
    await expect(page.getByText("ทดสอบโหลดปฏิทินไม่สำเร็จ", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "เดือนก่อนหน้า", exact: true }).click();
    await expect(page.getByRole("button", { name: "2020-01-01 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
  } finally { await context.close(); }
});

test("two tabs preserve the first unresolved intent and never send a competing confirmation", async ({ browser }) => {
  const { page, context } = await open(browser); let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    const other = await context.newPage(); await other.clock.setFixedTime(new Date("2020-01-15T12:00:00+07:00"));
    await installThresholdAlertHandler(other); await other.goto("/"); await selectAppLocation(other, individualA);
    await other.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
    await expect(other.getByRole("button", { name: "สร้างโบนัส", exact: true })).toBeEnabled();
    await prepare(page); await prepare(other);
    let firstId = "", competing = 0;
    await page.route("**/api/lanflow/branch-bonuses", async route => {
      const body = route.request().postDataJSON();
      if (body.action !== "confirmIndividual") return route.continue();
      firstId = body.id; await held; return route.continue();
    });
    await other.route("**/api/lanflow/branch-bonuses", async route => {
      if (route.request().postDataJSON().action === "confirmIndividual") competing++;
      return route.continue();
    });
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect.poll(() => firstId).not.toBe("");
    await other.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect(other.getByText(/มีคำขอยืนยันที่ยังไม่ทราบผลในอีกแท็บ/)).toBeVisible();
    expect(competing).toBe(0); expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("0");
    expect(await other.evaluate(actor => JSON.parse(localStorage.getItem(`lanflow:individual-bonus:${actor}`)!).id, individualActor)).toBe(firstId);
    release();
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
    expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("1");
  } finally { release(); await context.close(); }
});


test("month checkbox fills unselected dates, clears only that month and skips confirmed dates", async ({ browser }) => {
  const { page, context } = await open(browser, 390);
  try {
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
    const month = page.getByRole("checkbox", { name: /^เลือกทั้งหมด/ });
    await page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true }).click();
    await page.getByLabel("กำหนดวันให้สาขา").selectOption(individualB);
    await page.getByRole("button", { name: "2020-01-02 ยังไม่เลือกสาขา", exact: true }).click();
    await expect(month).toBeChecked({ indeterminate: true });
    await month.focus(); await page.keyboard.press("Space");
    await expect(month).toBeChecked();
    await expect(page.getByRole("button", { name: "2020-01-01 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "2020-01-03 Individual B", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "เดือนถัดไป", exact: true }).click();
    await expect(page.getByRole("button", { name: "2020-02-29 ยังไม่เลือกสาขา", exact: true })).toBeEnabled();
    await month.check(); await expect(page.getByText("29/29 วัน", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "เดือนก่อนหน้า", exact: true }).click();
    await expect(month).toBeChecked(); await month.uncheck();
    await expect(page.getByRole("button", { name: "2020-01-01 ยังไม่เลือกสาขา", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText("0/31 วัน", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "เดือนถัดไป", exact: true }).click();
    await expect(month).toBeChecked();
    await expect(page.getByRole("button", { name: "2020-02-29 Individual B", exact: true })).toHaveAttribute("aria-pressed", "true");
    await month.uncheck();
    await page.getByRole("button", { name: "เดือนก่อนหน้า", exact: true }).click();
    await page.getByRole("button", { name: "กลับรายการโบนัส", exact: true }).click();
    const payload = JSON.stringify(individualInput());
    individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000099','${payload}'::jsonb, public.preview_individual_bonus('${payload}'::jsonb)->>'fingerprint');commit;`);
    await page.getByRole("button", { name: "โหลดรายการโบนัสใหม่", exact: true }).click();
    await expect(page.getByRole("button", { name: "สร้างโบนัส", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await expect(page.getByRole("button", { name: "2020-01-01 ยืนยันโบนัสแล้ว", exact: true })).toBeDisabled();
    await month.check(); await expect(page.getByText("29/29 วัน", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "2020-01-02 ยืนยันโบนัสแล้ว", exact: true })).toHaveAttribute("aria-pressed", "false");
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `output/individual-bonus/month-checkbox-${width}.png`, fullPage: true });
    }
    await month.uncheck(); await expect(month).not.toBeChecked();
    await expect(page.getByRole("button", { name: "2020-01-03 ยังไม่เลือกสาขา", exact: true })).toHaveAttribute("aria-pressed", "false");
  } finally { await context.close(); }
});


test("employee calendar badges inform selection without disabling off or missing-data dates", async ({ browser }) => {
  individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);insert into public.time_payroll_attendance_exceptions(profile_id,work_date,status,created_by,updated_by) values('${individualEmployee}','2020-01-03','OFF','${individualActor}','${individualActor}');commit;`);
  const { page, context } = await open(browser, 320);
  try {
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
    const half = page.getByRole("button", { name: "2020-01-02 ยังไม่เลือกสาขา", exact: true });
    const off = page.getByRole("button", { name: "2020-01-03 ยังไม่เลือกสาขา", exact: true });
    await expect(half.getByText("มาครึ่งวัน", { exact: true })).toBeVisible();
    await expect(off.getByText("หยุด", { exact: true })).toBeVisible();
    await expect(half).toHaveAccessibleDescription("มาครึ่งวัน");
    await expect(off).toBeEnabled(); await off.click();
    await expect(page.getByRole("button", { name: "2020-01-03 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption("ba010000-0000-4000-8000-000000000003");
    await expect(half.getByText("มาครึ่งวัน", { exact: true })).toHaveCount(0);
    await expect(off.getByText("หยุด", { exact: true })).toHaveCount(0);
    await page.getByLabel("พนักงานผู้รับโบนัส").selectOption(individualEmployee);
    await expect(half.getByText("มาครึ่งวัน", { exact: true })).toBeVisible();
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `output/individual-bonus/attendance-badges-${width}.png`, fullPage: true });
    }
    await page.getByRole("checkbox", { name: /^เลือกทั้งหมด/ }).check();
    await expect(page.getByRole("button", { name: "2020-01-03 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "เดือนถัดไป", exact: true }).click();
    const missing = page.getByRole("button", { name: "2020-02-01 ยังไม่เลือกสาขา", exact: true });
    await expect(missing.getByText("ไม่มีข้อมูล", { exact: true })).toBeVisible();
    await expect(missing).toBeEnabled(); await missing.click();
    await expect(page.getByRole("button", { name: "2020-02-01 Individual A", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: "output/individual-bonus/attendance-no-data.png", fullPage: true });
  } finally {
    individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);delete from public.time_payroll_attendance_exceptions where profile_id='${individualEmployee}' and work_date='2020-01-03';commit;`);
    await context.close();
  }
});


test("successful list retry clears only its fetch error and shows the actual saved result", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await expect(page.getByText("ยังไม่มีผลโบนัส กดสร้างโบนัสเพื่อเริ่มประเมินพนักงาน", { exact: true })).toBeVisible();
    const payload = JSON.stringify(individualInput());
    individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000098','${payload}'::jsonb,public.preview_individual_bonus('${payload}'::jsonb)->>'fingerprint');commit;`);
    let fail = true;
    await page.route("**/api/lanflow/branch-bonuses?**", async route => {
      if (fail && new URL(route.request().url()).searchParams.get("view") === "list") {
        return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "ทดสอบโหลดรายการโบนัสไม่สำเร็จ" }) });
      }
      return route.continue();
    });
    await page.getByRole("button", { name: "โหลดรายการโบนัสใหม่", exact: true }).click();
    await expect(page.getByText("ทดสอบโหลดรายการโบนัสไม่สำเร็จ", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "สร้างโบนัส", exact: true }).click();
    await expect(page.getByText("ทดสอบโหลดรายการโบนัสไม่สำเร็จ", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "กลับรายการโบนัส", exact: true }).click();
    await expect(page.getByText("ทดสอบโหลดรายการโบนัสไม่สำเร็จ", { exact: true })).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: "โหลดข้อมูลใหม่", exact: true }).click();
    await expect(page.getByRole("button", { name: "Individual employee · 2 วัน", exact: true })).toBeVisible();
    await expect(page.getByText("ทดสอบโหลดรายการโบนัสไม่สำเร็จ", { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});


test("failed next list page can recover through the list reload action", async ({ browser }) => {
  const settings = JSON.stringify(individualInput().branches[0]);
  individualTestSql(`begin;select set_config('request.jwt.claim.sub','${individualActor}',true);do $$ declare n integer; payload jsonb; begin for n in 1..51 loop payload:=jsonb_build_object('profileId','${individualEmployee}','days',jsonb_build_array(jsonb_build_object('date',('2019-01-01'::date+n)::text,'locationId','${individualA}')),'branches',jsonb_build_array('${settings}'::jsonb));perform public.confirm_individual_bonus(gen_random_uuid(),payload,public.preview_individual_bonus(payload)->>'fingerprint');end loop;end $$;commit;`);
  const { page, context } = await open(browser);
  try {
    let failMore = true;
    await page.route("**/api/lanflow/branch-bonuses?**", async route => {
      const params = new URL(route.request().url()).searchParams;
      if (failMore && params.get("view") === "list" && params.has("before")) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "ทดสอบโหลดโบนัสเพิ่มไม่สำเร็จ" }) });
      return route.continue();
    });
    await page.getByRole("button", { name: "โหลดโบนัสเพิ่ม", exact: true }).click();
    await expect(page.getByText("ทดสอบโหลดโบนัสเพิ่มไม่สำเร็จ", { exact: true })).toBeVisible();
    failMore = false;
    await page.getByRole("button", { name: "โหลดข้อมูลใหม่", exact: true }).click();
    await expect(page.getByRole("button", { name: "โหลดโบนัสเพิ่ม", exact: true })).toBeEnabled();
    await expect(page.getByText("ทดสอบโหลดโบนัสเพิ่มไม่สำเร็จ", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "โหลดโบนัสเพิ่ม", exact: true }).click();
    await expect(page.getByRole("button", { name: "Individual employee · 1 วัน", exact: true })).toHaveCount(51);
    await expect(page.getByRole("button", { name: "โหลดโบนัสเพิ่ม", exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});


test("draft write failure is actionable and never leaves the assessment without a saved draft", async ({ browser }) => {
  const { page, context } = await open(browser);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    await prepare(page);
    await page.evaluate(actor => {
      const original = Storage.prototype.setItem; let fail = true;
      Storage.prototype.setItem = function(key, value) {
        if (this === sessionStorage && key === `lanflow:individual-bonus:${actor}:draft` && fail) { fail = false; throw new DOMException("test draft quota", "QuotaExceededError"); }
        return original.call(this, key, value);
      };
    }, individualActor);
    const branch = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: "Individual B · 59.00 บาท", exact: true }) });
    await branch.getByText("บิลรับซื้อและผลส่งออก (1)", { exact: true }).click();
    await branch.getByRole("button", { name: "เปิด REX-IND-2", exact: true }).click();
    await expect(page.getByText("ไม่สามารถเก็บแบบประเมินชั่วคราวได้ กรุณาลองใหม่ก่อนเปิดข้อมูลต้นทาง", { exact: true })).toBeVisible();
    await expect(page.getByText("ยอดโบนัสรวม 99.00 บาท", { exact: true })).toBeVisible();
    await expect(page.getByRole("alertdialog", { name: "ออกจากการประเมินโบนัส" })).toHaveCount(0);
    expect(errors.filter(message => message.includes("test draft quota"))).toEqual([]);
    await branch.getByRole("button", { name: "เปิด REX-IND-2", exact: true }).click();
    await expect(page.getByText("ไม่สามารถเก็บแบบประเมินชั่วคราวได้ กรุณาลองใหม่ก่อนเปิดข้อมูลต้นทาง", { exact: true })).toHaveCount(0);
    await page.getByRole("alertdialog", { name: "ออกจากการประเมินโบนัส" }).getByRole("button", { name: "ออกจากหน้านี้", exact: true }).click();
    await expect(page.getByRole("heading", { name: "โบนัสรายบุคคล", exact: true })).toHaveCount(0); await page.getByRole("dialog", { name: "REX-IND-2", exact: true }).getByRole("button", { name: "ปิด", exact: true }).click();
    await page.getByRole("button", { name: "โบนัสรายบุคคล", exact: true }).click();
    await expect(page.getByRole("button", { name: "2020-01-02 Individual B", exact: true })).toHaveAttribute("aria-pressed", "true");
  } finally { await context.close(); }
});

test("draft cleanup failure cannot hide a committed bonus result", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await prepare(page);
    let confirmations = 0;
    await page.route("**/api/lanflow/branch-bonuses", async route => {
      if (route.request().postDataJSON().action === "confirmIndividual") confirmations++;
      return route.continue();
    });
    await page.evaluate(actor => {
      const originalSet = Storage.prototype.setItem, original = Storage.prototype.removeItem; let failIntent = true;
      Storage.prototype.setItem = function(key, value) {
        if (this === localStorage && key === `lanflow:individual-bonus:${actor}` && failIntent) { failIntent = false; throw new DOMException("test intent storage blocked", "SecurityError"); }
        return originalSet.call(this, key, value);
      };
      Storage.prototype.removeItem = function(key) {
        if (this === sessionStorage && key === `lanflow:individual-bonus:${actor}:draft`) throw new DOMException("test draft removal blocked", "SecurityError");
        return original.call(this, key);
      };
    }, individualActor);
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect(page.getByText("test intent storage blocked", { exact: true })).toBeVisible();
    expect(confirmations).toBe(0);
    expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("0");
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect.poll(() => individualTestSql("select count(*) from public.individual_bonuses")).toBe("1");
    expect(confirmations).toBe(1);
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "ตรวจผลคำขอเดิม", exact: true })).toHaveCount(0);
    await expect(page.getByText("test draft removal blocked", { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});


test("pending-intent cleanup failure preserves the committed result and the exact retry identity", async ({ browser }) => {
  const { page, context } = await open(browser); const identities: string[] = [];
  try {
    await prepare(page);
    await page.route("**/api/lanflow/branch-bonuses", async route => {
      const body = route.request().postDataJSON(); if (body.action === "confirmIndividual") identities.push(body.id);
      return route.continue();
    });
    await page.evaluate(actor => {
      const original = Storage.prototype.removeItem; let fail = true;
      Storage.prototype.removeItem = function(key) {
        if (this === localStorage && key === `lanflow:individual-bonus:${actor}` && fail) { fail = false; throw new DOMException("test pending cleanup blocked", "SecurityError"); }
        return original.call(this, key);
      };
    }, individualActor);
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect.poll(() => individualTestSql("select count(*) from public.individual_bonuses")).toBe("1");
    expect(identities).toHaveLength(1);
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeDisabled();
    await expect(page.getByText("บันทึกโบนัสสำเร็จแล้ว กรุณาตรวจคำขอเดิมอีกครั้งเพื่อจบรายการ", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "ตรวจผลคำขอเดิม", exact: true }).click();
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeEnabled();
    expect(identities).toEqual([identities[0], identities[0]]);
    expect(individualTestSql("select count(*) from public.individual_bonuses")).toBe("1");
    expect(await page.evaluate(actor => localStorage.getItem(`lanflow:individual-bonus:${actor}`), individualActor)).toBeNull();
  } finally { await context.close(); }
});


test("decimal input rounds the entered rate before a click preview and saves that exact reviewed rate", async ({ browser }) => {
  const { page, context } = await open(browser);
  try {
    await prepare(page);
    await page.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
    const branch = page.locator("fieldset section").filter({ has: page.getByRole("heading", { name: "Individual B · ยางพารา", exact: true }) });
    await branch.getByLabel("อัตราโบนัสต่อกิโลกรัม (บาท)", { exact: true }).fill("10.075");
    const [request] = await Promise.all([
      page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === "/api/lanflow/branch-bonuses" && request.postDataJSON().action === "previewIndividual"),
      page.getByRole("button", { name: "ถัดไป: คำนวณและตรวจยอด", exact: true }).click(),
    ]);
    expect(request.postDataJSON().input.branches.find((b: { locationId: string }) => b.locationId === individualB).rate).toBe(10.08);
    await expect(page.getByText("ยอดโบนัสรวม 11,143.00 บาท", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "ยืนยันโบนัสรายบุคคล", exact: true }).click();
    await expect(page.getByRole("button", { name: "ลบผลโบนัสนี้", exact: true })).toBeVisible();
    expect(individualTestSql("select snapshot->'branches'->1->'settings'->>'rate' from public.individual_bonuses")).toBe("10.08");
    expect(individualTestSql("select (snapshot->>'amount')::numeric=11143 from public.individual_bonuses")).toBe("t");
  } finally { await context.close(); }
});
