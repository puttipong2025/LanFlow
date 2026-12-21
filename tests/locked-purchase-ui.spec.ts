import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";
import { execFileSync } from "node:child_process";

let bundle: string;
let css: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  const directory = mkdtempSync(join(tmpdir(), "lanflow-purchase-correction-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const mock = join(directory, "supabase.ts");
  writeFileSync(mock, `export const createSupabaseBrowserClient=()=>({rpc:(name,body)=>{
    const send=async signal=>{const r=await fetch('/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});return r.json()};
    return name==='get_purchase_correction_review'?{abortSignal:send}:send();
  }});`);
  const hooks = join(directory, "hooks.ts");
  writeFileSync(hooks, `export const useMoneyTransferList=({locationId})=>({transfers:[{id:'a1320000-0000-4000-8000-000000000005',
    locationId,revisionNo:2,customerName:'Scope fixture',transferType:'customer',transferStatus:'partial',
    netAmountToPay:location.pathname==='/module-satang'?1000:4200,
    branchPaidAmount:location.pathname==='/module-refunded'?1000:0,
    purchaseCashReturned:location.pathname==='/module-refunded'?1000:0,
    hasPurchaseCancellation:location.pathname==='/module-bank-advance',
    slips:[{amount:location.pathname==='/module-satang'?999.99:4000,fee:0}],
    reportLockNo:['/module-refunded','/module-bank-advance','/module-ordinary'].includes(location.pathname)?null:'RPT-FIXTURE',recordStatus:'active'}],statusCounts:{},hasMore:false});
    export const useMoneyTransferMutations=()=>({addTransfer:{isPending:false},updateTransfer:{isPending:false},
      updateWorkTransferSlips:{isPending:false},deleteTransfer:{isPending:false}}); export const getMoneyTransferReceiptSourceDetails=()=>({});
    export const isMoneyTransferMissingError=()=>false;export const loadMoneyTransferDetail=async()=>null;
    export const useCustomers=()=>({customers:[]});export const useBranchTransferReceipts=()=>({});`);
  const entry = join(directory, "entry.tsx");
  const bundleHooks = join(directory, "bundle-hooks.ts");
  writeFileSync(bundleHooks, `export const usePaymentBundleCandidates=()=>({});export const usePaymentBundleCustomerOptions=()=>({});
    export const usePaymentBundleDetail=()=>({});export const usePaymentBundleMutations=()=>({
      createPaymentBundle:{isPending:false},savePaymentBundle:{isPending:false},dissolvePaymentBundle:{isPending:false}});`);
  writeFileSync(entry, `import {createRoot} from 'react-dom/client';import {useState,useEffect} from 'react';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {PurchaseSupplementSlipDialog} from '@/components/money-transfer/PurchaseSupplementSlipDialog';
    import {PurchaseCorrectionReview} from '@/components/rubber-bills/PurchaseCorrectionReview';
    import {PurchaseCancellationDialog} from '@/components/rubber-bills/PurchaseCancellationDialog';
    import {PurchaseAdvanceDialog} from '@/components/money-transfer/PurchaseAdvanceDialog';
    import {PaymentBundleDialog} from '@/components/money-transfer/PaymentBundleDialog';
    import {RubberBillsTable} from '@/components/rubber-bills/RubberBillsTable';
    import {MoneyTransferModule} from '@/components/MoneyTransferModule';
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    function App(){const[open,setOpen]=useState(false);const[scope,setScope]=useState({owner:'manager',branch:'branch'});
      useEffect(()=>{const change=e=>setScope(e.detail);window.addEventListener('test-scope-change',change);
        return()=>window.removeEventListener('test-scope-change',change)},[]);
      if(location.pathname==='/bundle-credit')return <PaymentBundleDialog online locationId="branch" profileId="manager" customers={[]}
        initialBundle={{id:'bundle-credit',isPaymentBundle:true,transferType:'customer',transferStatus:'paid',netAmountToPay:12000,
          slips:[{id:'parent-slip',amount:9000,fee:0,inputMethod:'manual',sortOrder:0}],
          bundleSummary:{childCount:4,amountDue:12000,bundlePaidTotal:12000,remaining:0}}} onClose={()=>{}} onSaved={()=>{}}/>;
      if(location.pathname==='/cancel')return <><button onClick={()=>setOpen(true)}>เปิดขอยกเลิก</button>{open&&<PurchaseCancellationDialog
        ownerUserId="manager" bill={{id:'a1320000-0000-4000-8000-000000000005',locationId:'branch',revisionNo:2,customerName:'Fixture'}} onClose={()=>setOpen(false)}/>}</>;
      if(location.pathname==='/advance')return <><button onClick={()=>setOpen(true)}>เปิดจ่ายล่วงหน้า</button>{open&&<PurchaseAdvanceDialog
        ownerUserId="manager" transfer={{id:'a1320000-0000-4000-8000-000000000005',locationId:'branch',revisionNo:2}} onClose={()=>setOpen(false)}/>}</>;
      if(location.pathname==='/bill-actions')return <RubberBillsTable bills={[0,1,2].map(n=>({id:'bill-'+n,clientTempId:'bill-'+n,
        syncStatus:'synced',customerName:'Fixture '+n,productType:new URL(location.href).searchParams.get('product')||'rubber',weighItems:[],netTotal:4000,purchaseLocked:n<2}))}
        page={1} pageSize={10} onPageChange={()=>{}} onView={()=>{}} onEdit={()=>{}} onDelete={()=>{}}
        onPrint={()=>{}} onRetry={()=>{}} onDiscardLocal={()=>{}} onOpenOcrSourceImage={()=>{}}
        onRequestCancellation={()=>{}} retryDisabled={false} discardDisabled={false}/>;
      if(location.pathname.startsWith('/module'))return <MoneyTransferModule online locationId={scope.branch} locations={[]}
        profile={{id:scope.owner,name:'Manager',role:'super_admin',locationIds:['branch','next-branch']}}/>;
      return <><PurchaseCorrectionReview requestId="review-id"/>
      <button onClick={()=>setOpen(true)}>เพิ่มสลิป</button>{open&&<PurchaseSupplementSlipDialog ownerUserId="manager" transfer={{id:'a1320000-0000-4000-8000-000000000005',locationId:'branch',revisionNo:2}} onClose={()=>setOpen(false)}/>}</>}
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><App/></QueryClientProvider>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry, output: { path: directory, filename: "bundle.js", publicPath: "https://purchase-correction.test/" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { "@/lib/supabase/client": mock,
        "@/hooks/useMoneyTransfers": hooks,"@/hooks/useCustomers":hooks,"@/hooks/useBranchTransferReceipts":hooks,
        "@/hooks/usePaymentBundles":bundleHooks,"@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] } });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css", "--content",
    "src/components/money-transfer/PurchaseSupplementSlipDialog.tsx,src/components/rubber-bills/PurchaseCorrectionReview.tsx,src/components/shared/ModalShell.tsx"], { encoding: "utf8" });
});

test("a bundle funded by cancelled-child credit has no outstanding amount to copy", async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => route.fulfill({
    contentType: "text/html", body: '<div id="root"></div>',
  }));
  await page.goto("https://purchase-correction.test/bundle-credit");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("button", { name: "คัดลอกยอดคงเหลือ", exact: true })).toBeDisabled();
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

test("a refunded cash payment keeps supplemental bank payment available before the transfer enters a report", async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("https://purchase-correction.test/module-refunded");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" })).toBeVisible();
  await page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" }).click();
  await expect(page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" })).toBeVisible();
});

test("a bank-only cancellation advance can pay its remaining balance without changing protected evidence", async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("https://purchase-correction.test/module-bank-advance");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" })).toBeVisible();
  await expect(page.getByRole("button", { name: "แก้", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "ลบ", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "เพิ่มสลิปจ่ายส่วนต่าง" }).click();
  await expect(page.getByRole("dialog", { name: "สลิปจ่ายเพิ่มหลังแก้บิล" })).toBeVisible();
});

test("an ordinary unreported bank transfer retains its existing edit and delete actions", async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("https://purchase-correction.test/module-ordinary");
  await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("button", { name: "แก้", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "ลบ", exact: true })).toBeEnabled();
});

for (const product of ["rubber", "cassava", "dried_cassava"]) test(`${product} linked actions expand in one row while ordinary edit and delete stay available`, async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto(`https://purchase-correction.test/bill-actions?product=${product}`);
  await page.addScriptTag({ content: bundle });
  const toggles = page.getByLabel("จัดการบิล");
  await expect(toggles).toHaveCount(2);
  await expect(page.getByRole("button", { name: "แก้ไข", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "ลบ", exact: true })).toHaveCount(1);
  await toggles.first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "ขอยกเลิกบิล", exact: true })).toBeVisible();
  await toggles.nth(1).click();
  await expect(page.locator("details[open]")).toHaveCount(1);
  await expect(page.locator("details").first()).not.toHaveAttribute("open");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toggles.nth(1)).toBeVisible();
});

