import { expect, test, type Page } from "@playwright/test";

const location = "8d080000-0000-4000-8000-000000000011";
const firstId = "8d080000-0000-4000-8000-000000000021";
const secondId = "8d080000-0000-4000-8000-000000000022";
const common = { default_location_id: location, class: "สาขานี้จ่าย", fsc_status: "no", revision_no: 0, record_status: "active" };

async function fixture(page: Page, farm?: { address: string | null; card_number: string }, initialReadFailure = false) {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  let failure = false, delay = 0, lostReply = false;
  let readFailure = initialReadFailure;
  let rejection = { code: "42501", message: "Master data access denied" };
  await page.route("http://127.0.0.1:55991/**", async route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split("/").pop()!;
    if (request.method() === "OPTIONS") { await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" } }); return; }
    let body: unknown;
    if (request.method() === "POST") {
      const value = request.postDataJSON() as Record<string, unknown>;
      calls.push({ name, body: value });
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (lostReply) { await route.abort("failed"); return; }
      if (failure) { await route.fulfill({ status: 403, json: rejection, headers: { "access-control-allow-origin": "*" } }); return; }
      body = { id: firstId, memberId: "690123" };
    } else if (name === "customers" || name === "transport_staffs") {
      if (readFailure) { await route.fulfill({ status: 403, json: { code: "42501", message: "private upstream diagnostics" }, headers: { "access-control-allow-origin": "*" } }); return; }
      body = [
        { ...common, id: secondId, main_name: "Newest name", created_at: "2026-12-08T10:00:00Z", legacy_member_id: "690002" },
        { ...common, id: firstId, main_name: "Oldest name", created_at: "2020-01-01T00:00:00Z", legacy_member_id: "630001",
          customer_farms: farm ? [{ id: "farm-fixture", owner_name: "", ...farm }] : [] },
      ];
    } else body = {};
    await route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/");
  if (!initialReadFailure) await expect(page.getByRole("cell", { name: "Newest name", exact: true })).toBeVisible();
  return { calls, failReads: (value: boolean) => { readFailure = value; }, reject: (code: string, message: string) => { rejection = { code, message }; failure = true; }, loseReply: (value: boolean) => { lostReply = value; }, fail: (value: boolean) => { failure = value; }, slow: (value: number) => { delay = value; } };
}

test("customer saving preserves a farm containing only a card number", async ({ page }) => {
  const f = await fixture(page);
  await page.getByRole("button", { name: "เพิ่มลูกค้าใหม่", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อหลัก", { exact: true }).fill("Card-only farm");
  await dialog.getByRole("button", { name: "เพิ่มข้อมูลฟาร์ม" }).click();
  await dialog.getByPlaceholder("เลขบัตรประชาชน 13 หลัก").fill("1234567890123");
  await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((f.calls[0].body.payload as { farms: unknown[] }).farms).toEqual([
    { ownerName: "", address: "", cardNumber: "1234567890123" },
  ]);
});

test("customer editing tolerates a nullable legacy farm address", async ({ page }) => {
  const f = await fixture(page, { address: null, card_number: "1234567890123" });
  await page.getByRole("row").filter({ hasText: "Oldest name" }).getByRole("button", { name: "แก้ไขข้อมูลลูกค้า", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((f.calls[0].body.payload as { farms: unknown[] }).farms).toEqual([
    { ownerName: "", address: "", cardNumber: "1234567890123" },
  ]);
});

test("card-only farm still validates the card length before sending", async ({ page }) => {
  const f = await fixture(page);
  await page.getByRole("button", { name: "เพิ่มลูกค้าใหม่", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อหลัก", { exact: true }).fill("Invalid card-only farm");
  await dialog.getByRole("button", { name: "เพิ่มข้อมูลฟาร์ม" }).click();
  await dialog.getByPlaceholder("เลขบัตรประชาชน 13 หลัก").fill("123456789012");
  await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
  await expect(dialog).toContainText("ต้องเป็นตัวเลข 13 หลัก");
  expect(f.calls).toEqual([]);
});

test("ambiguous create retries the identical command and prevents editing until resolved", async ({ page }) => {
  const f = await fixture(page); f.loseReply(true);
  await page.getByRole("button", { name: "เพิ่มลูกค้าใหม่", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อหลัก").fill("Lost response");
  await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "ตรวจผลอีกครั้ง", exact: true })).toBeEnabled();
  await expect(dialog.getByLabel("ชื่อหลัก")).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "กำลังดำเนินการ ไม่สามารถปิดได้" })).toBeDisabled();
  f.loseReply(false);
  await dialog.getByRole("button", { name: "ตรวจผลอีกครั้ง", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(f.calls).toHaveLength(2);
  expect(f.calls[1].body).toEqual(f.calls[0].body);
});

test("customer branch filter displays the actual branch name and matches defaultLocationId", async ({ page }) => {
  await fixture(page);
  const filter = page.getByLabel("กรองสาขาลูกค้า");
  await expect(filter.locator(`option[value="${location}"]`)).toHaveText("สาขาทดสอบ");
  await filter.selectOption(location);
  await expect(page.getByRole("cell", { name: "Newest name", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Oldest name", exact: true })).toBeVisible();
});

for (const kind of ["customer", "transport"]) test(`${kind}: compact modal fits the viewport and restores focus`, async ({ page }) => {
  await fixture(page);
  if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
  await page.screenshot({ path: `output/master-data/${kind}-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const create = page.getByRole("button", { name: kind === "customer" ? "เพิ่มลูกค้าใหม่" : "เพิ่มขนส่งและพนักงานใหม่", exact: true });
  await create.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("ชื่อหลัก")).toBeVisible();
  const panel = dialog.locator(".landscape-modal-panel");
  expect((await panel.boundingBox())!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `output/master-data/${kind}-mobile-modal.png` });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(create).toBeFocused();
});

test("delete failure stays in the confirmation and success requires a matching acknowledgement", async ({ page }) => {
  const f = await fixture(page); f.fail(true);
  await page.getByRole("row").filter({ hasText: "Oldest name" }).getByRole("button", { name: "ลบข้อมูลลูกค้า", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "ยืนยันการลบ" });
  await dialog.getByRole("button", { name: "ลบข้อมูล", exact: true }).click();
  await expect(dialog).toContainText("ไม่มีสิทธิ์");
  f.fail(false);
  await dialog.getByRole("button", { name: "ลบข้อมูล", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(f.calls.map(c => c.name)).toEqual(["delete_master_data", "delete_master_data"]);
});

for (const kind of ["customer", "transport"] as const) {
  test(`${kind}: failed list loading reports an error and can retry without pretending the list is empty`, async ({ page }) => {
    const f = await fixture(page, undefined, true);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    const alert = page.getByRole("alert").filter({ hasText: "โหลดรายชื่อไม่สำเร็จ" });
    await expect(alert).toContainText("โหลดรายชื่อไม่สำเร็จ");
    await expect(page.getByText(/ไม่พบข้อมูลสมาชิกหรือลูกค้าในตารางคิวรี|ไม่พบข้อมูลขนส่งและพนักงาน/)).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("private upstream diagnostics");
    f.failReads(false);
    await alert.getByRole("button", { name: "ลองโหลดอีกครั้ง", exact: true }).click();
    await expect(page.getByRole("cell", { name: "Newest name", exact: true })).toBeVisible();
    await expect(alert).toHaveCount(0);
    expect(f.calls).toEqual([]);
  });

  test(`${kind}: failed refresh keeps cached rows and warns that the list may be stale`, async ({ page }) => {
    const f = await fixture(page);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    await expect(page.getByRole("cell", { name: "Newest name", exact: true })).toBeVisible();
    f.failReads(true);
    await page.getByLabel("บทบาททดสอบ").selectOption("readonly");
    const alert = page.getByRole("alert").filter({ hasText: "โหลดรายชื่อไม่สำเร็จ" });
    await expect(alert).toContainText("ข้อมูลที่แสดงอาจยังไม่ใช่ข้อมูลล่าสุด");
    await expect(page.getByRole("cell", { name: "Newest name", exact: true })).toBeVisible();
    f.failReads(false);
    await alert.getByRole("button", { name: "ลองโหลดอีกครั้ง", exact: true }).click();
    await expect(alert).toHaveCount(0);
    expect(f.calls).toEqual([]);
  });

  test(`${kind}: changing the module owner closes its delete confirmation`, async ({ page }) => {
    const f = await fixture(page);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    await page.getByRole("row").filter({ hasText: "Oldest name" }).getByRole("button", {
      name: kind === "customer" ? "ลบข้อมูลลูกค้า" : "ลบ", exact: true,
    }).click();
    await expect(page.getByRole("alertdialog", { name: "ยืนยันการลบ" })).toBeVisible();
    // Simulate a profile/permission update arriving independently of the open popup.
    await page.getByLabel("บทบาททดสอบ").selectOption("readonly", { force: true });
    await expect(page.getByRole("alertdialog", { name: "ยืนยันการลบ" })).toHaveCount(0);
    expect(f.calls).toEqual([]);
  });

  for (const outcome of ["error", "success"]) test(`${kind}: a late delete ${outcome} cannot modify the next owner's confirmation`, async ({ page }) => {
    const f = await fixture(page); f.slow(900);
    if (outcome === "error") f.reject("23503", "Referenced row");
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    const deleteLabel = kind === "customer" ? "ลบข้อมูลลูกค้า" : "ลบ";
    await page.getByRole("row").filter({ hasText: "Oldest name" }).getByRole("button", { name: deleteLabel, exact: true }).click();
    await page.getByRole("alertdialog", { name: "ยืนยันการลบ" }).getByRole("button", { name: "ลบข้อมูล", exact: true }).click();
    await expect.poll(() => f.calls.length).toBe(1);
    await page.getByLabel("บทบาททดสอบ").selectOption("delegated", { force: true });
    await page.getByRole("row", { includeHidden: true }).filter({ hasText: "Newest name" }).getByRole("button", { name: deleteLabel, exact: true, includeHidden: true }).dispatchEvent("click");
    const dialog = page.getByRole("alertdialog", { name: "ยืนยันการลบ" });
    await expect(dialog).toContainText("Newest name");
    await page.waitForTimeout(1100);
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText("มีบิล รายการโอน หรือรายการอื่นอ้างอิงอยู่");
    await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  });

  test(`${kind}: edit retry keeps its original revision and request identity`, async ({ page }) => {
    const f = await fixture(page); f.loseReply(true);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    await page.getByRole("row").filter({ hasText: "Oldest name" }).getByRole("button", {
      name: kind === "customer" ? "แก้ไขข้อมูลลูกค้า" : "แก้ไข", exact: true,
    }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("ชื่อหลัก").fill("Edited name");
    await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "ตรวจผลอีกครั้ง", exact: true })).toBeEnabled();
    f.loseReply(false);
    await dialog.getByRole("button", { name: "ตรวจผลอีกครั้ง", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1].body).toEqual(f.calls[0].body);
    expect(f.calls[0].body.payload).toMatchObject({ expectedRevisionNo: 0, requestId: expect.any(String) });
  });

  for (const operation of ["delete", "move"] as const) test(`${kind}: ${operation} blocked by business references explains the reason without closing`, async ({ page }) => {
    const f = await fixture(page); f.reject("23503", "Cannot modify: business records reference this name");
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    if (operation === "delete") {
      await page.getByRole("row").filter({ hasText: "Oldest name" }).getByRole("button", { name: kind === "customer" ? "ลบข้อมูลลูกค้า" : "ลบ", exact: true }).click();
      const dialog = page.getByRole("alertdialog", { name: "ยืนยันการลบ" });
      await dialog.getByRole("button", { name: "ลบข้อมูล", exact: true }).click();
      await expect(dialog).toContainText("ไม่สามารถลบรายชื่อนี้ได้");
      await expect(dialog).toContainText("มีบิล รายการโอน หรือรายการอื่นอ้างอิงอยู่");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    } else {
      await page.getByRole("button", { name: kind === "customer" ? "ย้ายประเภทลูกค้า" : "ย้ายประเภทขนส่งและพนักงาน", exact: true }).first().click();
      const dialog = page.getByRole("alertdialog", { name: "ยืนยันย้ายประเภทรายชื่อ" });
      if (kind === "transport") await dialog.getByLabel("ประเภทการจ่ายเงิน").selectOption("สาขานี้จ่าย");
      await dialog.getByRole("button", { name: "ยืนยันย้าย", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("ไม่สามารถย้ายรายชื่อนี้ได้");
      await expect(dialog.getByRole("alert")).toContainText("มีบิล รายการโอน หรือรายการอื่นอ้างอิงอยู่");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    }
    expect(f.calls).toHaveLength(1);
  });

  test(`${kind}: sorting and read-only controls match delegated permission`, async ({ page }) => {
    await fixture(page);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    const names = page.locator("tbody tr").filter({ has: page.getByRole("cell", { name: /Newest name|Oldest name/ }) });
    await expect(names.first()).toContainText("Newest name");
    await page.getByRole("button", { name: "สลับลำดับวันที่สร้างรายชื่อ" }).click();
    await expect(names.first()).toContainText("Oldest name");
    await page.getByLabel("บทบาททดสอบ").selectOption("readonly");
    await expect(page.getByRole("button", { name: /^เพิ่ม(ลูกค้า|ข้อมูลขนส่ง|ขนส่ง)/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(แก้ไขข้อมูลลูกค้า|ลบข้อมูลลูกค้า|แก้ไข|ลบ|ย้ายประเภท)/ })).toHaveCount(0);
    await page.getByRole("button", { name: "เปิดสิทธิ์จัดการลูกค้าและขนส่ง/พนักงาน", exact: true }).click();
    await expect(page.getByRole("button", { name: kind === "customer" ? "ย้ายประเภทลูกค้า" : "ย้ายประเภทขนส่งและพนักงาน", exact: true })).toHaveCount(2);
  });

  test(`${kind}: pending save locks close and Enter, failure retains form for retry`, async ({ page }) => {
    const f = await fixture(page); f.slow(700); f.fail(true);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    await page.getByRole("button", { name: kind === "customer" ? "เพิ่มลูกค้าใหม่" : "เพิ่มขนส่งและพนักงานใหม่", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("ชื่อหลัก", { exact: true }).fill("Saved name");
    await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "กำลังบันทึก…", exact: true })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "กำลังดำเนินการ ไม่สามารถปิดได้" })).toBeDisabled();
    await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText("ไม่มีสิทธิ์");
    expect(f.calls).toHaveLength(1);
    await expect(dialog.getByLabel("ชื่อหลัก")).toHaveValue("Saved name");
    f.fail(false); f.slow(0);
    await dialog.getByRole("button", { name: "บันทึกข้อมูล", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(f.calls).toHaveLength(2);
    const payloads = f.calls.map(c => c.body.payload as Record<string, unknown>);
    expect(payloads[0].idempotencyKey).toBe(payloads[1].idempotencyKey);
  });

  test(`${kind}: move uses alertdialog and validates customer destination`, async ({ page }) => {
    const f = await fixture(page);
    if (kind === "transport") await page.getByRole("button", { name: "สลับหน้า", exact: true }).click();
    await page.getByRole("button", { name: kind === "customer" ? "ย้ายประเภทลูกค้า" : "ย้ายประเภทขนส่งและพนักงาน", exact: true }).first().click();
    const dialog = page.getByRole("alertdialog", { name: "ยืนยันย้ายประเภทรายชื่อ" });
    await expect(dialog).toContainText("ข้อมูลที่ลบจะไม่กลับมา");
    if (kind === "transport") {
      await dialog.getByRole("button", { name: "ยืนยันย้าย", exact: true }).click();
      expect(f.calls).toHaveLength(0);
      await dialog.getByLabel("ประเภทการจ่ายเงิน").selectOption("สาขาใหญ่จ่าย");
      await expect(dialog.getByLabel("FSC", { exact: true })).toHaveValue("no");
    }
    await dialog.getByRole("button", { name: "ยืนยันย้าย", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(f.calls[0].name).toBe("move_master_data");
    expect((f.calls[0].body.payload as Record<string, unknown>).sourceType).toBe(kind);
  });
}
