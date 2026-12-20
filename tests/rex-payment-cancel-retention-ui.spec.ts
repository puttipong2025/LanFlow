import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";
import type { HistoryRetentionOverview } from "../src/types/history-retention";
import { loadSourceModule } from "./helpers/load-source-module";

let bundle: string, css: string;
test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-rex-retention-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `import {createRoot} from 'react-dom/client';import {useState} from 'react';
    import {Toaster} from 'sonner';
    import {HistoryRetentionSettings} from '@/components/admin/HistoryRetentionSettings';
    function App(){const [open,setOpen]=useState(true);return <><button onClick={()=>setOpen(!open)}>สลับหน้าตั้งค่า</button>{open&&<HistoryRetentionSettings/>}</>}
    createRoot(document.getElementById('root')).render(<><App/><Toaster/></>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry, output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { "@": resolve("src") } },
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

const schedulerOverview: HistoryRetentionOverview = {
  currentDays: 15, requestedDays: 15, cutoffDate: "2026-12-05", updatedAt: "2026-12-19T01:00:00Z",
  updatedByName: null, totalEligible: 12, lastCleanup: null, schedulerCleanup: null,
  groups: [{ key: "scheduler_run_history", eligibleCount: 12, oldestDate: "2026-12-01" }],
};

test("cleanup distinguishes unknown progress, missing group counts and confirmed zero", async ({ page }) => {
  const job = {
    id: "64000000-0000-4000-8000-000000000002", source: "manual", status: "running",
    retentionDays: 15, cutoffDate: schedulerOverview.cutoffDate, deletedCounts: {}, remainingCounts: {},
    countsAsOf: null, batches: 0, hasMore: null, errorMessage: null,
    startedAt: schedulerOverview.updatedAt, completedAt: null,
  } as const;
  let state: HistoryRetentionOverview = { ...schedulerOverview, lastCleanup: job,
    groups: [{ key: "purchase_change_history", eligibleCount: 12, oldestDate: "2026-12-01" }] };
  await page.clock.install();
  await page.route("https://rex-retention.test/**", route => new URL(route.request().url()).pathname === "/"
    ? route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' })
    : route.fulfill({ json: state }));
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const summary = page.getByText(/ยังมีรายการรอล้าง/);
  const remaining = page.getByRole("row", { name: /รายละเอียดผลแก้และยกเลิก/ }).getByRole("cell").last();
  await expect(summary).toContainText("รอตรวจ", { timeout: 2000 });
  await expect(remaining).toHaveText("—");
  const counted = { ...job, batches: 1, hasMore: true, countsAsOf: state.updatedAt };
  state = { ...state, lastCleanup: counted };
  await page.clock.fastForward(5100);
  await expect(summary).toContainText("รอล้าง: มี");
  await expect(remaining).toHaveText("—");
  state = { ...state, lastCleanup: { ...counted, remainingCounts: { purchase_change_history: 3 } } };
  await page.clock.fastForward(5100);
  await expect(remaining).toHaveText("3");
  state = { ...state, lastCleanup: { ...job, status: "succeeded", batches: 2, hasMore: false, completedAt: state.updatedAt } };
  await page.clock.fastForward(5100);
  await expect(summary).toContainText("ไม่มี");
  await expect(remaining).toHaveText("0");
});

test("manual refresh prevents overlapping reads and resumes polling", async ({ page }) => {
  let reads = 0, polls = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.clock.install();
  await page.route("https://rex-retention.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.searchParams.has("view")) polls++;
    else if (++reads > 1) await pending;
    return route.fulfill({ json: schedulerOverview });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const refresh = page.getByRole("button", { name: "ตรวจข้อมูลล่าสุด" });
  await refresh.click();
  try {
    await expect(refresh).toBeDisabled({ timeout: 1200 });
    await page.clock.fastForward(5100);
    expect(polls).toBe(0);
  } finally { release(); }
  await expect(refresh).toBeEnabled();
  await page.clock.fastForward(5100);
  await expect.poll(() => polls).toBe(1);
  expect(reads).toBe(2);
});

test("reconnect recounts once when an idle scheduler round obscured a deletion", async ({ page }) => {
  let reads = 0, polls = 0;
  const initial = { checkedAt: "2026-12-19T02:00:00Z", deletedCount: 0, errorCode: null };
  const idle = { ...initial, checkedAt: "2026-12-19T02:02:00Z" };
  await page.clock.install();
  await page.route("https://rex-retention.test/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.searchParams.has("view")) {
      polls++;
      return route.fulfill({ json: { ...schedulerOverview, schedulerCleanup: idle } });
    }
    return route.fulfill({ json: ++reads === 1 ? { ...schedulerOverview, schedulerCleanup: initial } : {
      ...schedulerOverview, schedulerCleanup: idle, totalEligible: 0,
      groups: [{ key: "scheduler_run_history", eligibleCount: 0, oldestDate: null }],
    } });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const draft = page.getByLabel("จำนวนวันที่เก็บ");
  await draft.fill("21");
  await page.context().setOffline(true);
  await page.clock.fastForward(125000);
  expect(polls).toBe(0);
  await page.context().setOffline(false);
  await page.clock.fastForward(5100);
  await expect(page.getByText(/เข้าเกณฑ์ลบ 0 รายการ/)).toBeVisible({ timeout: 2000 });
  await expect(draft).toHaveValue("21");
  await page.clock.fastForward(5100);
  await expect.poll(() => polls).toBe(2);
  expect(reads).toBe(2);
});

for (const idleOnRetry of [false, true]) test(`scheduler deletions retry a failed count refresh once (idle on retry=${idleOnRetry})`, async ({ page }) => {
  let reads = 0, polls = 0;
  const completed = { checkedAt: "2026-12-19T02:00:00Z", deletedCount: 12, errorCode: null };
  const idle = { ...completed, checkedAt: "2026-12-19T02:01:00Z", deletedCount: 0 };
  await page.clock.install();
  await page.route("https://rex-retention.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.searchParams.has("view")) {
      const schedulerCleanup = ++polls < (idleOnRetry ? 2 : 4) ? completed : idle;
      return route.fulfill({ json: { ...schedulerOverview, schedulerCleanup } });
    }
    if (++reads === 2) return route.fulfill({ status: 503, json: { error: "unavailable" } });
    return route.fulfill({ json: reads === 1 ? schedulerOverview : { ...schedulerOverview, schedulerCleanup: idleOnRetry ? idle : completed,
      totalEligible: 0, groups: [{ key: "scheduler_run_history", eligibleCount: 0, oldestDate: null }] } });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText(/เข้าเกณฑ์ลบ 12 รายการ/)).toBeVisible();
  await page.clock.fastForward(5100);
  await expect(page.getByRole("alert")).toContainText("unavailable", { timeout: 1500 });
  await page.clock.fastForward(idleOnRetry ? 61000 : 5100);
  await expect(page.getByText(/เข้าเกณฑ์ลบ 0 รายการ/)).toBeVisible({ timeout: 2000 });
  await expect(page.getByRole("alert")).toBeHidden();
  await page.clock.fastForward(5100);
  await expect.poll(() => polls).toBe(3);
  await page.clock.fastForward(5100);
  await expect(page.getByText("รอบล่าสุดไม่มีรายการถูกล้าง")).toBeVisible();
  expect(reads).toBe(3);
});

for (const manual of [false, true]) test(`repeated count failures slow only automatic recounts (manual=${manual})`, async ({ page }) => {
  let reads = 0, polls = 0;
  const completed = { checkedAt: "2026-12-19T02:00:00Z", deletedCount: 12, errorCode: null };
  const idle = { ...completed, checkedAt: "2026-12-19T02:01:00Z", deletedCount: 0 };
  await page.clock.install();
  await page.route("https://rex-retention.test/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.searchParams.get("view") === "status") {
      return route.fulfill({ json: { ...schedulerOverview, schedulerCleanup: ++polls < 3 ? completed : idle } });
    }
    if (++reads === 1) return route.fulfill({ json: schedulerOverview });
    if (reads <= 3) return route.fulfill({ status: 503, json: { error: `unavailable ${reads}` } });
    return route.fulfill({ json: { ...schedulerOverview, schedulerCleanup: idle, totalEligible: 0,
      groups: [{ key: "scheduler_run_history", eligibleCount: 0, oldestDate: null }] } });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText(/เข้าเกณฑ์ลบ 12 รายการ/)).toBeVisible();
  for (const attempt of [2, 3]) {
    await page.clock.fastForward(5100);
    await expect(page.getByRole("alert")).toContainText(`unavailable ${attempt}`);
  }
  await page.clock.fastForward(5100);
  await expect(page.getByText("รอบล่าสุดไม่มีรายการถูกล้าง")).toBeVisible();
  await expect(page.getByRole("button", { name: "ตรวจข้อมูลล่าสุด" })).toBeEnabled();
  expect(reads).toBe(3);
  await expect(page.getByRole("alert")).toContainText("unavailable 3");
  if (manual) await page.getByRole("button", { name: "ตรวจข้อมูลล่าสุด" }).click();
  else await page.clock.fastForward(25000);
  await expect(page.getByText(/เข้าเกณฑ์ลบ 0 รายการ/)).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
  await page.clock.fastForward(5100);
  await expect.poll(() => polls).toBe(manual ? 4 : 5);
  expect(reads).toBe(4);
});

for (const status of ["failed", "succeeded"]) test(`cleanup retry shows the existing ${status} receipt`, async ({ page }) => {
  const ids: string[] = [];
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/admin/history-retention/route")>(
    "src/app/api/lanflow/admin/history-retention/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true,
        supabase: { rpc: async (name: string, args: { p_request_id: string }) => {
          if (name !== "request_history_retention_cleanup") throw new Error("unexpected RPC");
          ids.push(args.p_request_id);
          if (ids.length === 1) throw new Error("lost response");
          return { data: { status, runId: "64000000-0000-4000-8000-000000000001" }, error: null };
        } } }) },
    });
  await page.route("https://rex-retention.test/**", async route => {
    if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "GET") return route.fulfill({ json: schedulerOverview });
    const response = await api.POST(new NextRequest(route.request().url(), { method: "POST", body: route.request().postData() }));
    return route.fulfill({ status: response.status, json: await response.json() });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "ล้างประวัติที่หมดอายุตอนนี้" }).click();
  const confirm = page.getByRole("button", { name: "ยืนยันเริ่มล้าง" });
  await confirm.click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toBeVisible();
  await confirm.click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  expect(ids).toEqual([expect.any(String), ids[0]]);
  const toast = page.locator("[data-sonner-toast]");
  await expect(toast).toContainText(status === "failed" ? "ล้างประวัติไม่สำเร็จ" : "ล้างประวัติสำเร็จแล้ว", { timeout: 1500 });
  await expect(toast).toHaveAttribute("data-type", status === "failed" ? "error" : "success");
});

for (const status of [401, 403]) test(`a broken ${status} body still clears the previous overview`, async ({ page }) => {
  await page.route("https://rex-retention.test/**", route => new URL(route.request().url()).pathname === "/"
    ? route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' })
    : route.fulfill({ json: schedulerOverview }));
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const refresh = page.getByRole("button", { name: "ตรวจข้อมูลล่าสุด" });
  await expect(refresh).toBeVisible();
  await page.evaluate(code => {
    window.fetch = async () => new Response(new ReadableStream({
      pull(controller) { controller.error(new TypeError("connection lost")); },
    }), { status: code });
  }, status);
  await refresh.click();
  await expect(page.getByRole("button", { name: "ลองใหม่" })).toBeVisible({ timeout: 2000 });
  await expect(page.getByRole("table")).toBeHidden();
});

for (const action of ["save", "cleanup"]) test(`a broken 409 body invalidates the ${action} confirmation`, async ({ page }) => {
  let changed = false;
  await page.route("https://rex-retention.test/**", route => {
    if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "POST") return route.fulfill({ json: {
      ...schedulerOverview, requestedDays: 7, cutoffDate: "2026-12-13",
    } });
    return route.fulfill({ json: changed ? { ...schedulerOverview, currentDays: 10, requestedDays: 10,
      cutoffDate: "2026-12-10", updatedAt: "2026-12-19T02:00:00Z" } : schedulerOverview });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const days = page.getByLabel("จำนวนวันที่เก็บ");
  const save = page.getByRole("button", { name: "บันทึกค่า", exact: true });
  if (action === "save") {
    await days.fill("7");
    await page.getByRole("button", { name: "ตรวจผลกระทบ" }).click();
    await save.click();
  } else await page.getByRole("button", { name: "ล้างประวัติที่หมดอายุตอนนี้" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  changed = true;
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => init?.method === "POST" ? new Response(new ReadableStream({
      pull(controller) { controller.error(new TypeError("connection lost")); },
    }), { status: 409 }) : original(input, init);
  });
  await dialog.getByRole("button", { name: action === "save" ? "ยืนยันเปลี่ยนค่า" : "ยืนยันเริ่มล้าง" }).click();
  await expect(dialog).toBeHidden({ timeout: 1500 });
  await expect(page.getByText("ปัจจุบัน 10 วัน")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("เปลี่ยนแล้ว");
  await expect(days).toHaveValue(action === "save" ? "7" : "10");
  await expect(save).toBeDisabled();
});

for (const nativeAny of [true, false]) test(`leaving settings aborts a pending preview (AbortSignal.any=${nativeAny})`, async ({ page }) => {
  await page.route("https://rex-retention.test/**", route => new URL(route.request().url()).pathname === "/"
    ? route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' })
    : route.fulfill({ json: schedulerOverview }));
  await page.goto("https://rex-retention.test/");
  if (!nativeAny) await page.evaluate(() => Object.defineProperty(AbortSignal, "any", { value: undefined }));
  await page.addScriptTag({ content: bundle });
  await expect(page.getByLabel("จำนวนวันที่เก็บ")).toBeVisible({ timeout: 2000 });
  await page.getByLabel("จำนวนวันที่เก็บ").fill("7");
  await page.evaluate(() => {
    window.fetch = (_url, init) => new Promise<Response>((_resolve, reject) => {
      document.body.dataset.preview = "pending";
      init?.signal?.addEventListener("abort", () => {
        document.body.dataset.preview = "aborted";
        reject(init.signal?.reason);
      });
    });
  });
  await page.getByRole("button", { name: "ตรวจผลกระทบ" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-preview", "pending");
  await page.getByRole("button", { name: "สลับหน้าตั้งค่า" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-preview", "aborted", { timeout: 1500 });
});

test("a stalled cleanup unlocks retry with the same ID and revoked access clears the screen", async ({ page }) => {
  const ids: string[] = [];
  await page.clock.install();
  await page.route("https://rex-retention.test/**", route => {
    if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "GET") return route.fulfill({ json: schedulerOverview });
    ids.push(route.request().postDataJSON().requestId);
    if (ids.length === 1) return; // Leave the first response pending until the client aborts.
    return route.fulfill({ status: 403 });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "ล้างประวัติที่หมดอายุตอนนี้" }).click();
  const confirm = page.getByRole("button", { name: "ยืนยันเริ่มล้าง" });
  await confirm.click();
  await expect.poll(() => ids.length).toBe(1);
  await page.clock.fastForward(31000);
  await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText("ยังยืนยันผลไม่ได้", { timeout: 2000 });
  await expect(page.getByRole("button", { name: "ยกเลิก", exact: true })).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.getByRole("table")).toBeHidden();
  expect(ids).toEqual([expect.any(String), ids[0]]);
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect(page.getByRole("table")).toBeVisible();
});

for (const running of [false, true]) test(`a midnight preview updates cleanup progress before polling (running=${running})`, async ({ page }) => {
  const old = { id: "64000000-0000-4000-8000-000000000002", source: "manual", status: "succeeded",
    retentionDays: 15, cutoffDate: "2026-11-21", deletedCounts: { cleanup_run_history: 9 }, remainingCounts: {},
    countsAsOf: null, batches: 1, hasMore: false, errorMessage: null,
    startedAt: "2026-12-05T01:00:00Z", completedAt: "2026-12-05T01:01:00Z" };
  const current = { ...schedulerOverview, cutoffDate: "2026-12-06", lastCleanup: running ? {
    ...old, id: "64000000-0000-4000-8000-000000000003", status: "running", cutoffDate: "2026-12-06",
    deletedCounts: {}, batches: 0, hasMore: true, startedAt: "2026-12-20T01:00:00Z", completedAt: null,
  } : null };
  let reads = 0, polls = 0;
  await page.clock.install();
  await page.route("https://rex-retention.test/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "POST") return route.fulfill({ json: {
      ...current, requestedDays: 7, cutoffDate: "2026-12-14", totalEligible: 17,
      groups: [{ key: "scheduler_run_history", eligibleCount: 17, oldestDate: "2026-12-01" }],
    } });
    if (url.searchParams.has("view")) { polls++; return route.fulfill({ json: current }); }
    return route.fulfill({ json: ++reads === 1 ? { ...schedulerOverview, lastCleanup: old } : current });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const expired = page.getByText("ลบแล้ว 9 รายการ · 1 ชุด", { exact: true });
  await expect(expired).toBeVisible();
  const days = page.getByLabel("จำนวนวันที่เก็บ");
  await days.fill("7");
  await page.getByRole("button", { name: "ตรวจผลกระทบ" }).click();
  await expect(page.getByText(/เข้าเกณฑ์ลบ 17 รายการ/)).toBeVisible();
  await expect(expired).toBeHidden({ timeout: 1200 });
  await expect(page.getByText(running ? "รับงานแล้ว — รอรอบล้าง" : "ไม่มีผลการล้างในช่วงที่เก็บประวัติ")).toBeVisible();
  await page.clock.fastForward(5100);
  await expect.poll(() => polls).toBe(1);
  await expect(page.getByRole("button", { name: "บันทึกค่า", exact: true })).toBeEnabled();
  await days.fill("10");
  await expect(page.getByText(/เข้าเกณฑ์ลบ 12 รายการ/)).toBeVisible();
  await expect(expired).toBeHidden();
  expect(reads).toBe(2);
});

for (const failReload of [false, true]) test(`a newer policy in a preview cannot silently replace the displayed version (reload fails=${failReload})`, async ({ page }) => {
  const changed = { ...schedulerOverview, currentDays: 30, requestedDays: 30, cutoffDate: "2026-11-20",
    updatedAt: "2026-12-19T02:00:00Z", totalEligible: 0,
    groups: [{ key: "scheduler_run_history", eligibleCount: 0, oldestDate: null }] };
  let reads = 0;
  const saves: unknown[] = [];
  await page.clock.install();
  await page.route("https://rex-retention.test/**", route => {
    if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "GET") {
      if (++reads === 1) return route.fulfill({ json: schedulerOverview });
      if (failReload && reads === 2) return route.fulfill({ status: 503, json: { error: "unavailable" } });
      return route.fulfill({ json: changed });
    }
    const body = route.request().postDataJSON();
    const preview = { ...changed, requestedDays: 20, cutoffDate: "2026-11-30" };
    if (body.action === "preview") return route.fulfill({ json: preview });
    saves.push(body);
    return route.fulfill({ json: { ...preview, currentDays: 20 } });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const input = page.getByLabel("จำนวนวันที่เก็บ");
  const preview = page.getByRole("button", { name: "ตรวจผลกระทบ", exact: true });
  const save = page.getByRole("button", { name: "บันทึกค่า", exact: true });
  await expect(page.getByText("ปัจจุบัน 15 วัน")).toBeVisible();
  await input.fill("20");
  await preview.click();
  await expect(page.getByRole("alert").filter({ hasText: "ระยะเก็บประวัติเปลี่ยนแล้ว" })).toBeVisible({ timeout: 2000 });
  await expect(save).toBeDisabled();
  await expect(page.getByText("ตัวอย่างก่อนบันทึก")).toBeHidden();
  if (failReload) {
    await expect(page.getByText(/unavailable/)).toBeVisible();
    await page.clock.fastForward(5100);
  }
  await expect(page.getByText("ปัจจุบัน 30 วัน")).toBeVisible();
  await expect(input).toHaveValue("20");
  expect(saves).toHaveLength(0);
  await preview.click();
  await save.click();
  await expect(page.getByRole("alertdialog")).toContainText("จาก 30 วันเป็น 20 วัน");
  await page.getByRole("button", { name: "ยืนยันเปลี่ยนค่า", exact: true }).click();
  await expect(page.getByText("ปัจจุบัน 20 วัน")).toBeVisible();
  expect(saves).toEqual([{ action: "save", retentionDays: 20, expectedUpdatedAt: changed.updatedAt, cutoffDate: "2026-11-30" }]);
});

test("a failed recheck or conflict invalidates the preview while preserving the draft", async ({ page }) => {
  const initial: HistoryRetentionOverview = {
    currentDays: 15, requestedDays: 15, cutoffDate: "2026-12-05", updatedAt: "2026-12-19T01:00:00Z",
    updatedByName: null, totalEligible: 0, lastCleanup: null,
    groups: [{ key: "cleanup_run_history", eligibleCount: 0, oldestDate: null }],
  };
  const saves: unknown[] = [];
  let previews = 0;
  await page.route("https://rex-retention.test/**", async route => {
    if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (route.request().method() === "GET") return route.fulfill(saves.length ? { status: 503 } : { json: initial });
    const body = route.request().postDataJSON();
    if (body.action === "preview") {
      if (++previews === 2) return route.fulfill({ status: 503 });
      return route.fulfill({ json: { ...initial, requestedDays: 7, cutoffDate: "2026-12-13" } });
    }
    saves.push(body);
    return route.fulfill({ status: 409 });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const days = page.getByLabel("จำนวนวันที่เก็บ");
  const preview = page.getByRole("button", { name: "ตรวจผลกระทบ", exact: true });
  const save = page.getByRole("button", { name: "บันทึกค่า", exact: true });
  await days.fill("7");
  await preview.click();
  await expect(save).toBeEnabled();
  await preview.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(page.getByText("ตัวอย่างก่อนบันทึก")).toBeHidden();
  await preview.click();
  await save.click();
  await page.getByRole("button", { name: "ยืนยันเปลี่ยนค่า", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(preview).toBeEnabled();
  await expect(save).toBeDisabled();
  await expect(days).toHaveValue("7");
  expect(saves).toEqual([{ action: "save", retentionDays: 7, cutoffDate: "2026-12-13", expectedUpdatedAt: initial.updatedAt }]);
});

test("a cleanup completed between polls refreshes eligible counts exactly once", async ({ page }) => {
  const initial: HistoryRetentionOverview = {
    currentDays: 15, requestedDays: 15, cutoffDate: "2026-11-20", updatedAt: "2026-12-04T01:00:00Z",
    updatedByName: null, totalEligible: 9, lastCleanup: null,
    groups: [{ key: "cleanup_run_history", eligibleCount: 9, oldestDate: "2026-11-01" }],
  };
  const completed = { id: "ec150000-0000-4000-8000-000000000903", source: "automatic", status: "succeeded",
    retentionDays: 15, cutoffDate: initial.cutoffDate, deletedCounts: { cleanup_run_history: 9 },
    remainingCounts: {}, countsAsOf: null, batches: 1, hasMore: false, errorMessage: null,
    startedAt: "2026-12-04T01:01:00Z", completedAt: "2026-12-04T01:01:01Z" };
  let reads = 0, polls = 0;
  await page.clock.install();
  await page.route("https://rex-retention.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.searchParams.get("view") === "status") {
      polls++;
      return route.fulfill({ json: { currentDays: 15, updatedAt: initial.updatedAt, cutoffDate: initial.cutoffDate, lastCleanup: completed } });
    }
    reads++;
    return route.fulfill({ json: reads === 1 ? initial : { ...initial, lastCleanup: completed, totalEligible: 0,
      groups: [{ key: "cleanup_run_history", eligibleCount: 0, oldestDate: null }] } });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText(/เก็บตั้งแต่วันที่ .*เข้าเกณฑ์ลบ 9 รายการ/)).toBeVisible();
  await page.clock.fastForward(5100);
  await expect(page.getByText("ลบแล้ว 9 รายการ · 1 ชุด")).toBeVisible();
  await expect(page.getByText(/เก็บตั้งแต่วันที่ .*เข้าเกณฑ์ลบ 0 รายการ/)).toBeVisible({ timeout: 2000 });
  await page.clock.fastForward(5100);
  await expect.poll(() => polls).toBeGreaterThanOrEqual(2);
  expect(reads).toBe(2);
});

for (const running of [false, true]) test(`expired result disappears when overview fails (running=${running})`, async ({ page }) => {
  const initial: HistoryRetentionOverview = {
    currentDays: 15, requestedDays: 15, cutoffDate: "2026-11-20", updatedAt: "2026-12-04T01:00:00Z",
    updatedByName: null, totalEligible: 0,
    groups: [{ key: "cleanup_run_history", eligibleCount: 0, oldestDate: null }],
    lastCleanup: { id: "ec150000-0000-4000-8000-000000000901", source: "automatic", status: "succeeded",
      retentionDays: 15, cutoffDate: "2026-11-06", deletedCounts: { cleanup_run_history: 9 },
      remainingCounts: {}, countsAsOf: null, batches: 1, hasMore: false, errorMessage: null,
      startedAt: "2026-11-20T01:00:00Z", completedAt: "2026-11-20T01:01:00Z" },
  };
  let expired = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.clock.install();
  await page.route("https://rex-retention.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.searchParams.get("view") === "status") {
      expired = true;
      const lastCleanup = running ? { ...initial.lastCleanup!, id: "ec150000-0000-4000-8000-000000000902",
        status: "running", cutoffDate: "2026-11-21", deletedCounts: {}, batches: 0, hasMore: true,
        startedAt: "2026-12-05T01:00:00Z", completedAt: null } : null;
      return route.fulfill({ json: { currentDays: 15, updatedAt: initial.updatedAt, cutoffDate: "2026-11-21", lastCleanup } });
    }
    if (expired) await pending;
    return route.fulfill(expired ? { status: 503, json: { error: "unavailable" } } : { json: initial });
  });
  await page.goto("https://rex-retention.test/");
  await page.addScriptTag({ content: bundle });
  const oldResult = page.getByText("ลบแล้ว 9 รายการ · 1 ชุด", { exact: true });
  await expect(oldResult).toBeVisible();
  await page.clock.fastForward(5100);
  try {
    await expect(page.getByRole("button", { name: "ตรวจข้อมูลล่าสุด" })).toBeDisabled();
    await expect(oldResult).toBeHidden({ timeout: 1500 });
    if (running) await expect(page.getByText("รับงานแล้ว — รอรอบล้าง", { exact: true })).toBeVisible();
  } finally { release(); }
  await expect(page.getByRole("alert")).toContainText("unavailable");
  await expect(oldResult).toBeHidden();
  if (running) {
    await expect(page.getByText("รับงานแล้ว — รอรอบล้าง", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "ล้างประวัติที่หมดอายุตอนนี้" })).toBeDisabled();
  } else {
    await expect(page.getByText("ไม่มีผลการล้างในช่วงที่เก็บประวัติ")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "ลบแล้วในงานล่าสุด" })).toBeHidden();
  }
});
