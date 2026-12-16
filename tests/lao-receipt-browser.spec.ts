import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { receiptBrowserCode } from "./helpers/receipt-browser-code";
import { laoBillModel, laoReceiptDocuments } from "./lao-receipt.fixture";
import { renderRubberBillReceiptHtml } from "../src/components/rubber-bills/bill-display";
import { billPayment } from "../src/lib/currency/payment";

const code = receiptBrowserCode("createLaoPdf");

test("creates the six Lao documents and a Thai FSC attachment through the actual renderer", async ({ page }) => {
  await page.route("http://receipt.test/**", route => {
    const pathname = new URL(route.request().url()).pathname;
    return route.fulfill(pathname === "/" ? {contentType:"text/html",body:"<!doctype html><body></body>"}
      : {contentType:"font/ttf",body:readFileSync(`public${pathname}`)});
  });
  await page.goto("http://receipt.test/");
  await page.addScriptTag({content:code});
  mkdirSync("output/pdf/lao-production", {recursive:true});
  const documents = [...laoReceiptDocuments(), {
    name: "rubber-long-large",
    html: renderRubberBillReceiptHtml({ ...laoBillModel, referenceNo: "R".repeat(80), customerName: "ລູກຄ້າ".repeat(16),
      currencyPayment: billPayment("mixed", 999999999, 4000, 600) }, {language:"lo"}),
  }];
  for (const document of documents) {
    const result = await page.evaluate(async ({html,name}) => {
      let markup = "", overflow: string[] = [];
      const original = CanvasRenderingContext2D.prototype.drawImage;
      Reflect.set(CanvasRenderingContext2D.prototype,"drawImage",function(this: CanvasRenderingContext2D,...args: unknown[]) {
        const doc = documentQuery();
        if(doc) {
          markup = doc.documentElement.outerHTML;
          overflow = Array.from(doc.querySelectorAll("td,th,.row,.rate,.extra")).filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.textContent??"");
        }
        return Reflect.apply(original,this,args);
      });
      function documentQuery(){return window.document.querySelector("iframe")?.contentDocument;}
      try {
        const file = await Reflect.get(window,"createLaoPdf")(html,`${name}.pdf`) as File;
        return { bytes:Array.from(new Uint8Array(await file.arrayBuffer())), markup, overflow };
      } finally {Reflect.set(CanvasRenderingContext2D.prototype,"drawImage",original);}
    }, document);
    expect(result.overflow, document.name).toEqual([]);
    expect(result.markup).toContain("data:font/ttf;base64,");
    expect(result.bytes.length).toBeGreaterThan(3000);
    writeFileSync(`output/pdf/lao-production/${document.name}.pdf`,Buffer.from(result.bytes));
    writeFileSync(`output/pdf/lao-production/${document.name}.html`,result.markup);
  }
});
