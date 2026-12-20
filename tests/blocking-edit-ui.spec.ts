import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import ts from "typescript";

type Harness = Window & {
  runBlockingEdit: (action: (signal: AbortSignal) => Promise<void>, title?: string) => Promise<void>;
  finish: () => void;
  fail: () => void;
  outcome?: string;
  clicks: number;
  aborted?: boolean;
};
const source = ts.transpileModule(readFileSync("src/lib/run-blocking-edit.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

for (const nested of [false, true]) for (const failed of [false, true]) {
  test(`edit loader blocks clicks and Escape, then releases on ${failed ? "failure" : "success"} (nested=${nested})`, async ({ page }) => {
    await page.setContent('<button id="edit">แก้ทดสอบ</button><button id="other">ปุ่มอื่น</button>');
    await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
    await page.evaluate((nested) => {
      const win = window as unknown as Harness;
      win.clicks = 0;
      if (nested) {
        const parent = document.createElement("dialog");
        parent.id = "parent";
        parent.setAttribute("aria-label", "หน้าต่างเดิม");
        parent.append(document.querySelector("#edit")!, document.querySelector("#other")!);
        document.body.append(parent);
        parent.showModal();
        window.addEventListener("keydown", event => { if (event.key === "Escape") parent.close(); });
      }
      document.querySelector("#other")!.addEventListener("click", () => { win.clicks++; });
      document.querySelector("#edit")!.addEventListener("click", () => {
        void win.runBlockingEdit(() => new Promise<void>((resolve, reject) => {
          win.finish = resolve;
          win.fail = () => reject(new Error("โหลดไม่สำเร็จ"));
        })).then(() => { win.outcome = "success"; }, error => { win.outcome = error.message; });
      });
    }, nested);
    const other = await page.locator("#other").boundingBox();
    await page.getByRole("button", { name: "แก้ทดสอบ" }).click();
    const loading = page.getByRole("dialog", { name: "กำลังโหลดข้อมูลเพื่อแก้ไข...", exact: true });
    await expect(loading).toBeVisible();
    await page.mouse.click(other!.x + other!.width / 2, other!.y + other!.height / 2);
    await page.mouse.click(1, 1);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.id)).not.toBe("other");
    expect(await page.evaluate(() => (window as unknown as Harness).clicks)).toBe(0);
    await expect(loading).toBeVisible();
    await page.evaluate(failed => { if (failed) (window as unknown as Harness).fail(); else (window as unknown as Harness).finish(); }, failed);
    await expect(loading).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Harness).outcome)).toBe(failed ? "โหลดไม่สำเร็จ" : "success");
    if (nested) expect(await page.locator("#parent").evaluate((element: HTMLDialogElement) => element.open)).toBe(true);
    await page.getByRole("button", { name: "ปุ่มอื่น" }).click();
    expect(await page.evaluate(() => (window as unknown as Harness).clicks)).toBe(1);
  });
}

test("a stalled edit read releases the page after 30 seconds and ignores late completion", async ({ page }) => {
  await page.clock.install();
  await page.setContent('<button id="edit">แก้ทดสอบ</button><button id="other">ปุ่มอื่น</button>');
  await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
  await page.evaluate(() => {
    const win = window as unknown as Harness;
    document.querySelector("#edit")!.addEventListener("click", () => {
      void win.runBlockingEdit(signal => new Promise<void>(resolve => {
        win.finish = resolve;
        signal.addEventListener("abort", () => { win.aborted = true; });
      }))
        .then(() => { win.outcome = "success"; }, error => { win.outcome = error.message; });
    });
  });
  await page.getByRole("button", { name: "แก้ทดสอบ" }).click();
  const loading = page.getByRole("dialog", { name: "กำลังโหลดข้อมูลเพื่อแก้ไข...", exact: true });
  await expect(loading).toBeVisible();
  await page.clock.fastForward(30_001);
  await expect(loading).toHaveCount(0, { timeout: 1000 });
  expect(await page.evaluate(() => (window as unknown as Harness).outcome)).toContain("หมดเวลา");
  expect(await page.evaluate(() => (window as unknown as Harness).aborted)).toBe(true);
  await page.getByRole("button", { name: "ปุ่มอื่น" }).click();
  await page.evaluate(() => (window as unknown as Harness).finish());
  expect(await page.evaluate(() => (window as unknown as Harness).outcome)).not.toBe("success");
});

