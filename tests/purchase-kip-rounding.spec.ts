import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { billPayment, purchaseBillPayment, isCurrencyPayment, currencyEffects } from "../src/lib/currency/payment";
import { calculateRubberBill } from "../src/lib/rubber-bills/calculations";
import { renderReceiptPayment } from "../src/lib/currency/receipt-payment";

test("purchase cash uses 5000 while existing bill and exchange paths keep 500", () => {
  const money = loadSourceModule<typeof import("../src/lib/currency/payment")>("src/lib/currency/payment.ts", {});
  expect(money.purchaseBillPayment("kip", 4999, 0, 700).kip).toBe(3500000);
  expect(money.billPayment("kip", 4999, 0, 700).kip).toBe(3499500);
  expect(money.exchangePayment("to_kip", 4999, 700).kip).toBe(3499500);
});

for (const [before, expected] of [[2500,5000],[5000,5000],[7499,5000],[7500,10000],[3499300,3500000]]) {
  test(`half-up ${before} gives ${expected} without changing the bill`, () => {
    const p = purchaseBillPayment("kip", before, 0, 1);
    expect(p.kip).toBe(expected); expect(p.kipRoundingStep).toBe(5000);
    expect(p.kipBeforeRounding).toBe(before); expect(p.roundingDifference).toBe(expected-before);
    expect(currencyEffects("expense", before, p).expenseKip).toBe(expected);
    expect(isCurrencyPayment(p)).toBe(true);
  });
}
test("decimal boundaries and mixed payment keep the entered baht and historic rate", () => {
  expect(purchaseBillPayment("mixed",300,49,600)).toMatchObject({baht:49,kip:150000,kipBeforeRounding:150600,roundingDifference:-600});
  expect(() => purchaseBillPayment("mixed",100,90,249.9999)).toThrow("ยอดกีบหลังปัด");
  expect(purchaseBillPayment("mixed",100,90,250).kip).toBe(5000);
  expect(purchaseBillPayment("mixed",100,90,250.0001).kip).toBe(5000);
});
test("invalid and zero rounded amounts cannot be confirmed", () => {
  for (const value of [0,1,2499]) expect(() => purchaseBillPayment("kip",value,0,1)).toThrow("ยอดกีบหลังปัด");
  expect(() => purchaseBillPayment("mixed",100,101,600)).toThrow("ยอดบาทเกิน");
  expect(() => purchaseBillPayment("kip",NaN,0,600)).toThrow();
  expect(() => purchaseBillPayment("kip",100,0,Infinity)).toThrow();
});
test("opening an unchanged old payment preserves its receipt and marker is scoped", () => {
  const initial = {...billPayment("mixed",300,49,600),rateRevision:1};
  expect(purchaseBillPayment("mixed",300,49,600,initial)).toEqual(initial);
  expect(purchaseBillPayment("mixed",300,49,600,initial)).not.toBe(initial);
  expect(purchaseBillPayment("mixed",300,48,600,initial).kipRoundingStep).toBe(5000);
  for (const kind of ["direct","exchange"]) expect(isCurrencyPayment({...initial,kind,kipRoundingStep:5000})).toBe(false);
  expect(isCurrencyPayment({...initial,kipRoundingStep:500})).toBe(false);
  expect(purchaseBillPayment("baht",300,0,600)).toEqual(billPayment("baht",300,0,600));
});
test("reconfirming a draft recalculates inconsistent stored rounding metadata", () => {
  const current = purchaseBillPayment("kip", 4999, 0, 700);
  const draft = { ...current, roundingDifference: 0 };
  expect(purchaseBillPayment("kip", 4999, 0, 700, draft)).toEqual(current);
});
test("FSC row price and source calculation stay unchanged and PDF uses actual cash", () => {
  const input = {weighItems:[{netWeight:123.45,price:40.5}],deductWeight:0};
  const before = JSON.stringify(input), bill = calculateRubberBill(input);
  const p = purchaseBillPayment("kip",bill.netTotal,0,700);
  expect(bill).toMatchObject({netTotal:4999,averagePrice:40.49});
  expect(input.weighItems[0].price).toBe(40.5); expect(JSON.stringify(input)).toBe(before);
  expect(renderReceiptPayment(p,"expense")).toContain("3,500,000");
});
for (const mode of ["kip","mixed"] as const) test(`${mode} zero shows an actionable alert before confirmation`, () => {
  let cursor=0;
  const {PaymentFields}=loadSourceModule<typeof import("../src/components/currency/PaymentFields")>("src/components/currency/PaymentFields.tsx", {
    react:{useState:(value:unknown)=>[cursor++===0?mode:mode==="mixed"&&cursor===2?"9":value,()=>{}]},
  });
  const html=renderToStaticMarkup(createElement(PaymentFields,{purchase:true,direction:"expense",total:10,
    settings:{visible:true,rate:200,revision:1},onBack:()=>{},onConfirm:()=>{}}));
  expect(html).toContain('role="alert"'); expect(html).toContain("เปลี่ยนวิธีจ่าย");
  if(mode==="mixed") expect(html).toContain("ลดยอดจ่ายบาท");
  expect(html).toMatch(/disabled="">ยืนยันจ่าย/);
});
