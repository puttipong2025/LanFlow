import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

let bundle: string;
let css: string;
const config = {
  enabled: false, chatId: "-1000000000000", startTime: "08:00", endTime: "20:00",
  intervalMinutes: 60, tokenConfigured: true, lastAttemptAt: null, lastSuccessAt: null,
  lastError: null, updatedAt: "2026-12-04T03:00:00Z", updatedByName: "ผู้จัดการ",
};
test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-telegram-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const mock = join(directory, "auth.ts");
  writeFileSync(mock, "export const authFetch=(...args)=>fetch(...args);");
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `import {createRoot} from 'react-dom/client';import {useState} from 'react';
    import {TelegramBadgeConfigModal} from '@/components/lanflow/TelegramBadgeConfigModal';
    function App(){const [open,setOpen]=useState(false);return <><button onClick={()=>setOpen(true)}>เปิด Telegram</button>{open&&<TelegramBadgeConfigModal onClose={()=>setOpen(false)}/>}</>}
    createRoot(document.getElementById('root')).render(<App/>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")],
        alias: { "@/lib/auth-fetch": mock, "@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css",
    "--content", "src/components/lanflow/TelegramBadgeConfigModal.tsx,src/components/shared/ModalShell.tsx"], { encoding: "utf8" });
});

for (const width of [375, 1280]) {
  test(`cash-only Telegram config saves and tests without Dashboard requests at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const calls: Array<{ path: string; method: string; body: Record<string, unknown> | null }> = [];
    await page.route("https://telegram-ui.test/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      calls.push({ path, method: request.method(), body: request.postDataJSON() });
      if (path === "/api/lanflow/telegram-badge/config") {
        return route.fulfill({ json: config });
      }
      if (path === "/api/lanflow/telegram-badge/test") return route.fulfill({ json: { success: true } });
      return route.fulfill({ status: 500, json: { errorMessage: "Unexpected dependency" } });
    });
    await page.goto("https://telegram-ui.test/");
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle });
    await page.getByRole("button", { name: "เปิด Telegram" }).click();
    const dialog = page.getByRole("dialog", { name: "ตั้งค่าการแจ้งเตือน Telegram" });
    await expect(dialog.getByLabel("Chat ID")).toHaveValue(config.chatId);
    await expect(dialog.getByLabel("เวลาเริ่ม")).toHaveValue("08:00");
    await expect(dialog.getByLabel("เวลาสิ้นสุด")).toHaveValue("20:00");
    await expect(dialog.getByLabel("ระยะห่าง (นาที)")).toHaveValue("60");
    await expect(dialog.getByText("ใช้กลุ่มสาขาและเกณฑ์เดียวกับ", { exact: false })).toBeVisible();
    await expect(dialog.getByText("Badge ที่ต้องการส่ง")).toHaveCount(0);
    await expect(dialog.getByText("ยอดซื้อเฉลี่ย 7 วัน")).toHaveCount(0);
    await expect(dialog.getByText("สต็อกสินค้า", { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("spinbutton")).toHaveCount(1);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await dialog.getByLabel("Bot Token").fill("test-placeholder");
    await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "บันทึก", exact: true })).toBeEnabled();
    const saved = calls.find((call) => call.method === "PUT");
    expect(saved?.body).toEqual({ enabled: false, chatId: config.chatId, startTime: "08:00",
      endTime: "20:00", intervalMinutes: 60, botToken: "test-placeholder" });
    await expect(dialog.getByLabel("Bot Token")).toHaveValue("");
    await dialog.getByRole("button", { name: "ทดสอบการส่ง" }).click();
    await expect.poll(() => calls.map((call) => call.method)).toEqual(["GET", "PUT", "PUT", "POST"]);
    expect(calls.every((call) => call.path.startsWith("/api/lanflow/telegram-badge/"))).toBe(true);
    await expect(dialog.getByRole("button", { name: "ทดสอบการส่ง" })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "เปิด Telegram" })).toBeFocused();
  });
}
