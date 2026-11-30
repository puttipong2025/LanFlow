import { expect, test } from "@playwright/test";
import { buildCashCountCameraHarness } from "../helpers/cash-count-camera-harness";

test.use({ permissions: ["camera"], launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });
let openAccount: Awaited<ReturnType<typeof buildCashCountCameraHarness>>;
test.beforeAll(async () => { openAccount = await buildCashCountCameraHarness(); });

for (const [name, message] of [
  ["NotAllowedError", "ยังไม่ได้รับอนุญาตให้ใช้กล้อง"],
  ["NotReadableError", "ปิดแอปหรือแท็บอื่นที่ใช้กล้อง"],
  ["NotFoundError", "ไม่พบกล้องที่พร้อมใช้งาน"],
] as const) {
  test(`camera ${name} explains the cause and can retry`, async ({ page }) => {
    await page.addInitScript((errorName) => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      let attempts = 0;
      navigator.mediaDevices.getUserMedia = (constraints) => ++attempts === 1
        ? Promise.reject(new DOMException("camera failure", errorName)) : original(constraints);
    }, name);
    await openAccount(page);
    await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
    await page.getByRole("button", { name: "ถ่ายใหม่", exact: true }).click();
    const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
    await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeEnabled();
    await camera.getByRole("button", { name: "ปิด", exact: true }).click();
    await expect(camera).toBeHidden();
    await expect(page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true })).toBeFocused();
  });
}

test("unsupported camera settings fall back and the shutter stays inside the bottom center", async ({ page }) => {
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) => constraints?.video === true
      ? original(constraints) : Promise.reject(new DOMException("unsupported settings", "OverconstrainedError"));
  });
  await openAccount(page);
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
  const shutter = camera.getByRole("button", { name: "ถ่ายรูป", exact: true });
  await expect(shutter).toBeEnabled();
  for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    const frame = await camera.locator("video").boundingBox();
    const button = await shutter.boundingBox();
    expect(frame).not.toBeNull(); expect(button).not.toBeNull();
    expect(Math.abs(button!.x + button!.width / 2 - frame!.x - frame!.width / 2)).toBeLessThan(2);
    expect(button!.y).toBeGreaterThan(frame!.y + frame!.height / 2);
    expect(button!.y + button!.height).toBeLessThanOrEqual(frame!.y + frame!.height);
    expect(button!.y + button!.height).toBeLessThan(viewport.height);
    await page.screenshot({ path: test.info().outputPath(`camera-${viewport.width}.png`) });
  }
  await page.keyboard.press("Escape");
  await expect(camera).toBeHidden();
});

test("a rejected camera request from a closed dialog cannot close the next camera", async ({ page }) => {
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let attempts = 0;
    navigator.mediaDevices.getUserMedia = (constraints) => ++attempts === 1
      ? new Promise((_resolve, reject) => Object.assign(window, { rejectOldCamera: () => reject(new DOMException("old request", "NotAllowedError")) }))
      : original(constraints);
  });
  await openAccount(page);
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
  await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeDisabled();
  await camera.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeEnabled();
  await page.evaluate(() => (window as Window & { rejectOldCamera?: () => void }).rejectOldCamera?.());
  await expect(camera).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("camera photos still run OCR, block unreadable amounts and require confirmation after every retake", async ({ page }) => {
  await openAccount(page);
  let reads = 0;
  await page.route("**/api/lanflow/cash-counts/ocr", (route) => {
    expect(route.request().postDataBuffer()!.byteLength).toBeGreaterThan(1000);
    reads++;
    return route.fulfill(reads === 1 ? { status: 422, json: { error: "ยอดไม่แน่ชัด กรุณาถ่ายใหม่" } }
      : { json: { evidenceId: `cc310000-0000-4000-8000-${String(reads).padStart(12, "0")}`, amount: 123.45 } });
  });
  const save = page.getByRole("button", { name: "ยืนยันและส่งผล", exact: true });
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.getByRole("button", { name: attempt === 1 ? "ถ่ายยอดบัญชี" : "ถ่ายใหม่", exact: true }).click();
    const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
    await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeEnabled();
    await camera.getByRole("button", { name: "ถ่ายรูป", exact: true }).click();
    await expect(camera).toBeHidden();
    await expect(save).toBeDisabled();
    if (attempt === 1) await expect(page.getByRole("alert")).toContainText("ยอดไม่แน่ชัด");
    else {
      const confirmation = page.getByRole("checkbox", { name: "ยอดตรงกับรูป", exact: true });
      await expect(confirmation).not.toBeChecked();
      await confirmation.check(); await expect(save).toBeEnabled();
    }
  }
  expect(reads).toBe(3);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
});

