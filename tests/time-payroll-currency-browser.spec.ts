import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let bundle: string;
test.beforeAll(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "payroll-currency-ui-"));
  const root = process.cwd();
  fs.writeFileSync(path.join(directory, "loader.cjs"), `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText}`);
  fs.writeFileSync(path.join(directory, "stubs.ts"), `
    export const useAuthContext=()=>({profile:{id:"owner"}});
    import {useSyncExternalStore} from "react";
    const subscribe=(listener)=>{window.addEventListener("payment-connectivity",listener);return ()=>window.removeEventListener("payment-connectivity",listener)};
    export const useOnlineStatus=()=>useSyncExternalStore(subscribe,()=>window.paymentOnline!==false);
    const refetch=async()=>{};
    const subscribeSummaries=(listener)=>{window.addEventListener("payment-summaries",listener);return ()=>window.removeEventListener("payment-summaries",listener)};
    const noSummaries=[];
    export const useDashboardBranchSummaries=()=>({data:useSyncExternalStore(subscribeSummaries,()=>window.paymentSummaries??noSummaries),refetch,isFetching:false,isError:false});
  `);
  fs.writeFileSync(path.join(directory, "entry.tsx"), `
    import React, {useSyncExternalStore} from "react";
    import {createRoot} from "react-dom/client";
    import {PaymentAllocationModal} from "${root.replaceAll("\\", "/")}/src/components/time-tracking/PaymentAllocationModal";
    const locations=[{id:"81000000-0000-4000-8000-000000000001",name:"สาขา A",active:true,code:"A",kipSettings:{visible:true,rate:650,revision:1}},
    {id:"81000000-0000-4000-8000-000000000002",name:"สาขา B",active:true,code:"B",kipSettings:{visible:false,rate:0,revision:0}}];
    const subscribeRate = (listener) => {window.addEventListener("payment-rate", listener);return ()=>window.removeEventListener("payment-rate", listener)};
    function App() {
      const rate = useSyncExternalStore(subscribeRate, ()=>window.paymentTestRate ?? 650);
      const hidePrimary = useSyncExternalStore(subscribeRate, ()=>window.paymentHidePrimary === true);
      const current = [{...locations[0], kipSettings:{visible:true,rate,revision:rate===650 ? 1 : 2}}, locations[1]]
        .filter(location => !hidePrimary || location.id !== locations[0].id);
      return <PaymentAllocationModal mode={window.paymentTestMode ?? "approve"} locations={current} primaryLocationId={locations[0].id} paymentAmount={10000} amountLabel="ยอดเงินเดือน"
      onClose={()=>{}} onSubmit={async(payment)=>{window.savedPayment=payment;(window.paymentAttempts??=[]).push(payment);return !window.rejectPayment}}/>;
    }
    createRoot(document.getElementById("root")).render(<App/>);
  `);
  // Next ships the compiler already used by this application.
  const compiler = require("next/dist/compiled/webpack/webpack");
  compiler.init();
  await new Promise<void>((resolve, reject) => compiler.webpack({
    mode:"development",entry:path.join(directory,"entry.tsx"),
    output:{path:directory,filename:"bundle.js"},devtool:false,
    resolve:{extensions:[".tsx",".ts",".js"],modules:[path.join(root,"node_modules")],
      alias:{"@/components/AuthProvider":path.join(directory,"stubs.ts"),
      "@/hooks/useOnlineStatus":path.join(directory,"stubs.ts"),"@/hooks/useDashboardOverview":path.join(directory,"stubs.ts"),"@":path.join(root,"src")}},
    module:{rules:[{test:/\.tsx?$/,use:path.join(directory,"loader.cjs")}]},
  },(error: Error | null, stats: {hasErrors:()=>boolean;toString:()=>string})=>{
    if(error || stats.hasErrors()) reject(error || new Error(stats.toString())); else resolve();
  }));
  bundle=fs.readFileSync(path.join(directory,"bundle.js"),"utf8");
});
for (const width of [390,1280]) test(`cash selector submits native amounts and resets hidden state at ${width}px`, async ({page})=>{
  page.on("pageerror",error=>{throw error;});
  await page.setViewportSize({width,height:900});
  await page.route("http://localhost:7777/",route=>route.fulfill({contentType:"text/html",body:'<html><body><div id="root"></div></body></html>'}));
  await page.goto("http://localhost:7777/");
  await page.addScriptTag({content:bundle});
  const modal=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
  await expect(modal.getByRole("radio")).toHaveCount(3);
  const cash=modal.getByText("จ่ายสด กีบ (₭) หรือบาท (฿)",{exact:true});
  await expect(cash.locator(':scope > span[aria-hidden="true"] > span')).toHaveCount(2);
  await cash.click();
  await modal.getByRole("button",{name:"จ่ายผสม",exact:true}).click();
  await modal.getByLabel("ยอดจ่ายบาท").fill("3950");
  await expect(modal.getByText(/จ่ายจริง.*3,935,000/)).toBeVisible();
  await modal.getByRole("button",{name:"อนุมัติ",exact:true}).click();
  const payment=await page.evaluate(()=>Reflect.get(window,"savedPayment"));
  expect(payment).not.toHaveProperty("requestId");
  expect(payment).toMatchObject({transferAmount:"0",currencyPayment:{baht:3950,kip:3935000,roundingDifference:2500}});
  await modal.getByLabel("สาขาที่จ่ายส่วนต่าง").selectOption("81000000-0000-4000-8000-000000000002");
  await expect(modal.getByRole("button",{name:"จ่ายกีบ",exact:true})).toBeDisabled();
  await modal.getByRole("button",{name:"จ่ายบาท",exact:true}).click();
  await modal.getByRole("button",{name:"อนุมัติ",exact:true}).click();
  expect(await page.evaluate(()=>Reflect.get(window,"savedPayment"))).not.toHaveProperty("currencyPayment");
  await modal.getByText("จ่ายนอกระบบ",{exact:true}).click();
  await expect(modal.getByLabel("สาขาที่จ่ายส่วนต่าง")).toHaveCount(0);
  await modal.getByRole("button",{name:"อนุมัติ",exact:true}).click();
  expect(await page.evaluate(()=>Reflect.get(window,"savedPayment"))).toMatchObject({channel:"outside_system",expenseLocationId:null,transferAmount:null});
});

