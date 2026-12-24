import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import { chromium } from "playwright";
const records = [];
const ids = new Map();
function bundle(file) {
  file = path.resolve(file);
  if (ids.has(file)) return ids.get(file);
  const id = records.length; ids.set(file, id); records.push(null);
  const source = fs.readFileSync(file, "utf8");
  const code = /\.tsx?$/.test(file) ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText : source;
  const localRequire = createRequire(file), deps = {};
  for (const match of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
    const name = match[1];
    if (name === "@/lib/auth-fetch" || name === "@tanstack/react-query") {
      deps[name] = records.length;
      records.push([name === "@/lib/auth-fetch" ? "exports.authFetch=async(url,init={})=>{if(init.method==='PUT'){const input=JSON.parse(init.body); if(window.conflict){window.spacing={spacingMm:30,revision:window.spacing.revision+1};window.conflict=false;return {ok:false,status:409,json:async()=>({error:'conflict'})};}window.spacing={spacingMm:input.spacingMm,revision:input.revision+1};}return {ok:true,status:200,json:async()=>({settings:window.spacing})};};" : "exports.useQueryClient=()=>({invalidateQueries:async()=>{}});", {}]);
      continue;
    }
    let resolved;
    if (name.startsWith("@/") || name.startsWith(".")) {
      const base = name.startsWith("@/") ? path.resolve("src", name.slice(2)) : path.resolve(path.dirname(file), name);
      resolved = [base, base+".ts", base+".tsx", base+".js"].find(p=>fs.existsSync(p) && fs.statSync(p).isFile());
    } else resolved = localRequire.resolve(name);
    if (!resolved) throw new Error(name);
    deps[name] = bundle(resolved);
  }
  records[id] = [code,deps];
  return id;
}
const admin = bundle("src/components/admin/ReceiptSpacingSettings.tsx");
const react = bundle(createRequire(import.meta.url).resolve("react"));
const dom = bundle(createRequire(import.meta.url).resolve("react-dom/client"));
const display = bundle("src/components/rubber-bills/bill-display.ts");
const printer = bundle("src/lib/rubber-bills/print-receipt.ts");
const products = bundle("src/lib/purchase-product.ts");
const loader = "var process={env:{NODE_ENV:'production'}};var global=globalThis;var cache={};var modules={" + records.map(([code,deps],i)=>i+":[function(require,module,exports){"+code+"},"+JSON.stringify(deps)+"]").join(",")+"};function req(id){if(cache[id])return cache[id].exports;var module=cache[id]={exports:{}};var pair=modules[id];pair[0](name=>req(pair[1][name]),module,module.exports);return module.exports;}";
const { execFileSync } = await import("node:child_process");
const css = execFileSync("node", ["node_modules/tailwindcss/lib/cli.js","-i","src/app/globals.css","--content","src/components/admin/ReceiptSpacingSettings.tsx,src/components/shared/ModalShell.tsx"], {maxBuffer:8e6}).toString();
fs.mkdirSync("output/receipt-spacing", {recursive:true});
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("http://spacing.test/**", r => r.fulfill({body:"<div id='root'></div>",contentType:"text/html"}));
  for (const width of [320,736]) {
    await page.setViewportSize({width,height:850});
    await page.goto("http://spacing.test/");
    await page.evaluate(()=>localStorage.clear());
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:loader+`;window.spacing={spacingMm:40,revision:0};req(${dom}).createRoot(document.getElementById('root')).render(req(${react}).createElement(req(${admin}).ReceiptSpacingSettings,{owner:'spacing-test'}));`});
    await page.getByRole("button",{name:"ปรับความห่าง",exact:true}).click();
    const mm = page.getByLabel("ระยะห่างถึงข้อความขอบคุณ");
    await mm.waitFor();
    await mm.fill("9");
    if (!await page.getByRole("button",{name:"บันทึกทุกสาขา",exact:true}).isDisabled()) throw new Error("Invalid value enabled save");
    await page.getByRole("slider").fill("20");
    if (await mm.inputValue() !== "20") throw new Error("Slider not synchronized");
    await mm.fill("10"); await page.getByRole("button",{name:"เพิ่ม 1 มิลลิเมตร",exact:true}).click();
    if (await mm.inputValue() !== "11") throw new Error("Increment failed");
    await mm.fill("50"); if (!await page.getByRole("button",{name:"เพิ่ม 1 มิลลิเมตร",exact:true}).isDisabled()) throw new Error("Maximum failed");
    await page.screenshot({path:`output/receipt-spacing/modal-${width}.png`,fullPage:true});
    if (await page.locator("dialog").evaluate(el=>el.scrollWidth>innerWidth)) throw new Error("Modal overflow");
    await page.getByRole("button",{name:"ยกเลิก",exact:true}).click();
    await page.getByRole("button",{name:"ปรับความห่าง",exact:true}).click(); await mm.waitFor();
    if (await mm.inputValue() !== "40") throw new Error("Cancel changed saved setting");
    await page.evaluate(()=>{window.conflict=true});
    await mm.fill("20"); await page.getByRole("button",{name:"บันทึกทุกสาขา",exact:true}).click();
    await page.getByText("ค่าตั้งเปลี่ยนแล้ว กรุณาตรวจสอบก่อนบันทึกอีกครั้ง",{exact:true}).waitFor();
    if (await mm.inputValue() !== "30") throw new Error("Conflict not reconciled");
    await mm.fill("20"); await page.getByRole("button",{name:"บันทึกทุกสาขา",exact:true}).click();
    await page.getByText("บันทึกระยะห่างทุกสาขาแล้ว",{exact:true}).waitFor();
    await page.getByRole("button",{name:"ปรับความห่าง",exact:true}).click(); await mm.waitFor();
    if (await mm.inputValue() !== "20") throw new Error("Save not retained");
    await page.keyboard.press("Escape");
    if (await page.locator("dialog").count()) throw new Error("Escape failed");
    if (!await page.getByRole("button",{name:"ปรับความห่าง",exact:true}).evaluate(el=>el===document.activeElement)) throw new Error("Focus not restored");
  }
  await page.addScriptTag({content:`window.display=req(${display});window.printer=req(${printer});window.purchaseProducts=req(${products}).PURCHASE_PRODUCTS;`});
  const results = await page.evaluate(async()=>{
    const notice={headline:"",intro:"",documents:"",note:"",deadline:""};
    const normal={kind:"normal",documents:[],sixCuts:false,basePrice:10,rate:1.5,price:11.5,settingsRevision:0,notice};
    const model={receiptKind:"synced",referenceLabel:"เลขที่บิล",referenceNo:"TEST",billDate:"24/12/2569",customerName:"ตัวอย่าง",hasZeroPrice:false,
      weighItems:[{label:"1",inWeight:100,outWeight:0,netWeight:100,price:10,lineTotal:1000}],deductions:[],netTotal:1000,netTotalText:"หนึ่งพันบาท",totalWeight:100,deductWeight:0,netWeight:100,rubberValue:1000,averagePrice:10,deductionTotal:0};
    const results=[];
    for(const variant of [{},{purchaseFsc:normal},{purchaseFsc:{...normal,kind:"fsc",documents:[1,2],sixCuts:true}},
      {productType:"cassava"},{productType:"dried_cassava"},{sourceExportNo:"REX",approvalLabel:"อนุมัติ"}]){
      if (variant.productType && !window.purchaseProducts.includes(variant.productType)) throw new Error("Invalid product type in receipt fixture");
      const sample={...model,...variant};
      let previous=null;
      for(const spacingMm of [10,20,40,50]){
        const html=window.display.renderRubberBillReceiptHtml(sample,{spacingMm});
        if (variant.productType === "dried_cassava" && !html.includes("ใบรับซื้อมันแห้ง")) throw new Error("Dried cassava fixture did not render its product title");
        const file=await window.printer.createReceiptPdfFile(html,"test.pdf");
        const pdf=new TextDecoder("latin1").decode(await file.arrayBuffer());
        const match=pdf.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)/);
        if(!match)throw new Error("PDF page missing");
        const height=Number(match[2])*25.4/72;
        if(previous && Math.abs(height-previous.height-(spacingMm-previous.spacingMm))>0.5)throw new Error("PDF spacing outside tolerance");
        previous={height,spacingMm}; results.push({variant:JSON.stringify(variant),spacingMm,height});
      }
    }
    return results;
  });
  if (errors.length) throw new Error(errors.join("\n"));
  fs.writeFileSync("output/receipt-spacing/verification.json",JSON.stringify(results,null,2));
  console.log("UI 320/736px passed, conflict/cancel/save/focus passed; 24 production PDFs measured within 0.5mm.");
} finally { await browser.close(); }