test("cancellation submission needs no reason input and preserves the reviewed fingerprint", async ({ page }) => {
  const submissions: Array<Record<string, unknown>> = [];
  await page.route("https://purchase-correction.test/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/cancel") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path.endsWith("get_purchase_cancellation_review")) return route.fulfill({ json: { error: null, data: {
      billId: "a1320000-0000-4000-8000-000000000005", revisionNo: 2, fingerprint: "reviewed",
      cashBaht: 1000, cashKip: 0, bankPaid: 3000, blockReason: null,
    } } });
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ json: { error: null, data: { status: "pending_approval",
      id: "a1320000-0000-4000-8000-000000000005", requestId: "a1320000-0000-4000-8000-000000000007" } } });
  });
  await page.goto("https://purchase-correction.test/cancel");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปิดขอยกเลิก" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("3,000");
  await expect(page.getByRole("textbox", { name: "เหตุผลยกเลิก" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ส่งคำขออนุมัติ" })).toBeEnabled();
  await page.getByRole("button", { name: "ส่งคำขออนุมัติ" }).click();
  await expect(page.getByRole("alertdialog")).not.toBeVisible();
  expect(submissions).toEqual([{
    p_bill_id: "a1320000-0000-4000-8000-000000000005", p_expected_revision: 2,
    p_reason: "ขอยกเลิกบิล", p_fingerprint: "reviewed",
  }]);
});

test("an incomplete cancellation acknowledgement keeps the dialog open for verification and retry", async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/cancel") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path.endsWith("get_purchase_cancellation_review")) return route.fulfill({ json: { error: null, data: {
      billId: "a1320000-0000-4000-8000-000000000005", revisionNo: 2, fingerprint: "reviewed",
      cashBaht: 1000, cashKip: 0, bankPaid: 3000, blockReason: null,
    } } });
    return route.fulfill({ json: { error: null, data: { status: "pending_approval" } } });
  });
  await page.goto("https://purchase-correction.test/cancel");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปิดขอยกเลิก" }).click();
  await page.getByRole("button", { name: "ส่งคำขออนุมัติ" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("ยังยืนยันผลคำขอไม่ได้");
  await expect(page.getByRole("button", { name: "ส่งคำขออนุมัติ" })).toBeEnabled();
});