test("a payment dialog already open blocks submissions while offline and resumes when online", async ({ page }) => {
  await page.route("http://localhost:7777/", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("http://localhost:7777/");
  await page.addScriptTag({ content: bundle });
  const modal = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
  await modal.getByText("จ่ายนอกระบบ", { exact: true }).click();
  const submit = modal.getByRole("button", { name: "อนุมัติ", exact: true });
  await expect(submit).toBeEnabled();
  await page.evaluate(() => {
    Reflect.set(window, "paymentOnline", false);
    window.dispatchEvent(new Event("payment-connectivity"));
  });
  await expect.soft(submit).toBeDisabled({ timeout: 1200 });
  await modal.locator("form").dispatchEvent("submit");
  expect.soft(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toBeUndefined();
  await page.evaluate(() => {
    Reflect.set(window, "paymentOnline", true);
    window.dispatchEvent(new Event("payment-connectivity"));
  });
  await expect(submit).toBeEnabled();
  await submit.click();
  expect(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toMatchObject({ channel: "outside_system" });
});

test("a create payment reuses its ID after an unconfirmed submit", async ({ page }) => {
  await page.route("http://localhost:7777/", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("http://localhost:7777/");
  await page.evaluate(() => Object.assign(window, { paymentTestMode: "create", rejectPayment: true }));
  await page.addScriptTag({ content: bundle });

  const modal = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
  await modal.getByText("จ่ายนอกระบบ", { exact: true }).click();
  const submit = modal.getByRole("button", { name: "สร้างและอนุมัติ", exact: true });
  await submit.click();
  await expect(modal.getByRole("alert")).toContainText("บันทึกวิธีจ่ายไม่สำเร็จ");
  await submit.click();
  const ids = await page.evaluate(() => (
    Reflect.get(window, "paymentAttempts") as Array<{ requestId: string }>
  ).map(payment => payment.requestId));
  expect(ids).toHaveLength(2);
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(ids[0]).toBe(ids[1]);
});

test("a changed branch rate requires reviewing the recalculated amount", async ({ page }) => {
  await page.route("http://localhost:7777/", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("http://localhost:7777/");
  await page.addScriptTag({ content: bundle });
  const modal = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
  await modal.getByText("จ่ายสด กีบ (₭) หรือบาท (฿)", { exact: true }).click();
  await modal.getByRole("button", { name: "จ่ายผสม", exact: true }).click();
  await modal.getByLabel("ยอดจ่ายบาท").fill("4000");
  await expect(modal.getByText(/จ่ายจริง.*3,900,000/)).toBeVisible();
  await page.evaluate(() => {
    Reflect.set(window, "paymentTestRate", 700);
    window.dispatchEvent(new Event("payment-rate"));
  });
  await expect(modal.getByText(/จ่ายจริง.*4,200,000/)).toBeVisible();
  const submit = modal.getByRole("button", { name: "อนุมัติ", exact: true });
  await expect.soft(submit).toBeDisabled({ timeout: 1200 });
  await modal.locator("form").dispatchEvent("submit");
  expect.soft(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toBeUndefined();
  await modal.getByRole("button", { name: "ใช้ยอดตามอัตราใหม่", exact: true }).click({ timeout: 1500 });
  await expect(modal.getByLabel("ยอดจ่ายบาท")).toHaveValue("4000");
  await submit.click();
  expect(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toMatchObject({
    currencyPayment: { rate: 700, rateRevision: 2, baht: 4000, kip: 4200000 },
  });
});


test("an incomplete transfer cannot become a cash payment on blur", async ({ page }) => {
  await page.route("http://localhost:7777/", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("http://localhost:7777/");
  await page.addScriptTag({ content: bundle });
  const modal = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
  await modal.getByText("โอนเงิน (฿) หรือจ่ายสด (฿)", { exact: true }).click();
  await modal.getByRole("button", { name: "สร้างรายการโอน", exact: true }).click();
  const transfer = modal.getByLabel("ยอดโอนเงิน");
  const submit = modal.getByRole("button", { name: "อนุมัติ", exact: true });
  await transfer.fill("1");
  await transfer.press("e");
  await transfer.blur();
  await expect(transfer).toHaveAttribute("aria-invalid", "true");
  await expect(submit).toBeDisabled();
  await modal.locator("form").dispatchEvent("submit");
  expect(await page.evaluate(() => Reflect.get(window, "paymentAttempts"))).toBeUndefined();
  await transfer.fill("");
  await transfer.press("-");
  await transfer.blur();
  await expect(submit).toBeDisabled();
  await transfer.fill("0");
  await transfer.blur();
  await transfer.focus();
  await expect(transfer).toHaveValue("");
  await transfer.blur();
  await expect(transfer).toHaveValue("0");
  await transfer.fill("125.50");
  await submit.click();
  expect(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toMatchObject({ transferAmount: "125.50" });
});

test("a change payment retries with the same transfer amount after branch totals refresh", async ({ page }) => {
  await page.route("http://localhost:7777/", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("http://localhost:7777/");
  await page.evaluate(() => Object.assign(window, { paymentTestMode: "change", rejectPayment: true }));
  await page.addScriptTag({ content: bundle });

  const modal = page.getByRole("dialog", { name: "เปลี่ยนวิธีจ่าย", exact: true });
  await modal.getByText("โอนเงิน (฿) หรือจ่ายสด (฿)", { exact: true }).click();
  await modal.getByRole("button", { name: "สร้างรายการโอน", exact: true }).click();
  const transfer = modal.getByLabel("ยอดโอนเงิน");
  await expect(transfer).toHaveValue("10000");
  const updateBranchTotal = (netCashFlow: number) => page.evaluate((netCashFlow) => {
    Reflect.set(window, "paymentSummaries", [{
      locationId: "81000000-0000-4000-8000-000000000001",
      snapshotStatus: "ready",
      summary: { netCashFlow },
    }]);
    window.dispatchEvent(new Event("payment-summaries"));
  }, netCashFlow);
  await updateBranchTotal(2000);
  await expect(transfer).toHaveValue("8000");
  const submit = modal.getByRole("button", { name: "บันทึก", exact: true });
  await submit.click();
  await expect(modal.getByRole("alert")).toContainText("บันทึกวิธีจ่ายไม่สำเร็จ");
  await updateBranchTotal(4000);
  await expect(modal.getByText("รับ–จ่ายสุทธิของสาขา").locator("..")).toContainText("4,000.00");
  await submit.click();
  const attempts = await page.evaluate(() => Reflect.get(window, "paymentAttempts"));
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toMatchObject({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), transferAmount: "8000" });
  expect(attempts[1]).toEqual(attempts[0]);
});

for (const cashOnly of [false, true]) test(`a removed payment branch blocks submission until another branch is selected, cash=${cashOnly}`, async ({ page }) => {
  await page.route("http://localhost:7777/", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.goto("http://localhost:7777/");
  await page.addScriptTag({ content: bundle });
  const modal = page.getByRole("dialog", { name: "เลือกวิธีจ่าย", exact: true });
  await modal.getByText(cashOnly ? "จ่ายสด กีบ (₭) หรือบาท (฿)" : "โอนเงิน (฿) หรือจ่ายสด (฿)", { exact: true }).click();
  if (cashOnly) await modal.getByRole("button", { name: "จ่ายบาท", exact: true }).click();
  const submit = modal.getByRole("button", { name: "อนุมัติ", exact: true });
  await expect(submit).toBeEnabled();
  await page.evaluate(() => {
    Reflect.set(window, "paymentHidePrimary", true);
    window.dispatchEvent(new Event("payment-rate"));
  });
  await expect(modal.getByRole("option", { name: "สาขา A (สาขาหลัก)", exact: true })).toHaveCount(0);
  await expect(modal.getByLabel("สาขาที่จ่ายส่วนต่าง")).toHaveValue("");
  await expect(modal.getByRole("status")).toContainText("กรุณาเลือกสาขาใหม่");
  await expect.soft(submit).toBeDisabled({ timeout: 1200 });
  await modal.locator("form").dispatchEvent("submit");
  expect.soft(await page.evaluate(() => Reflect.get(window, "paymentAttempts"))).toBeUndefined();
  await modal.getByLabel("สาขาที่จ่ายส่วนต่าง").selectOption("81000000-0000-4000-8000-000000000002");
  if (cashOnly) await modal.getByRole("button", { name: "จ่ายบาท", exact: true }).click();
  await expect(submit).toBeEnabled();
  await submit.click();
  expect(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toMatchObject({
    expenseLocationId: "81000000-0000-4000-8000-000000000002", transferAmount: "0",
  });
  await modal.getByText("จ่ายนอกระบบ", { exact: true }).click();
  await submit.click();
  expect(await page.evaluate(() => Reflect.get(window, "savedPayment"))).toMatchObject({
    channel: "outside_system", expenseLocationId: null,
  });
});