for (const settles of ["resolve", "reject"] as const) test(`a read settling on abort preserves its deadline error (${settles})`, async ({ page }) => {
  await page.clock.install();
  await page.setContent("<main>ทดสอบหมดเวลา</main>");
  await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
  await page.evaluate(settles => {
    const win = window as unknown as Harness;
    void win.runBlockingEdit(signal => new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => { if (settles === "resolve") resolve(); else reject(new Error("cancelled")); });
    })).then(() => { win.outcome = "success"; }, error => { win.outcome = error.message; });
  }, settles);
  await page.clock.fastForward(30_001);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as Harness).outcome)).toContain("หมดเวลา");
});

for (const first of ["first", "second"] as const) test(`overlapping loaders close only their own dialog (${first} finishes first)`, async ({ page }) => {
  await page.setContent("<main>ทดสอบโหลดพร้อมกัน</main>");
  await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
  await page.evaluate(() => {
    const win = window as unknown as Harness;
    void win.runBlockingEdit(() => new Promise<void>(resolve => { win.finish = resolve; }));
    void win.runBlockingEdit(() => new Promise<void>(resolve => { win.fail = resolve; }));
  });
  await expect(page.locator("dialog[open]")).toHaveCount(2);
  await page.evaluate(first => { if (first === "first") (window as unknown as Harness).finish(); else (window as unknown as Harness).fail(); }, first);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.evaluate(first => { if (first === "first") (window as unknown as Harness).fail(); else (window as unknown as Harness).finish(); }, first);
  await expect(page.locator("dialog")).toHaveCount(0);
});

test("a synchronous read failure removes the blocker and releases its signal", async ({ page }) => {
  await page.setContent("<main>ทดสอบข้อผิดพลาด</main>");
  await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
  const result = await page.evaluate(async () => {
    let readSignal: AbortSignal | undefined;
    let message = "";
    try {
      await (window as unknown as Harness).runBlockingEdit(signal => { readSignal = signal; throw new Error("อ่านไม่สำเร็จ"); });
    } catch (error) { message = (error as Error).message; }
    return { message, aborted: readSignal?.aborted, dialogs: document.querySelectorAll("dialog").length };
  });
  expect(result).toEqual({ message: "อ่านไม่สำเร็จ", aborted: true, dialogs: 0 });
});

test("failure to show a native modal does not start a read or leave a blocker", async ({ page }) => {
  await page.setContent("<main>ทดสอบเปิดหน้าต่างไม่สำเร็จ</main>");
  await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
  const result = await page.evaluate(async () => {
    HTMLDialogElement.prototype.showModal = () => { throw new Error("modal unavailable"); };
    let calls = 0, message = "";
    try {
      await (window as unknown as Harness).runBlockingEdit(async () => { calls++; });
    } catch (error) { message = (error as Error).message; }
    return { message, calls, dialogs: document.querySelectorAll("dialog").length };
  });
  expect(result).toEqual({ message: "modal unavailable", calls: 0, dialogs: 0 });
});

test("a loading title is literal text rather than executable markup", async ({ page }) => {
  await page.setContent("<main>ทดสอบข้อความ</main>");
  await page.addScriptTag({ content: `{ const exports = {}; ${source}; window.runBlockingEdit = exports.runBlockingEdit; }` });
  const title = '<img src="missing" onerror="window.injected=true">';
  await page.evaluate(title => {
    const win = window as unknown as Harness;
    void win.runBlockingEdit(() => new Promise<void>(resolve => { win.finish = resolve; }), title);
  }, title);
  await expect(page.getByRole("dialog", { name: title, exact: true })).toBeVisible();
  await expect(page.locator("dialog img")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as Harness).finish());
  await expect(page.locator("dialog")).toHaveCount(0);
});