test("a blocked cancellation cannot submit without a reason input", async ({ page }) => {
  let submissions = 0;
  await page.route("https://purchase-correction.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/cancel") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path.endsWith("get_purchase_cancellation_review")) return route.fulfill({ json: { error: null, data: {
      billId: "a1320000-0000-4000-8000-000000000005", revisionNo: 2, fingerprint: "blocked",
      cashBaht: 1000, cashKip: 0, bankPaid: 3000, blockReason: "ยังมีเที่ยวส่งออกที่เกี่ยวข้อง",
    } } });
    submissions += 1;
    return route.fulfill({ json: { error: null, data: null } });
  });
  await page.goto("https://purchase-correction.test/cancel");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปิดขอยกเลิก" }).click();
  await expect(page.getByRole("alert")).toContainText("ยังมีเที่ยวส่งออกที่เกี่ยวข้อง");
  await expect(page.getByRole("textbox", { name: "เหตุผลยกเลิก" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ส่งคำขออนุมัติ" })).toBeDisabled();
  expect(submissions).toBe(0);
});

for (const confirmed of [false, true]) test(`advance acknowledgement closes only after a confirmed result: ${confirmed}`, async ({ page }) => {
  await page.route("https://purchase-correction.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/advance") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path.endsWith("get_money_transfer_sources")) return route.fulfill({ json: { error: null, data: { hasMore: false, rows: [{
      sourceType: "rubber_bill", sourceId: "a1320000-0000-4000-8000-000000000006", sourceNumber: "RB-SELECTED",
      productType: "rubber", customerName: "Fixture", amount: 3000, available: true,
    }] } } });
    return route.fulfill({ json: { error: null, data: confirmed
      ? { status: "applied", id: "a1320000-0000-4000-8000-000000000005", revisionNo: 3 }
      : { status: "applied" } } });
  });
  await page.goto("https://purchase-correction.test/advance");
  await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปิดจ่ายล่วงหน้า" }).click();
  await page.getByRole("checkbox", { name: "เลือก RB-SELECTED", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "ยกเลิก RB-SELECTED", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "ยืนยันผูกบิล" }).click();
  if (confirmed) {
    await expect(page.getByRole("alertdialog")).not.toBeVisible();
    return;
  }
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("ยังยืนยันผลไม่ได้");
  await expect(page.getByRole("checkbox", { name: "ยกเลิก RB-SELECTED", exact: true })).toBeChecked();
});

test("stalled document review can be retried", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route("https://purchase-correction.test/**", async route => {
    if (new URL(route.request().url()).pathname === "/") {
      return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    }
    if (++reads === 1) await held;
    await route.fulfill({ json: { data: {
      before: { netWeight: 100, netTotal: 4000 }, after: { netWeight: 105, netTotal: 4200 },
      reportNumber: null, inTransfer: false, exports: [],
    } } });
  });
  await page.goto("https://purchase-correction.test/");
  await page.evaluate(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = () => timeout(500);
  });
  try {
    await page.addScriptTag({ content: bundle });
    const retry = page.getByRole("alert").getByRole("button", { name: "ลองใหม่" });
    await expect(retry).toBeVisible({ timeout: 3000 });
    await retry.click();
    await expect(page.getByText("น้ำหนัก 100 → 105 กก.")).toBeVisible();
    expect(reads).toBe(2);
  } finally { release(); }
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
