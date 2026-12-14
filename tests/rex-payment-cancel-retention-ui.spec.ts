import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";
import type { HistoryRetentionOverview } from "../src/types/history-retention";

let bundle: string, css: string;
test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-rex-retention-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const mock = join(directory, "auth.ts");
  writeFileSync(mock, `export class ApiResponseError extends Error{};export const authFetch=(...args)=>fetch(...args);
    export const assertApiResponse=async r=>{if(!r.ok)throw new ApiResponseError('request failed')};`);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `import {createRoot} from 'react-dom/client';import {useState} from 'react';
    import {HistoryRetentionSettings} from '@/components/admin/HistoryRetentionSettings';
    function App(){const [open,setOpen]=useState(true);return <><button onClick={()=>setOpen(!open)}>สลับหน้าตั้งค่า</button>{open&&<HistoryRetentionSettings/>}</>}
    createRoot(document.getElementById('root')).render(<App/>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry, output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { "@/lib/auth-fetch": mock, "@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] } });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css",
    "--content", "src/components/admin/HistoryRetentionSettings.tsx,src/components/shared/AlertDialog.tsx,src/components/shared/ModalShell.tsx"], { encoding: "utf8" });
});

for (const width of [390, 1280]) test(`REX cleanup keeps confirmation and resumable progress at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const commands: Record<string, unknown>[] = [], errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let state: HistoryRetentionOverview = { currentDays: 15, requestedDays: 15, cutoffDate: "2026-11-20", updatedAt: "2026-12-04T01:00:00Z",
    updatedByName: "ผู้จัดการ", totalEligible: null, groups: [
      { key: "rubber_export_payment_cancel_requests", eligibleCount: 2, oldestDate: "2026-11-01" },
      { key: "rubber_bill_approval_requests", eligibleCount: 0, oldestDate: null },
      { key: "purchase_change_history", eligibleCount: 6, oldestDate: "2026-11-01" },
      { key: "scheduler_run_history", eligibleCount: null, oldestDate: null },
    ], lastCleanup: null, schedulerCleanup: { checkedAt: "2026-12-04T01:00:00Z", deletedCount: 0, errorCode: null } };
  await page.route("https://rex-retention.test/**", async route => {
    if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "POST") {
      commands.push(route.request().postDataJSON());
      state = { ...state, lastCleanup: { id: "ec150000-0000-4000-8000-000000000900", source: "manual", status: "running",
        retentionDays: 15, cutoffDate: state.cutoffDate, deletedCounts: {}, remainingCounts: {}, countsAsOf: null,
        batches: 0, hasMore: true, errorMessage: null, startedAt: state.updatedAt, completedAt: null } };
      return route.fulfill({ status: 202, json: { runId: state.lastCleanup?.id, status: "running" } });
    }
    return route.fulfill({ json: state });
  });
  await page.goto("https://rex-retention.test/"); await page.addStyleTag({ content: css }); await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("cell", { name: /คำขอยกเลิกจ่ายค่าทำงานส่งออก/ })).toContainText("นับจากวันตัดสิน");
  await expect(page.getByRole("cell", { name: /คำขออนุมัติบิลรับซื้อ/ })).toContainText("ยาง หัวมัน และมันแห้ง");
  await expect(page.getByRole("cell", { name: /รายละเอียดผลแก้และยกเลิกบิลรับซื้อ/ })).toContainText("แยกจากคำขอ");
  await expect(page.getByRole("cell", { name: /คำขออนุมัติบิลรับซื้อ/ })).toContainText("ไม่ลบบิลจริงหรือคำขอรออนุมัติ");
  await page.getByRole("button", { name: "ล้างประวัติที่หมดอายุตอนนี้", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("คำขอยกเลิกจ่ายค่าทำงานส่งออก");
  await expect(dialog).toContainText("ไม่ลบข้อมูลธุรกิจหรือยอดสะสม");
  await expect(dialog.getByRole("button", { name: "ยกเลิก", exact: true })).toBeFocused();
  await page.screenshot({ path: `output/retention-plan-20261204/confirmation-${width}.png`, fullPage: true });
  await dialog.getByRole("button", { name: "ยืนยันเริ่มล้าง", exact: true }).click();
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ action: "cleanup", expectedUpdatedAt: state.updatedAt, cutoffDate: state.cutoffDate });
  await page.getByRole("button", { name: "สลับหน้าตั้งค่า" }).click();
  await page.getByRole("button", { name: "สลับหน้าตั้งค่า" }).click();
  await expect(page.getByText("รับงานแล้ว — รอรอบล้าง", { exact: true })).toBeVisible();
  state = { ...state, lastCleanup: { ...state.lastCleanup!, status: "succeeded", hasMore: false, batches: 1,
    deletedCounts: { rubber_export_payment_cancel_requests: 2, purchase_change_history: 6 }, completedAt: state.updatedAt } };
  await expect(page.getByText("ลบแล้ว 8 รายการ · 1 ชุด", { exact: true })).toBeVisible({ timeout: 12000 });
  expect(commands).toHaveLength(1); expect(errors).toEqual([]);
});