test("a late stream from a closed camera is stopped without replacing the current stream", async ({ page }) => {
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let attempts = 0;
    navigator.mediaDevices.getUserMedia = (constraints) => ++attempts === 1
      ? original(constraints).then((stream) => new Promise((resolve) => Object.assign(window, {
        finishOldCamera: () => resolve(stream), oldCameraTrack: stream.getVideoTracks()[0],
      }))) : original(constraints);
  });
  await openAccount(page);
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  await page.waitForFunction(() => "finishOldCamera" in window);
  const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
  await camera.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeEnabled();
  await page.evaluate(() => (window as Window & { finishOldCamera?: () => void }).finishOldCamera?.());
  await expect.poll(() => page.evaluate(() => (window as Window & { oldCameraTrack?: MediaStreamTrack }).oldCameraTrack?.readyState)).toBe("ended");
  expect(await camera.locator("video").evaluate((video) => (video as HTMLVideoElement).srcObject instanceof MediaStream && ((video as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0].readyState)).toBe("live");
  await camera.getByRole("button", { name: "ปิด", exact: true }).click();
});

test("malformed successful OCR responses cannot crash the form or become usable balances", async ({ page }) => {
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  await openAccount(page);
  await page.route("**/api/lanflow/cash-counts/ocr", (route) => route.fulfill({ json: {
    evidenceId: "cc310000-0000-4000-8000-000000000001", amount: null,
  } }));
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
  await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeEnabled();
  await camera.getByRole("button", { name: "ถ่ายรูป", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("ผลอ่านยอดไม่ถูกต้อง");
  await expect(page.getByRole("button", { name: "ยืนยันและส่งผล", exact: true })).toBeDisabled();
  expect(crashes).toEqual([]);
});

test("an ended camera cannot submit a stale video frame to OCR", async ({ page }) => {
  await openAccount(page);
  let reads = 0;
  await page.route("**/api/lanflow/cash-counts/ocr", (route) => { reads++; return route.fulfill({ json: { evidenceId: "unexpected", amount: 123 } }); });
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
  await expect(camera.getByRole("button", { name: "ถ่ายรูป", exact: true })).toBeEnabled();
  await camera.locator("video").evaluate((video) => ((video as HTMLVideoElement).srcObject as MediaStream).getTracks().forEach((track) => track.stop()));
  await camera.getByRole("button", { name: "ถ่ายรูป", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("กล้องหยุดทำงาน");
  expect(reads).toBe(0);
});

test("double tapping capture and closing during image encoding cannot upload a cancelled photo", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    let encodings = 0;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      encodings++;
      Object.assign(window, { photoEncodings: encodings });
      if (encodings === 1) Object.assign(window, { finishPhoto: () => original.call(this, callback, type, quality) });
      else original.call(this, callback, type, quality);
    };
  });
  await openAccount(page);
  let reads = 0;
  await page.route("**/api/lanflow/cash-counts/ocr", (route) => { reads++; return route.fulfill({ json: { evidenceId: "cc310000-0000-4000-8000-000000000001", amount: 123.45 } }); });
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  const camera = page.getByRole("dialog", { name: "ถ่ายยอดบัญชี", exact: true });
  const shutter = camera.getByRole("button", { name: "ถ่ายรูป", exact: true });
  await expect(shutter).toBeEnabled();
  await shutter.evaluate((button) => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  expect(await page.evaluate(() => (window as Window & { photoEncodings?: number }).photoEncodings)).toBe(1);
  await camera.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.getByRole("button", { name: "ถ่ายยอดบัญชี", exact: true }).click();
  await page.evaluate(() => (window as Window & { finishPhoto?: () => void }).finishPhoto?.());
  await expect(shutter).toBeEnabled();
  expect(reads).toBe(0);
  await shutter.click();
  await expect(page.getByRole("checkbox", { name: "ยอดตรงกับรูป", exact: true })).toBeVisible();
  expect(reads).toBe(1);
});
