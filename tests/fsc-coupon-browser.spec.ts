import { expect, test } from "@playwright/test";
import { renderRubberBillReceiptHtml, type RubberBillReceiptModel } from "../src/components/rubber-bills/bill-display";
import { renderFscCoupon } from "../src/lib/rubber-bills/fsc-coupon";
import { readFileSync } from "node:fs";
import ts from "typescript";

const model: RubberBillReceiptModel = { receiptKind: "synced", referenceLabel: "เลขที่บิล", referenceNo: "BILL-456", billDate: "2026-12-15", customerName: "ตัวอย่าง", approvalLabel: "ไม่ต้องอนุมัติ", hasZeroPrice: false, weighItems: [], deductions: [], totalWeight: 1000, deductWeight: 0, netWeight: 1000, rubberValue: 20000, averagePrice: 20, deductionTotal: 0, netTotal: 20000, netTotalText: "สองหมื่นบาทถ้วน" };
test("the production browser PDF renderer accepts the embedded monochrome QR for all products", async ({ page }) => {
  const code = ts.transpileModule(readFileSync("src/lib/rubber-bills/print-receipt.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const productType of ["cassava", "dried_cassava"] as const) {
    const html = renderRubberBillReceiptHtml({ ...model, productType }, { fscCouponHtml: renderFscCoupon(model) });
    await page.setContent(html);
    expect(await page.locator(".line-qr").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 540)).toBe(true);
    expect(await page.locator(".coupon").count()).toBe(2);
    expect(await page.locator(".coupons").evaluate(el => el.getBoundingClientRect().right <= document.body.getBoundingClientRect().right + 1)).toBe(true);
    await page.addScriptTag({ content: `var exports={};${code};window.fscPdf = exports.createReceiptPdfFile;` });
    const result = await page.evaluate(async html => {
      const create = Reflect.get(window, "fscPdf") as (html: string, name: string) => Promise<File>;
      const file = await create(html, "coupon.pdf");
      return { type: file.type, size: file.size, header: new TextDecoder().decode((await file.arrayBuffer()).slice(0, 8)) };
    }, html);
    expect(result.type).toBe("application/pdf"); expect(result.size).toBeGreaterThan(10000); expect(result.header).toBe("%PDF-1.4");
  }
});
test("coupon fields stay inside 80mm paper for long references and accepted large amounts", async ({ page }) => {
  for (const patch of [{ referenceNo: "BILL-456", netWeight: 1000 }, { referenceNo: "R".repeat(80), netWeight: 1000 }, { referenceNo: "BILL-456", netWeight: 1e9 }, { referenceNo: "BILL-456", netWeight: 999999999.99 }]) {
    const bill = { ...model, productType: "cassava" as const, ...patch };
    await page.setContent(renderRubberBillReceiptHtml(bill, { fscCouponHtml: renderFscCoupon(bill) }));
    const overflow = await page.locator(".rate,.extra").evaluateAll(elements => elements.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => ({ field: el.className, content: el.scrollWidth, width: el.clientWidth })));
    expect.soft(overflow, JSON.stringify(patch)).toEqual([]);
  }
});
