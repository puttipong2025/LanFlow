import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

let bundle: string;
let css: string;

for (const product of ["rubber", "cassava", "dried_cassava"]) for (const width of [375, 1280]) for (const [operation,status] of [["create","rejected"],["create","approved"],["update","approved"]]) {
  test(`history keeps approval cards and loads details on demand ${product} ${width} ${operation} ${status}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const base = product === "rubber" ? "rubber" : product === "cassava" ? "cassava" : "dried-cassava";
    let reads = 0, details = 0;
    const row = { id: requestIds[0], locationId: branchIds[0], locationName: "สาขา 1", productType: product,
      operation, status, requester: "ผู้ขอทดสอบ", requestedAt: "2026-12-24T01:00:00Z",
      decider: "ผู้ปฏิเสธทดสอบ", decidedAt: "2026-12-24T02:00:00Z",
      snapshot: { customerName: "ลูกค้าประวัติ", billDate: "2026-12-24", billType: "weighing", netWeight: 100,
        averagePrice: 33, netRubberValue: 3300, deductionTotal: 0, netTotal: 3300, incomplete: false } };
    await page.route("https://approval-ui.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
    await page.route("**/api/lanflow/**", route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/history")) {
        reads++;
        expect(url.pathname).toBe(`/api/lanflow/${base}-bills/history`);
        if (url.searchParams.has("id")) details++;
        return route.fulfill({ json: { rows: [{ ...row, snapshot: { ...row.snapshot,
          ...(url.searchParams.has("id") ? { items: [{ title: "รายการชั่งเดิม", netWeight: 100, unitPrice: 33, totalAmount: 3300 }] } : {}) } }], retentionDays: 10 } });
      }
      return route.fulfill({ json: { rows: [], hasMore: false, nextCursor: null } });
    });
    await page.goto(`https://approval-ui.test/?product=${product}`);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle });
    await expect(page.getByRole("button", { name: "ประวัติ", exact: true })).toBeVisible();
    expect(reads).toBe(0);
    await page.getByRole("button", { name: "ประวัติ", exact: true }).click();
    await expect(page.locator("article")).toContainText("ลูกค้าประวัติ");
    const statusLabel = status === "approved" ? "อนุมัติแล้ว" : "ปฏิเสธแล้ว";
    await expect(page.locator("article > div").first()).toHaveText(new RegExp(`${statusLabel}\\s*${operation === "create" ? "สร้างบิล" : "แก้ไขบิล"}`));
    await expect(page.locator("article")).toContainText("ผู้ปฏิเสธทดสอบ");
    expect(details).toBe(0);
    await page.getByRole("button", { name: "ดูรายละเอียดรายการชั่ง" }).click();
    await expect(page.locator("article")).toContainText("รายการชั่งเดิม");
    expect(details).toBe(1);
    await page.evaluate(() => (window as unknown as { client: { invalidateQueries: () => Promise<void> } }).client.invalidateQueries());
    await expect(page.locator("article")).toContainText("รายการชั่งเดิม");
    if (product === "rubber") await page.screenshot({ path: `output/purchase-history-${operation}-${status}-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "รออนุมัติ", exact: true }).click();
    await expect(page.getByText("ลูกค้าประวัติ")).toHaveCount(0);
  });
}
const requestIds = [1, 2].map(n => `82000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const billIds = [1, 2].map(n => `83000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const branchIds = [1, 2, 3, 4].map(n => `81000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

test("history read deadline releases loading after a stalled response", async ({ page }) => {
  await page.addInitScript(() => {
    const original = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = () => original(50);
  });
  await page.route("https://approval-ui.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.route("**/api/lanflow/**", async route => {
    if (new URL(route.request().url()).pathname.endsWith("/history")) await new Promise(resolve => setTimeout(resolve,400));
    await route.fulfill({ json: { rows: [], hasMore: false, nextCursor: null, retentionDays: 10 } }).catch(() => undefined);
  });
  await page.goto("https://approval-ui.test/?product=rubber");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "ประวัติ", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible({ timeout: 1500 });
  await expect(page.getByRole("button", { name: "อัปเดต", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "รออนุมัติ", exact: true }).click();
});

test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-approval-progressive-"));
  const file = (name: string, body: string) => {
    const path = join(directory, name);
    writeFileSync(path, body);
    return path;
  };
  const loader = file("loader.cjs", `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const locations = branchIds.map((id, i) => ({ id, name: `สาขา ${i + 1}`, active: true }));
  const alias = {
    "@/hooks/useLocations": file("locations.ts", `export const useLocations=()=>({locations:${JSON.stringify(locations)}});`),
    "@/hooks/useOnlineStatus": file("online.ts", "import {useState,useEffect} from 'react';export const useOnlineStatus=()=>{const [online,set]=useState(true);useEffect(()=>{const yes=()=>set(true),no=()=>set(false);window.addEventListener('online',yes);window.addEventListener('offline',no);return()=>{window.removeEventListener('online',yes);window.removeEventListener('offline',no)}},[]);return online};"),
    "@/lib/auth-fetch": file("fetch.ts", "export const authFetch=(...args)=>fetch(...args);export const assertApiResponse=async r=>{if(!r.ok)throw Error('สาขาขัดข้อง')};"),
    "@/hooks/useRubberBillApprovals": file("actions.ts", "export const useRubberBillApprovals=()=>({approveRequest:async(id,locationId)=>{(window.actions??=[]).push({kind:'approve',id,locationId})},deleteRequest:async(id,locationId)=>{(window.actions??=[]).push({kind:'cancel',id,locationId})}});"),
    "@/components/rubber-bills/RubberApprovalPolicyPanel": file("policy.ts", "export const RubberApprovalPolicyPanel=()=>null;"),
    "@/lib/supabase/client": file("supabase.ts", "export const createSupabaseBrowserClient=()=>({rpc:()=>({abortSignal:async signal=>{const r=await fetch('/review',{signal});return {data:await r.json()}}})});"),
    "@/lib/rubber-bills/central-sync": file("sync.ts", "export const rubberOwnerWork=async()=>[];"),
    "@": resolve("src"),
  };
  const entry = file("entry.tsx", `import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {PurchaseProductProvider} from '@/lib/purchase-product-context';
    import {RubberBillApprovalModal} from '@/components/rubber-bills/RubberBillApprovalModal';
    import {RubberApprovalControlFields} from '@/components/rubber-bills/RubberApprovalControlFields';
    function ControlDraftHarness(){
      const [failed,setFailed]=useState(false),[writes,setWrites]=useState(0);
      const [data,setData]=useState({centralPrice:39.50,adminAllowance:1.5,adminPriceCap:41,
        editWindowMinutes:30,revision:1,updatedByName:'Fixture',updatedAt:'2026-12-21T01:00:00Z'});
      const offline=failed&&new URL(location.href).searchParams.get('fault')==='offline';
      const controls={data,error:failed&&!offline?Error('temporary read failure'):null,isSaving:false,
        refetch:async()=>setFailed(false),save:async()=>setWrites(n=>n+1)};
      return <><button onClick={()=>setFailed(true)}>จำลองการขัดข้อง</button>
        <button onClick={()=>{setFailed(false);setData({...data,adminAllowance:2,adminPriceCap:41.5,editWindowMinutes:60,revision:2})}}>โหลดค่าล่าสุด</button>
        <output data-testid="control-writes">{writes}</output>
        <RubberApprovalControlFields ownerId="owner" canEdit controls={controls} online={!offline}/></>;
    }
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});window.client=client;const ids=${JSON.stringify(branchIds)};const role=new URL(location.href).searchParams.get('role')??'super_admin';
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}>
      <PurchaseProductProvider product={new URL(location.href).searchParams.get('product')}>
      {location.pathname==='/control-drafts'?<ControlDraftHarness/>:<RubberBillApprovalModal profile={{id:'owner',role:role==='manager'?'admin':role,canAccessSystemManager:role==='manager',canApproveRubberBills:true,isActive:true,locationIds:ids}} locationId={ids[0]} pendingLocationIds={new Set([ids[3]])} onClose={()=>{}}/>}
      </PurchaseProductProvider></QueryClientProvider>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css",
    "--content", "src/components/rubber-bills/RubberBillApprovalModal.tsx,src/components/rubber-bills/PurchaseApprovalHistory.tsx,src/components/shared/ModalShell.tsx,src/components/shared/AlertDialog.tsx"], { encoding: "utf8" });
});

for (const fault of ["offline", "read-error"]) for (const width of [375, 1280]) {
  test(`global control drafts survive ${fault} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("https://approval-ui.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
    await page.goto(`https://approval-ui.test/control-drafts?product=rubber&fault=${fault}`);
    await page.addScriptTag({ content: bundle });
    const allowance = page.getByRole("textbox", { name: "ส่วนต่างอนุมัติบิลยางของ Admin", exact: true });
    const minutes = page.getByRole("textbox", { name: "เวลาแก้ไขได้ (นาที)", exact: true });
    await allowance.fill("4.25");
    await minutes.fill("45");
    await page.getByRole("button", { name: "จำลองการขัดข้อง" }).click();
    await expect(page.locator('form button[type="submit"]:enabled')).toHaveCount(0);
    await expect(page.getByText(fault === "offline" ? "เชื่อมต่ออินเทอร์เน็ตเพื่ออ่านกติกาปัจจุบัน" : "โหลดกติกาไม่สำเร็จ", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "โหลดค่าล่าสุด" }).click();
    await expect(allowance).toBeEnabled();
    await expect(allowance).toHaveValue("4.25");
    await expect(minutes).toHaveValue("45");
    await page.getByRole("button", { name: "ใช้ค่าปัจจุบัน", exact: true }).first().click();
    await expect(allowance).toHaveValue("2");
    await expect(minutes).toHaveValue("45");
    await expect(page.getByTestId("control-writes")).toHaveText("0");
  });
}

type Action = { kind: string; id: string; locationId: string };
for (const width of [375, 1280]) for (const product of ["rubber", "cassava", "dried_cassava"]) {
  for (const role of ["admin", "manager", "super_admin"]) test(`actions while branches load ${width}px ${product} ${role}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let finish!: () => void, priceFinish!: () => void, recover!: () => void;
    const recovery = new Promise<void>(resolve => { recover = resolve; });
    const slow = new Promise<void>(resolve => { finish = resolve; });
    const priceSlow = new Promise<void>(resolve => { priceFinish = resolve; });
    const branches: string[] = [], prices: string[] = [], reviews: string[] = [];
    let priceMode = "failed", failed = true;
    await page.route("https://approval-ui.test/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (url.pathname.endsWith("/price-access")) {
        expect(route.request().headers()["x-lanflow-product"] ?? "rubber").toBe(product);
        prices.push(url.searchParams.get("ids")!);
        await priceSlow;
        if (priceMode === "failed") return route.fulfill({ status: 503, json: {} });
        if (priceMode === "notReady") return route.fulfill({ json: [{ requestId: requestIds[0], maxPrice: 1, priceCap: 0, reason: "NOT_READY", allowed: false }] });
        return route.fulfill({ json: priceMode === "empty" ? [] : [{ requestId: requestIds[0], maxPrice: 40, priceCap: 42, allowed: priceMode !== "denied" }] });
      }
      if (url.pathname === "/review") {
        reviews.push(url.pathname);
        return route.fulfill({ json: null });
      }
      expect(url.pathname).toBe(`/api/lanflow/${product.replaceAll("_", "-")}-bills/feed`);
      const branch = url.searchParams.get("locationId")!;
      branches.push(branch);
      if (branch === branchIds[2]) { await slow; if (failed) return route.fulfill({ status: 500, json: {} }); await recovery; }
      const row = (id: string, requestId: string, locationId: string, name: string, time: string) => ({
        id, location_id: locationId, row_kind: "bill", work_identity: `bill:${id}`,
        product_type: product, operational_sort_at: time, approval_pending: true,
        approval_request_id: requestId, approval_operation: "update", customer_name: name,
        bill_date: "2026-12-20", net_total: 5000,
      });
      const rows = branch === branchIds[3] ? billIds.map((id, i) => row(id, requestIds[i], branch, `รายการพร้อม ${i + 1}`, "2026-12-20T01:00:00Z"))
        : branch === branchIds[2] ? Array.from({ length: 10 }, (_, i) => {
          const id = `84000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
          return row(id, id, branch, `รายการแทรก ${i}`, "2026-12-19T01:00:00Z");
        }) : [];
      return route.fulfill({ json: { rows, hasMore: false, nextCursor: null } });
    });
    await page.goto(`https://approval-ui.test/?product=${product}&role=${role}`);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle });
    const dialog = page.getByRole("dialog").first();
    const confirmation = page.getByRole("alertdialog");
    const actions = () => page.evaluate(() => (window as unknown as { actions?: Action[] }).actions ?? []);
    try {
      await expect(dialog.getByText("รายการพร้อม 1", { exact: true })).toBeVisible();
      await expect(dialog.getByText(/กำลังโหลด .*สาขา/)).toBeVisible();
      expect(branches[0]).toBe(branchIds[3]);
      expect(prices).toEqual([]);
      const first = dialog.locator("article").filter({ hasText: "รายการพร้อม 1" });
      const second = dialog.locator("article").filter({ hasText: "รายการพร้อม 2" });
      await second.getByRole("button", { name: "ลบคำขอถาวร", exact: true }).click();
      await expect(confirmation).toContainText("รายการพร้อม 2");
      await page.getByRole("button", { name: "ยืนยันลบคำขอ", exact: true }).dblclick();
      await expect.poll(actions).toEqual([{ kind: "cancel", id: requestIds[1], locationId: branchIds[3] }]);
      expect(prices).toEqual([]);
      await first.getByRole("button", { name: "อนุมัติ", exact: true }).click();
      const confirm = page.getByRole("button", { name: "ยืนยันอนุมัติ", exact: true });
      await expect(confirmation).toContainText("รายการพร้อม 1");
      if (role === "admin") {
        await expect(confirm).toBeDisabled();
        await expect.poll(() => prices).toEqual([requestIds[0]]);
        priceFinish();
        await expect(confirmation).toContainText("ตรวจเพดานไม่สำเร็จ");
        await page.evaluate(() => window.dispatchEvent(new Event("offline")));
        await expect(confirmation).toContainText("เชื่อมต่ออินเทอร์เน็ต");
        await expect(confirmation.getByRole("button", { name: "ตรวจเพดานใหม่" })).toHaveCount(0);
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await expect(confirmation).toContainText("ตรวจเพดานไม่สำเร็จ");
        priceMode = "denied";
        await confirmation.getByRole("button", { name: "ตรวจเพดานใหม่" }).click();
        await expect(confirmation).toContainText("ราคาสูงกว่าเพดาน");
        await expect(confirm).toBeDisabled();
        await confirmation.getByRole("button", { name: "ยกเลิก", exact: true }).click();
        if (product !== "rubber") {
          priceMode = "notReady";
          await first.getByRole("button", { name: "อนุมัติ", exact: true }).click();
          await expect(confirmation).toContainText("ยังไม่ตั้งราคากลาง");
          await expect(confirmation).not.toContainText("เพดาน 0.00");
          await expect(confirm).toBeDisabled();
          await confirmation.getByRole("button", { name: "ยกเลิก", exact: true }).click();
        }
        priceMode = "allowed";
        await first.getByRole("button", { name: "อนุมัติ", exact: true }).click();
      } else priceFinish();
      await expect(confirm).toBeEnabled();
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect(confirm).toBeDisabled();
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(confirm).toBeEnabled();
      if (role === "admin" && product === "rubber") {
        mkdirSync("output/approval-on-demand", { recursive: true });
        await page.screenshot({ path: `output/approval-on-demand/confirmation-${width}.png` });
      }
      // First approval completes while the slow branch is still held.
      await confirm.dblclick();
      await expect.poll(actions).toEqual([{ kind: "cancel", id: requestIds[1], locationId: branchIds[3] }, { kind: "approve", id: requestIds[0], locationId: branchIds[3] }]);
      await expect(dialog.getByText(/กำลังโหลด .*สาขา/)).toBeVisible();
      await first.getByRole("button", { name: "อนุมัติ", exact: true }).click();
      finish();
      await expect(dialog.getByText(/โหลดคิวอนุมัติไม่ครบ/)).toBeVisible();
      failed = false;
      await confirmation.getByRole("button", { name: "ยกเลิก", exact: true }).click();
      await dialog.getByRole("button", { name: "ลองใหม่", exact: true }).click();
      // Open before retry response settles and verify the selected object survives insertion.
      await first.getByRole("button", { name: "อนุมัติ", exact: true }).click();
      await expect(confirmation).toContainText("รายการพร้อม 1");
      recover();
      await expect(dialog.getByText("รายการแทรก 0", { exact: true })).toBeAttached();
      await expect(confirmation).toContainText("รายการพร้อม 1");
      expect(await confirmation.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(reviews).toEqual([]);
      if (role !== "admin") expect(prices).toEqual([]);
      else expect(prices.every(id => id === requestIds[0])).toBe(true);
      await confirmation.getByRole("button", { name: "ยกเลิก", exact: true }).click();
      await dialog.getByRole("button", { name: "ถัดไป", exact: true }).click();
      if (role === "admin") {
        priceMode = "empty";
        await first.getByRole("button", { name: "อนุมัติ", exact: true }).click();
        await expect(confirmation).toContainText("ไม่พบข้อมูลคำขอ");
        await expect(confirm).toBeDisabled();
        const beforeRefresh = branches.filter(id => id === branchIds[3]).length;
        await confirmation.getByRole("button", { name: "ตรวจรายการล่าสุด", exact: true }).click();
        await expect(confirmation).not.toBeVisible();
        await expect.poll(() => branches.filter(id => id === branchIds[3]).length).toBe(beforeRefresh + 1);
      }
    } finally { finish(); priceFinish(); recover(); }
  });
}

test("an uppercase request from the feed matches the canonical price response", async ({ page }) => {
  const requestId = "8a000000-0000-4000-8000-000000000001";
  const branch = branchIds[3];
  await page.route("https://approval-ui.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.pathname.endsWith("/price-access")) return route.fulfill({ json: [{ requestId, maxPrice: 40, priceCap: 42, allowed: true }] });
    return route.fulfill({ json: { rows: url.searchParams.get("locationId") === branch ? [{
      id: billIds[0], location_id: branch, row_kind: "bill", work_identity: `bill:${billIds[0]}`,
      operational_sort_at: "2026-12-20T01:00:00Z", approval_pending: true, approval_reasons: ["price"],
      approval_request_id: requestId.toUpperCase(), approval_operation: "update", customer_name: "ทดสอบ",
    }] : [], hasMore: false, nextCursor: null } });
  });
  await page.goto("https://approval-ui.test/?product=rubber&role=admin");
  await page.addScriptTag({ content: bundle });
  await page.locator("article").getByRole("button", { name: "อนุมัติ", exact: true }).click();
  const confirm = page.getByRole("button", { name: "ยืนยันอนุมัติ", exact: true });
  await expect(confirm).toBeEnabled({ timeout: 1500 });
  await confirm.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { actions?: Action[] }).actions)).toEqual([
    { kind: "approve", id: requestId, locationId: branch },
  ]);
});

for (const kind of ["approve", "cancel"]) test(`fresh totals invalidate an open ${kind} confirmation for the same request`, async ({ page }) => {
  let total = 4200;
  const branch = branchIds[3];
  await page.route("https://approval-ui.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    expect(url.pathname).toBe("/api/lanflow/rubber-bills/feed");
    const row = {
      id: billIds[0], location_id: branch, row_kind: "bill", work_identity: `bill:${billIds[0]}`,
      operational_sort_at: "2026-12-20T01:00:00Z", approval_pending: true, revision_no: 1, items: [], record_status: "active",
      approval_request_id: requestIds[0], approval_operation: "update", approval_reasons: ["price"],
      approval_proposed_summary: { customerName: "ลูกค้า", billDate: "2026-12-20", billType: "บิลเครื่องชั่งเล็ก",
        netWeight: 100, averagePrice: total / 100, netRubberValue: total, deductionTotal: 0, netTotal: total },
    };
    return route.fulfill({ json: { rows: url.searchParams.get("locationId") === branch ? [row] : [], hasMore: false, nextCursor: null } });
  });
  await page.goto("https://approval-ui.test/?product=rubber&role=manager");
  await page.addScriptTag({ content: bundle });
  const refresh = () => page.evaluate(() => (window as unknown as { client: { invalidateQueries: () => Promise<void> } }).client.invalidateQueries());
  const open = page.locator("article").getByRole("button", { name: kind === "approve" ? "อนุมัติ" : "ลบคำขอถาวร", exact: true });
  await open.click();
  const dialog = page.getByRole("alertdialog");
  const confirm = dialog.getByRole("button", { name: kind === "approve" ? "ยืนยันอนุมัติ" : "ยืนยันลบคำขอ", exact: true });
  await expect(dialog).toContainText("4,200");
  await refresh();
  await expect(confirm).toBeEnabled();
  total = 5100;
  await refresh();
  await expect(page.locator("article")).toContainText("5,100");
  await expect(confirm).toBeDisabled({ timeout: 1500 });
  await dialog.getByRole("button", { name: "ตรวจรายการล่าสุด" }).click();
  await open.click();
  await expect(dialog).toContainText("5,100");
  await confirm.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { actions?: Action[] }).actions)).toEqual([
    { kind, id: requestIds[0], locationId: branch },
  ]);
});

for (const role of ["admin", "manager", "super_admin"]) test(`locked cancellation and disappearing request ${role}`, async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let removed = false, reviewCount = 0;
  let refresh!: () => void;
  const refreshing = new Promise<void>(resolve => { refresh = resolve; });
  await page.route("https://approval-ui.test/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (url.pathname === "/review") {
      reviewCount++;
      await held;
      if (reviewCount === 2) { await refreshing; return route.fulfill({ json: null }); }
      const blockReason = reviewCount === 3 ? "เอกสารยังไม่พร้อม" : null;
      return route.fulfill({ json: { before: { netTotal: 5000, netWeight: 100 }, after: { netTotal: 0, netWeight: 0 }, reportNumber: "R-1", inTransfer: false, exports: [], cancellationReason: "ยกเลิกบิล", cancellationReview: { cashBaht: 5000, cashKip: 0, bankPaid: 0, blockReason } } });
    }
    expect(url.pathname).toBe("/api/lanflow/rubber-bills/feed");
    return route.fulfill({ json: { rows: !removed && url.searchParams.get("locationId") === branchIds[3] ? [{
      id: billIds[0], location_id: branchIds[3], row_kind: "bill", work_identity: `bill:${billIds[0]}`,
      operational_sort_at: "2026-12-20T01:00:00Z", approval_pending: true,
      approval_request_id: requestIds[0], approval_operation: "delete", approval_reasons: ["locked_correction"],
      customer_name: "คำขอผูกเอกสาร", bill_date: "2026-12-20",
    }] : [], hasMore: false, nextCursor: null } });
  });
  await page.goto(`https://approval-ui.test/?product=rubber&role=${role}`);
  await page.addStyleTag({ content: css }); await page.addScriptTag({ content: bundle });
  try {
    const row = page.getByRole("dialog").first().locator("article");
    await expect(row).toBeVisible();
    const approve = row.getByRole("button", { name: "อนุมัติ", exact: true });
    if (role === "admin") {
      await expect(approve).toBeDisabled();
      await expect(row.getByRole("button", { name: "ลบคำขอถาวร", exact: true })).toBeDisabled();
    } else {
      await approve.click();
      const confirm = page.getByRole("button", { name: "ยืนยันอนุมัติ", exact: true });
      await expect(confirm).toBeDisabled();
      await expect(page.getByText("กำลังอ่านผลกระทบต่อเอกสาร", { exact: true })).toBeVisible();
      release();
      await expect(confirm).toBeEnabled();
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
      await approve.click();
      await expect.poll(() => reviewCount).toBe(2);
      await expect(confirm).toBeDisabled();
      refresh();
      await expect(dialog).toContainText("โหลดผลกระทบไม่สำเร็จ");
      await dialog.getByRole("button", { name: "ลองใหม่" }).click();
      await expect(dialog).toContainText("เอกสารยังไม่พร้อม");
      await expect(confirm).toBeDisabled();
      await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
      await approve.click();
      await expect(confirm).toBeEnabled();
      removed = true;
      await page.evaluate(() => (window as unknown as { client: { invalidateQueries: () => Promise<void> } }).client.invalidateQueries());
      await expect(confirm).toBeDisabled();
      await expect(page.getByRole("alertdialog")).toContainText("คำขอเปลี่ยนแล้ว");
    }
  } finally { release(); refresh(); }
});
