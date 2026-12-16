import { expect, test, type Page } from "@playwright/test";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import webpack from "webpack";

// Real module, cash form, mutation hook, PDF renderer and retry dialog. Replace
// Auth/network and unrelated modules so no business data is written by this test.
let bundle: string;
test.describe.configure({ mode: "default" });
const transferId = "10000000-0000-4000-8000-000000000003";
const sourceId = "10000000-0000-4000-8000-000000000001";
const targetId = "10000000-0000-4000-8000-000000000002";
test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-cash-share-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const mocks = join(directory, "mocks.tsx");
  writeFileSync(mocks, `
    export const useIncomeExpense=()=>({transactions:[],pendingApprovalCount:0});
    export class IncomeExpenseStockShortageError extends Error {}
    export const useIncomeExpenseApprovals=()=>({keywords:[],settings:{}});
    export const useBranchTransferReceipts=()=>({pendingTransfers:[],pendingTotal:0});
    export const useLocations=()=>({locations:[{id:'${sourceId}',name:'ต้นทาง'},{id:'${targetId}',name:'ปลายทาง'}]});
    export const useOnlineStatus=()=>true;
    export const usePerRecordSyncRetry=()=>({});
    export const authFetch=fetch;
    export class ApiResponseError extends Error {constructor(status,message){super(message);this.status=status;}}
    export const authFetchJson=(url,method,body,options)=>fetch(url,{...options,method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    export const assertApiResponse=async r=>{if(!r.ok)throw new ApiResponseError(r.status,(await r.json()).error)};
    export const invalidateMoneyFlowLocation=()=>{window.refreshStarted=true;return new Promise(r=>window.releaseRefresh=r)};
    export const appSwal={fire:async()=>({isConfirmed:true})}; export const runBlockingAction=(_,fn)=>fn();
    export const IncomeExpenseBackgroundNotices=()=>null; export const IncomeExpenseBackgroundDelete=()=>null;
    export const IncomeExpenseApprovalModal=()=>null; export const IncomeExpenseModal=()=>null;
  `);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {IncomeExpenseModule} from '@/components/income-expense/IncomeExpenseModule';
    import {Toaster} from 'sonner';
    function App(){const [scope,setScope]=useState({owner:'owner',location:'${sourceId}'});const [visible,setVisible]=useState(true);
      window.changeCashScope=setScope;window.unmountCashModule=()=>setVisible(false);
      return <>{visible&&<IncomeExpenseModule selectedLocation={{id:scope.location,name:'ต้นทาง'}} profile={{id:scope.owner,role:'super_admin',name:'ผู้ส่ง',phone:'0800000000',locationIds:['${sourceId}','${targetId}']}}
        requestBranchCreate={async()=>({locationId:scope.location})}/>}<Toaster/></>;
    }
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><App/></QueryClientProvider>);
  `);
  const aliases: Record<string, string> = {};
  for (const name of ["useIncomeExpense", "useIncomeExpenseApprovals", "useBranchTransferReceipts", "useLocations", "useOnlineStatus", "usePerRecordSyncRetry"]) aliases[`@/hooks/${name}`] = mocks;
  for (const name of ["auth-fetch", "money-flow/invalidation", "swal"]) aliases[`@/lib/${name}`] = mocks;
  for (const name of ["IncomeExpenseBackgroundStatus", "IncomeExpenseApprovalModal", "IncomeExpenseModal"]) aliases[resolve(`src/components/income-expense/${name}.tsx`)] = mocks;
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      plugins: [new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { ...aliases, "@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
});

type ProbeWindow = Window & {
  shares: Array<{ name: string; size: number; active: boolean; sameFile: boolean }>;
  shareMode: string; firstFile?: File; pdfBuilds: number; refreshStarted?: boolean;
  changeCashScope: (scope: { owner: string; location: string }) => void;
  unmountCashModule: () => void;
};
async function open(page: Page, mode = "supported", delay = 0, saveFails = false, detailGate?: Promise<void>, saveGate?: Promise<void>) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const calls = { posts: 0, details: 0, downloads: 0 };
  let confirmedBanknote20 = 1;
  page.on("download", () => calls.downloads++);
  await page.addInitScript((mode) => {
    const state = window as unknown as ProbeWindow;
    state.shares = []; state.shareMode = mode; state.pdfBuilds = 0;
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      state.pdfBuilds++;
      if (state.shareMode === "encoding-fails") {
        const blob = new Blob(["fixture"]);
        blob.arrayBuffer = () => Promise.reject(new Error("อ่านข้อมูลภาพ PDF ไม่สำเร็จ"));
        args[0](blob);
        return;
      }
      return toBlob.apply(this, args);
    };
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => state.shareMode !== "unsupported" });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
      const file = data.files![0];
      state.firstFile ??= file;
      state.shares.push({ name: file.name, size: file.size, active: navigator.userActivation.isActive, sameFile: state.firstFile === file });
      console.debug("cash-pdf-native-handoff");
      if (state.shareMode === "cancel") throw new DOMException("Cancelled", "AbortError");
      if (state.shareMode === "reject" || (state.shareMode === "activation" && !navigator.userActivation.isActive)) throw new DOMException("Blocked", "NotAllowedError");
    } });
  }, mode);
  await page.route("http://127.0.0.1:3000/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/api/lanflow/cash-branch-transfers")) {
      if (route.request().method() === "POST") {
        calls.posts++;
        if (saveGate) await saveGate;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (mode === "known-save-rejection" && calls.posts === 1) return route.fulfill({ status: 400, json: { error: "สาขาปลายทางไม่พร้อม" } });
        const lostReply = mode === "lost-save-reply" || mode === "lost-then-rejected";
        if (!lostReply || calls.posts === 1) confirmedBanknote20 = route.request().postDataJSON().sent.banknote20;
        if (lostReply && calls.posts === 1) return route.fulfill({ status: 500, json: { error: "ไม่ทราบผลบันทึก" } });
        if (mode === "lost-then-rejected" && calls.posts === 2) return route.fulfill({ status: 403, json: { error: "ไม่มีสิทธิ์ในขณะนี้" } });
        return route.fulfill(saveFails ? { status: 500, json: { error: "บันทึกไม่สำเร็จ" } }
          : { json: { id: transferId, status: "synced" } });
      }
      if (path.endsWith(transferId)) {
        calls.details++;
        if (calls.details === 1 && detailGate) await detailGate;
        return route.fulfill({ json: { transfer: { id: transferId, location_id: sourceId, target_location_id: targetId, target_location_name: "ปลายทาง",
          created_by_name: "ผู้ส่ง", created_by_phone: "0800000000", money_transfer_cash_details: [{
            sent_coin_1_count: 0, sent_coin_2_count: 0, sent_coin_5_count: 0, sent_coin_10_count: 0,
            sent_banknote_20_count: confirmedBanknote20, sent_banknote_50_count: 0, sent_banknote_100_count: 0, sent_banknote_500_count: 0, sent_banknote_1000_count: 0,
            sent_total: mode === "invalid-detail" ? 999 : 20 * confirmedBanknote20, cash_status: "pending_receipt", sent_at: "2026-12-01T03:00:00Z",
          }] } } });
      }
      return route.fulfill({ json: { transfers: [], total: 0 } });
    }
    return route.fulfill(path === "/bundle.js" ? { contentType: "text/javascript; charset=utf-8", body: bundle }
      : { contentType: "text/html; charset=utf-8", body: '<html lang="th"><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>' });
  });
  await page.goto("http://127.0.0.1:3000/");
  await expect.poll(() => errors).toEqual([]);
  await expect(page.getByRole("button", { name: "โยกเงินไปสาขาอื่น", exact: true })).toBeVisible({ timeout: 5000 });
  await page.getByRole("button", { name: "โยกเงินไปสาขาอื่น", exact: true }).click();
  await page.getByLabel("สาขาปลายทาง").selectOption(targetId);
  await page.getByLabel("แบงค์ 20", { exact: true }).fill("1");
  await page.getByRole("button", { name: "บันทึกรายการ", exact: true }).click();
  return calls;
}
const probes = (page: Page) => page.evaluate(() => {
  const state = window as unknown as ProbeWindow;
  return { shares: state.shares, builds: state.pdfBuilds, refreshStarted: state.refreshStarted };
});

test("opens sharing after confirmed save without waiting for list refresh or downloading", async ({ page }) => {
  const calls = await open(page);
  await expect.poll(async () => (await probes(page)).shares.length).toBe(1);
  const result = await probes(page);
  expect(result.refreshStarted).toBe(true); // refresh promise deliberately remains unresolved
  expect(result.shares[0].name).toContain("LanFlow-cash-transfer-CASH-10000000");
  expect(result.shares[0].size).toBeGreaterThan(1000);
  expect(calls).toEqual({ posts: 1, details: 1, downloads: 0 });
});

test("slow save retries the prepared file with a fresh click, without re-saving or re-rendering PDF", async ({ page }) => {
  // Locator/evaluate polling itself grants activation in Playwright. Wait for
  // the handoff event without evaluating the page until the first attempt ends.
  const handoff = page.waitForEvent("console", { predicate: (message) => message.text() === "cash-pdf-native-handoff" });
  const calls = await open(page, "activation", 5500);
  await handoff;
  const dialog = page.getByRole("dialog", { name: "แชร์ PDF รายละเอียดเงินสด", exact: true });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  expect((await probes(page)).shares[0].active).toBe(false);
  await dialog.getByRole("button", { name: "แชร์ PDF", exact: true }).click();
  await expect(dialog).toBeHidden();
  const result = await probes(page);
  expect(result.shares).toHaveLength(2);
  expect(result.shares[1]).toMatchObject({ active: true, sameFile: true });
  expect(result.builds).toBe(1);
  expect(calls).toEqual({ posts: 1, details: 1, downloads: 0 });
});

for (const mode of ["unsupported", "reject", "cancel"] as const) test(`${mode} never downloads or repeats the save`, async ({ page }) => {
  const calls = await open(page, mode);
  await expect.poll(async () => (await probes(page)).builds).toBe(1);
  const dialog = page.getByRole("dialog", { name: "แชร์ PDF รายละเอียดเงินสด", exact: true });
  if (mode === "cancel") {
    await expect.poll(async () => (await probes(page)).shares.length).toBe(1);
    await expect(dialog).toBeHidden();
  } else {
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  expect(calls).toEqual({ posts: 1, details: 1, downloads: 0 });
});

test("save failure does not generate or share a PDF", async ({ page }) => {
  const calls = await open(page, "supported", 0, true);
  await expect(page.getByText("บันทึกไม่สำเร็จ", { exact: true })).toBeVisible();
  expect((await probes(page)).builds).toBe(0);
  expect((await probes(page)).shares).toHaveLength(0);
  expect(calls).toEqual({ posts: 1, details: 0, downloads: 0 });
});

for (const scope of [{ owner: "owner", location: targetId }, { owner: "other-owner", location: sourceId }]) {
  test(`late save cannot start a PDF after scope changes to ${scope.owner}/${scope.location}`, async ({ page }) => {
    const saved = page.waitForResponse((response) => response.request().method() === "POST");
    const calls = await open(page, "supported", 500);
    await page.evaluate((scope) => (window as unknown as ProbeWindow).changeCashScope(scope), scope);
    await saved;
    await expect(page.getByText("บันทึกรายการเงินสด รอปลายทางรับเงิน", { exact: true })).toBeVisible();
    expect(calls.details).toBe(0);
    expect((await probes(page)).shares).toHaveLength(0);
  });
}

test("late save cannot start a PDF after leaving the module", async ({ page }) => {
  const saved = page.waitForResponse((response) => response.request().method() === "POST");
  const calls = await open(page, "supported", 500);
  await page.evaluate(() => (window as unknown as ProbeWindow).unmountCashModule());
  await saved;
  await expect(page.getByText("บันทึกรายการเงินสด รอปลายทางรับเงิน", { exact: true })).toBeVisible();
  expect(calls.details).toBe(0);
  expect((await probes(page)).shares).toHaveLength(0);
});

test("cancelling a pending detail request allows the next share before the old request resolves", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    const calls = await open(page, "supported", 0, false, gate);
    const waiting = page.getByRole("dialog", { name: "กำลังสร้าง PDF", exact: true });
    await expect(waiting).toBeVisible();
    await waiting.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    await expect(waiting).toBeHidden();
    await page.getByRole("button", { name: "โยกเงินไปสาขาอื่น", exact: true }).click();
    await page.getByLabel("สาขาปลายทาง").selectOption(targetId);
    await page.getByLabel("แบงค์ 20", { exact: true }).fill("1");
    await page.getByRole("button", { name: "บันทึกรายการ", exact: true }).click();
    await expect.poll(async () => (await probes(page)).shares.length).toBe(1);
    expect(calls).toEqual({ posts: 2, details: 2, downloads: 0 });
  } finally { release(); }
});

test("a failed image read ends PDF preparation and reports the error", async ({ page }) => {
  const calls = await open(page, "encoding-fails");
  await expect(page.getByText("อ่านข้อมูลภาพ PDF ไม่สำเร็จ", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "กำลังสร้าง PDF", exact: true })).toBeHidden();
  expect((await probes(page)).shares).toHaveLength(0);
  expect(calls).toEqual({ posts: 1, details: 1, downloads: 0 });
});

test("malformed detail cannot generate a receipt even when HTTP status is 200", async ({ page }) => {
  const calls = await open(page, "invalid-detail");
  await expect(page.getByText("รูปแบบรายละเอียดเงินสดไม่ถูกต้อง", { exact: true })).toBeVisible();
  expect((await probes(page)).builds).toBe(0);
  expect((await probes(page)).shares).toHaveLength(0);
  expect(calls).toEqual({ posts: 1, details: 1, downloads: 0 });
});

test("a lost create reply cannot replay the same identity with changed cash amounts", async ({ page }) => {
  const payloads: unknown[] = [];
  page.on("request", (request) => { if (request.method() === "POST") payloads.push(request.postDataJSON()); });
  const calls = await open(page, "lost-save-reply");
  await expect(page.getByText("ไม่ทราบผลบันทึก", { exact: true })).toBeVisible();
  const input = page.getByLabel("แบงค์ 20", { exact: true });
  if (await input.isEditable()) await input.fill("2");
  await page.getByRole("button", { name: "บันทึกรายการ", exact: true }).click();
  await expect.poll(async () => (await probes(page)).shares.length).toBe(1);
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toEqual(payloads[0]);
  expect(calls.posts).toBe(2);
});

test("pending save locks its fields until the submitted snapshot is confirmed", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    await open(page, "supported", 0, false, undefined, gate);
    await expect(page.getByLabel("แบงค์ 20", { exact: true })).toHaveAttribute("readonly", "");
    await expect(page.getByLabel("สาขาปลายทาง")).toBeDisabled();
    await expect(page.getByLabel("หมายเหตุ (ไม่บังคับ)")).toHaveAttribute("readonly", "");
    await expect(page.getByRole("button", { name: "ยกเลิก", exact: true })).toBeDisabled();
  } finally { release(); }
});

test("a definite create rejection allows correction with a new command identity", async ({ page }) => {
  const payloads: Array<{ idempotencyKey: string }> = [];
  page.on("request", (request) => { if (request.method() === "POST") payloads.push(request.postDataJSON()); });
  await open(page, "known-save-rejection");
  await expect(page.getByText("สาขาปลายทางไม่พร้อม", { exact: true })).toBeVisible();
  await expect(page.getByLabel("แบงค์ 20", { exact: true })).toBeEditable();
  await page.getByLabel("แบงค์ 20", { exact: true }).fill("2");
  await page.getByRole("button", { name: "บันทึกรายการ", exact: true }).click();
  await expect.poll(async () => (await probes(page)).shares.length).toBe(1);
  expect(payloads).toHaveLength(2);
  expect(payloads[1].idempotencyKey).not.toBe(payloads[0].idempotencyKey);
});

test("a rejection on retry cannot erase uncertainty about the original committed create", async ({ page }) => {
  const payloads: unknown[] = [];
  page.on("request", (request) => { if (request.method() === "POST") payloads.push(request.postDataJSON()); });
  await open(page, "lost-then-rejected");
  await expect(page.getByText("ไม่ทราบผลบันทึก", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "บันทึกรายการ", exact: true }).click();
  await expect(page.getByText("ไม่มีสิทธิ์ในขณะนี้", { exact: true })).toBeVisible();
  await expect(page.getByLabel("แบงค์ 20", { exact: true })).not.toBeEditable();
  await expect(page.getByRole("status")).toContainText("ยังไม่ทราบผลบันทึก");
  await page.getByRole("button", { name: "บันทึกรายการ", exact: true }).click();
  await expect.poll(async () => (await probes(page)).shares.length).toBe(1);
  expect(payloads).toHaveLength(3);
  expect(payloads[1]).toEqual(payloads[0]);
  expect(payloads[2]).toEqual(payloads[0]);
});

test("an uncertain create from the previous account is not reused in the next account form", async ({ page }) => {
  const calls = await open(page, "lost-save-reply");
  await expect(page.getByText("ไม่ทราบผลบันทึก", { exact: true })).toBeVisible();
  await page.evaluate((location) => (window as unknown as ProbeWindow).changeCashScope({ owner: "next-owner", location }), sourceId);
  await expect(page.getByLabel("แบงค์ 20", { exact: true })).toHaveValue("0");
  await expect(page.getByLabel("แบงค์ 20", { exact: true })).toBeEditable();
  await expect(page.getByLabel("สาขาปลายทาง")).toHaveValue("");
  expect(calls.posts).toBe(1);
});

for (const roundTrip of [false, true]) test(`a late save cannot close the new branch draft (return to original: ${roundTrip})`, async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const saved = page.waitForResponse((response) => response.request().method() === "POST");
  try {
    const calls = await open(page, "supported", 0, false, undefined, gate);
    await page.evaluate((location) => (window as unknown as ProbeWindow).changeCashScope({ owner: "owner", location }), targetId);
    await expect(page.getByLabel("แบงค์ 20", { exact: true })).toBeEditable();
    if (roundTrip) {
      await page.evaluate((location) => (window as unknown as ProbeWindow).changeCashScope({ owner: "owner", location }), sourceId);
      await expect(page.getByLabel("แบงค์ 20", { exact: true })).toHaveValue("0");
    }
    await page.getByLabel("แบงค์ 20", { exact: true }).fill("2");
    await page.getByLabel("หมายเหตุ (ไม่บังคับ)").fill("CURRENT-BRANCH-DRAFT");
    release();
    await saved;
    await expect(page.getByText("บันทึกรายการเงินสด รอปลายทางรับเงิน", { exact: true })).toBeVisible();
    await expect(page.getByLabel("หมายเหตุ (ไม่บังคับ)")).toHaveValue("CURRENT-BRANCH-DRAFT");
    expect(calls).toEqual({ posts: 1, details: 0, downloads: 0 });
  } finally { release(); }
});
