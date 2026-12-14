import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";
import { execFileSync } from "node:child_process";

let bundle: string;
let css: string;
test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-purchase-correction-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const mock = join(directory, "supabase.ts");
  writeFileSync(mock, `export const createSupabaseBrowserClient=()=>({rpc:async(name,body)=>{const r=await fetch('/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return r.json()}});`);
  const hooks = join(directory, "hooks.ts");
  writeFileSync(hooks, `export const useMoneyTransferList=({locationId})=>({transfers:[{id:'a1320000-0000-4000-8000-000000000005',
    locationId,revisionNo:2,customerName:'Scope fixture',transferType:'customer',transferStatus:'partial',
    netAmountToPay:location.pathname==='/module-satang'?1000:4200,
    slips:[{amount:location.pathname==='/module-satang'?999.99:4000,fee:0}],reportLockNo:'RPT-FIXTURE',recordStatus:'active'}],statusCounts:{},hasMore:false});
    export const useMoneyTransferMutations=()=>({addTransfer:{isPending:false},updateTransfer:{isPending:false},
      updateWorkTransferSlips:{isPending:false},deleteTransfer:{isPending:false}}); export const getMoneyTransferReceiptSourceDetails=()=>({});
    export const isMoneyTransferMissingError=()=>false;export const loadMoneyTransferDetail=async()=>null;
    export const useCustomers=()=>({customers:[]});export const useBranchTransferReceipts=()=>({});`);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `import {createRoot} from 'react-dom/client';import {useState,useEffect} from 'react';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {PurchaseSupplementSlipDialog} from '@/components/money-transfer/PurchaseSupplementSlipDialog';
    import {PurchaseCorrectionReview} from '@/components/rubber-bills/PurchaseCorrectionReview';
    import {MoneyTransferModule} from '@/components/MoneyTransferModule';
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    function App(){const[open,setOpen]=useState(false);const[scope,setScope]=useState({owner:'manager',branch:'branch'});
      useEffect(()=>{const change=e=>setScope(e.detail);window.addEventListener('test-scope-change',change);
        return()=>window.removeEventListener('test-scope-change',change)},[]);
      if(location.pathname.startsWith('/module'))return <MoneyTransferModule online locationId={scope.branch} locations={[]}
        profile={{id:scope.owner,name:'Manager',role:'super_admin',locationIds:['branch','next-branch']}}/>;
      return <><PurchaseCorrectionReview requestId="review-id"/>
      <button onClick={()=>setOpen(true)}>เพิ่มสลิป</button>{open&&<PurchaseSupplementSlipDialog ownerUserId="manager" transfer={{id:'a1320000-0000-4000-8000-000000000005',locationId:'branch',revisionNo:2}} onClose={()=>setOpen(false)}/>}</>}
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><App/></QueryClientProvider>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry, output: { path: directory, filename: "bundle.js", publicPath: "https://purchase-correction.test/" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { "@/lib/supabase/client": mock,
        "@/hooks/useMoneyTransfers": hooks,"@/hooks/useCustomers":hooks,"@/hooks/useBranchTransferReceipts":hooks,"@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] } });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css", "--content",
    "src/components/money-transfer/PurchaseSupplementSlipDialog.tsx,src/components/rubber-bills/PurchaseCorrectionReview.tsx,src/components/shared/ModalShell.tsx"], { encoding: "utf8" });
});

test("a one-satang corrected balance keeps the supplement action available", async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => route.fulfill({
    contentType: "text/html", body: '<div id="root"></div>',
  }));
  await page.goto("https://purchase-correction.test/module-satang");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" })).toBeVisible();
  await page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" }).click();
  await expect(page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" })).toBeVisible();
});

for (const broken of [[], { before: null, after: { netWeight: 105, netTotal: 4200 }, exports: [] },
  { before: { netWeight: "broken", netTotal: 4000 }, after: { netWeight: 105, netTotal: 4200 }, exports: null },
  { before: { netWeight: 100, netTotal: "broken" }, after: { netWeight: 105, netTotal: 4200 },
    exports: [], reportNumber: null, inTransfer: false }]) {
  test(`malformed correction review stays recoverable: ${JSON.stringify(broken)}`, async ({ page }) => {
    const errors: string[] = [];
    let reads = 0;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("https://purchase-correction.test/**", route => {
      if (new URL(route.request().url()).pathname === "/") {
        return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      }
      reads++;
      return route.fulfill({ json: { error: null, data: reads === 1 ? broken : {
        before: { netWeight: 100, netTotal: 4000 }, after: { netWeight: 105, netTotal: 4200 },
        reportNumber: "RPT-FIXTURE", inTransfer: true, exports: [],
      } } });
    });
    await page.goto("https://purchase-correction.test/");
    const response = page.waitForResponse(url => url.url().endsWith("get_purchase_correction_review"));
    await page.addScriptTag({ content: bundle });
    await response;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(errors).toEqual([]);
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("โหลดผลกระทบไม่สำเร็จ");
    await alert.getByRole("button", { name: "ลองใหม่" }).click();
    await expect(page.getByText("น้ำหนัก 100 → 105 กก.")).toBeVisible();
    expect(reads).toBe(2);
    expect(errors).toEqual([]);
  });
}

test("an unconfirmed supplement acknowledgement keeps the dialog open for an idempotent retry", async ({ page }) => {
  const saves: Record<string, any>[] = [];
  await page.route("https://purchase-correction.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path.endsWith("get_purchase_correction_review")) return route.fulfill({ json: { data: null, error: null } });
    const body = route.request().postDataJSON(); saves.push(body);
    return route.fulfill({ json: saves.length === 2 ? { data: null, error: { code: "P0001", message: "Retry rejected" } }
      : { data: saves.length === 1 ? null : { slipId: body.p_slip.id, transferId: body.p_transfer_id }, error: null } });
  });
  await page.goto("https://purchase-correction.test/");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เพิ่มสลิป", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" });
  await dialog.getByLabel("ยอดโอนเพิ่ม (บาท)").fill("200");
  await dialog.getByLabel("วันเวลาที่โอนจริง").fill("2026-12-01T10:00");
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("ยืนยัน");
  await expect(dialog.getByLabel("ยอดโอนเพิ่ม (บาท)")).toBeDisabled();
  await expect(dialog.getByLabel("ค่าธรรมเนียม (บาท)")).toBeDisabled();
  await expect(dialog.getByLabel("วันเวลาที่โอนจริง")).toBeDisabled();
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Retry rejected");
  await expect(dialog.getByLabel("ยอดโอนเพิ่ม (บาท)")).toBeDisabled();
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(3);
  expect(saves[0]).toEqual(saves[1]);
  expect(saves[0]).toEqual(saves[2]);
});

test("a definite database rejection allows correcting the supplement before retrying", async ({ page }) => {
  const saves: Record<string, any>[] = [];
  await page.route("https://purchase-correction.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path.endsWith("get_purchase_correction_review")) return route.fulfill({ json: { data: null, error: null } });
    const body = route.request().postDataJSON(); saves.push(body);
    return route.fulfill({ json: saves.length === 1 ? { data: null, error: { code: "P0001", message: "MT_INVALID_SLIP" } }
      : { data: { slipId: body.p_slip.id, transferId: body.p_transfer_id }, error: null } });
  });
  await page.goto("https://purchase-correction.test/");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เพิ่มสลิป", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" });
  await dialog.getByLabel("ยอดโอนเพิ่ม (บาท)").fill("200");
  await dialog.getByLabel("วันเวลาที่โอนจริง").fill("2026-12-01T10:00");
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("MT_INVALID_SLIP");
  await expect(dialog.getByLabel("ยอดโอนเพิ่ม (บาท)")).toBeEnabled();
  await dialog.getByLabel("ยอดโอนเพิ่ม (บาท)").fill("300");
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves.map(body => body.p_slip.amount)).toEqual([200, 300]);
});

for (const [name, scope] of [
  ["branch", { owner: "manager", branch: "next-branch" }],
  ["account", { owner: "next-manager", branch: "branch" }],
] as const) test(`supplement dialog closes when the ${name} changes`, async ({ page }) => {
  page.on("pageerror", error => { throw error; });
  await page.route("https://purchase-correction.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("https://purchase-correction.test/module");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" }).click();
  await expect(page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" })).toBeVisible();
  await page.evaluate(scope => window.dispatchEvent(new CustomEvent("test-scope-change", { detail: scope })), scope);
  await expect(page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" })).toHaveCount(0);
});

test("a late save from the previous branch cannot close a newly opened supplement dialog", async ({ page }) => {
  page.on("pageerror", error => { throw error; });
  let received = false;
  let complete!: () => void;
  const ready = new Promise<void>(resolve => { complete = resolve; });
  await page.route("https://purchase-correction.test/**", async route => {
    if (new URL(route.request().url()).pathname === "/module") {
      return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    }
    received = true;
    const body = route.request().postDataJSON();
    await ready;
    await route.fulfill({ json: { data: { slipId: body.p_slip.id, transferId: body.p_transfer_id }, error: null } });
  });
  await page.goto("https://purchase-correction.test/module");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" }).click();
  const dialog = page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" });
  await dialog.getByLabel("ยอดโอนเพิ่ม (บาท)").fill("200");
  await dialog.getByLabel("วันเวลาที่โอนจริง").fill("2026-12-01T10:00");
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect.poll(() => received).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("test-scope-change", { detail: { owner: "manager", branch: "next-branch" } })));
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" }).click();
  await expect(dialog).toBeVisible();
  const response = page.waitForResponse(url => url.url().endsWith("append_purchase_transfer_slip"));
  complete();
  await response;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(dialog).toBeVisible();
});

for (const width of [390, 1280]) test(`correction review and supplement failure/retry at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const saves: Record<string, unknown>[] = [];
  await page.route("https://purchase-correction.test/**", async route => {
    const name = new URL(route.request().url()).pathname;
    if (name === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (name.endsWith("get_purchase_correction_review")) return route.fulfill({ json: { data: {
      before: { netWeight: 100, netTotal: 4000 }, after: { netWeight: 105, netTotal: 4200 },
      reportNumber: "RPT-FIXTURE", inTransfer: true, exports: [{ number: "REX-FIXTURE", locationId: "branch" }],
    }, error: null } });
    saves.push(route.request().postDataJSON());
    const body = route.request().postDataJSON();
    return route.fulfill({ json: saves.length === 1 ? { error: { message: "Controlled retry failure" } }
      : { data: { slipId: body.p_slip.id, transferId: body.p_transfer_id }, error: null } });
  });
  await page.goto("https://purchase-correction.test/");
  await page.addScriptTag({ content: bundle });
  await page.addStyleTag({ content: css });
  await expect(page.getByText("น้ำหนัก 100 → 105 กก.")).toBeVisible();
  await expect(page.getByText("รายงาน RPT-FIXTURE")).toBeVisible();
  await page.getByRole("button", { name: "เพิ่มสลิป", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByLabel("ยอดโอนเพิ่ม (บาท)").fill("200");
  await dialog.getByLabel("วันเวลาที่โอนจริง").fill("2026-12-01T10:00");
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Controlled retry failure");
  await dialog.getByRole("button", { name: "บันทึกสลิปเพิ่ม", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(2);
  expect(saves[0]).toEqual(saves[1]);
  expect(saves[0]).toMatchObject({ p_expected_revision: 2, p_slip: { amount: 200, fee: 0 } });
});
