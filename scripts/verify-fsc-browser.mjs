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
      records.push([name === "@/lib/auth-fetch" ? "exports.authFetch=async()=>({ok:true,json:async()=>({settings:window.fscSettings})});" : "exports.useQueryClient=()=>({invalidateQueries:async()=>{}});", {}]);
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
const component=bundle("src/components/rubber-bills/FscBillChoice.tsx"), react=bundle(createRequire(import.meta.url).resolve("react")), dom=bundle(createRequire(import.meta.url).resolve("react-dom/client"));
const display=bundle("src/components/rubber-bills/bill-display.ts"), printer=bundle("src/lib/rubber-bills/print-receipt.ts");
const admin=bundle("src/components/admin/BranchFscCouponSettings.tsx");
const loader="var process={env:{NODE_ENV:'production'}};var global=globalThis;var cache={};var modules={"+records.map(([code,deps],i)=>i+":[function(require,module,exports){"+code+"},"+JSON.stringify(deps)+"]").join(",")+"};function req(id){if(cache[id])return cache[id].exports;var module=cache[id]={exports:{}};var pair=modules[id];pair[0](name=>req(pair[1][name]),module,module.exports);return module.exports;}";
const tailwind = (await import("node:child_process")).execFileSync("node",["node_modules/tailwindcss/lib/cli.js","-i","src/app/globals.css","--content","src/components/rubber-bills/FscBillChoice.tsx,src/components/shared/ModalShell.tsx,src/components/admin/BranchFscCouponSettings.tsx"],{maxBuffer:8e6}).toString();
fs.mkdirSync("output/fsc-verification",{recursive:true});
const browser=await chromium.launch();
const page=await browser.newPage();
await page.route("**/fsc/documents.jpg",r=>r.fulfill({path:"public/fsc/documents.jpg",contentType:"image/jpeg"}));
const results=[];
for (const width of [600,601,640,800]) {
 await page.setViewportSize({width,height:1024});
 await page.setContent('<base href="http://fsc.local/"><style>'+tailwind+'</style><div id="root"></div>');
 await page.addScriptTag({content:loader+";window.choice=undefined;window.closedCount=0;window.retryCount=0;var phoneRoot=req("+dom+").createRoot(document.getElementById('root'));window.renderPhoneChoice=(ready,policyError=false)=>phoneRoot.render(req("+react+").createElement(req("+component+").FscBillChoice,{editing:true,price:21.5,branch:'สาขาตัวอย่าง',ready,policyError,onRetry:()=>window.retryCount++,onClose:()=>window.closedCount++,onChoose:(fsc,documents,contactPhone)=>window.choice={fsc,documents,contactPhone}}));window.renderPhoneChoice(true);"});
 await page.getByRole("button",{name:"เปิดบิล FSC",exact:true}).waitFor();
 await page.evaluate(async()=>{const img=new Image();img.src="/fsc/documents.jpg";await img.decode();});
 const open=page.getByRole("button",{name:"เปิดบิล FSC",exact:true});
 if(!await open.isDisabled())throw new Error("0 documents enabled");
 await page.getByRole("checkbox",{name:"สิทธิ์ที่ดิน"}).check();
 if(!await open.isDisabled())throw new Error("1 document enabled");
 await page.getByRole("checkbox",{name:"พิกัดแปลง"}).check();
 if(!await open.isEnabled())throw new Error("2 documents disabled");
 await page.getByRole("checkbox",{name:"สิทธิ์ที่ดิน"}).uncheck();
 if(!await open.isDisabled())throw new Error("removing the second document kept FSC enabled");
 await page.getByRole("checkbox",{name:"สิทธิ์ที่ดิน"}).check();
 await page.getByRole("checkbox",{name:"บัตรประชาชน+เบอร์โทร"}).check();
 await page.getByRole("checkbox",{name:"สมุดเกษตรกร"}).check();
 if(!await open.isEnabled())throw new Error("4 documents disabled");
 await page.getByRole("checkbox",{name:"บัตรประชาชน+เบอร์โทร"}).uncheck();
 await page.getByRole("checkbox",{name:"สมุดเกษตรกร"}).uncheck();
 await page.screenshot({path:"output/fsc-verification/choice-"+width+".png"});
 const overflow=await page.locator("label span.whitespace-nowrap").evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.textContent));
 if(overflow.length)throw new Error("document text overflow at "+width);
 results.push({width,overflow});
 await open.click();
 const phone=page.getByRole('textbox',{name:'เบอร์โทร 10 หลัก'});
 await phone.waitFor();
 if(await page.evaluate(()=>Boolean(window.choice)))throw new Error('opened without phone');
 for(const invalid of ['', '080000000', '08000000000', '080000000a', ' 0800000000']){
   await phone.fill(invalid);
   if(!await open.isDisabled())throw new Error('invalid phone enabled '+JSON.stringify({invalid,actual:await phone.inputValue()}));
 }
 await phone.fill('0800000000');
 await page.evaluate(()=>window.renderPhoneChoice(false));
 await page.getByText('กำลังรอราคาพร้อม',{exact:true}).waitFor();
 if(!await open.isDisabled())throw new Error('policy loading enabled phone submit');
 await phone.press('Enter');
 if(await page.evaluate(()=>Boolean(window.choice)))throw new Error('Enter bypassed policy');
 await page.evaluate(()=>window.renderPhoneChoice(true,true));
 await page.getByRole('alert').waitFor();
 if(!await open.isDisabled())throw new Error('policy error enabled phone submit');
 await page.getByRole('button',{name:'ลองอีกครั้ง',exact:true}).click();
 if(await page.evaluate(()=>window.retryCount)!==1)throw new Error('retry not forwarded');
 await page.evaluate(()=>window.renderPhoneChoice(true));
 await page.getByRole('alert').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'ย้อนกลับ',exact:true}).click();
 if(!await page.getByRole('checkbox',{name:'สิทธิ์ที่ดิน'}).isChecked())throw new Error('lost documents');
 await open.click();
 if(await phone.inputValue()!=='0800000000')throw new Error('lost phone');
 await page.screenshot({path:'output/fsc-verification/phone-'+width+'.png'});
 await phone.press('Enter');
 const choice=await page.evaluate(()=>window.choice);
 if(JSON.stringify(choice)!==JSON.stringify({fsc:true,documents:[3,4],contactPhone:'0800000000'}))throw new Error("wrong selection");
 await page.keyboard.press('Tab');
 if(!await page.evaluate(()=>Boolean(document.activeElement?.closest('dialog'))))throw new Error('focus escaped phone modal');
 await page.keyboard.press('Escape');
 if(await page.evaluate(()=>window.closedCount)!==1)throw new Error('Escape did not close phone modal');
}
fs.writeFileSync("output/fsc-verification/browser.json",JSON.stringify(results,null,2));
await page.setViewportSize({width:600,height:1024});
await page.setContent('<style>'+tailwind+'</style><div id="root"></div>');
await page.addScriptTag({content:loader+`;window.fscSettings={enabled:false,revision:1,mode:'normal',rate:1.5};req(${dom}).createRoot(document.getElementById('root')).render(req(${react}).createElement(req(${admin}).BranchFscCouponSettings,{owner:'owner',location:{id:'branch',name:'สาขาตัวอย่าง',fscSettings:window.fscSettings}}));`});
await page.getByRole('button',{name:/รูปแบบบิลยาง/}).click();
await page.getByRole('radio',{name:'ข้อความเอง',exact:true}).check();
await page.getByLabel('ข้อความในกรอบ',{exact:true}).fill('สมัครสมาชิก FSC\nติดต่อสาขาเพื่อรับสิทธิ์');
await page.screenshot({path:'output/fsc-verification/promotion-settings.png',fullPage:true});
await page.getByRole('radio',{name:'บิลเดิม',exact:true}).check();
if(await page.getByRole('textbox').count())throw new Error('legacy did not fold settings');
await page.getByRole('radio',{name:'non FSC',exact:true}).check();
if(await page.getByLabel('ข้อความในกรอบ').inputValue()!=='สมัครสมาชิก FSC\nติดต่อสาขาเพื่อรับสิทธิ์')throw new Error('fold lost text');
await page.getByRole('radio',{name:'ไม่แสดงกรอบ',exact:true}).check();
if(await page.getByLabel('ข้อความในกรอบ',{exact:true}).count())throw new Error('hidden kept static text editor');
await page.addScriptTag({content:loader+";window.display=req("+display+");window.printer=req("+printer+");"});
for(const variant of ["normal","text","hidden","fsc"]){
 const kind=variant==='fsc'?'fsc':'normal';
 const html=await page.evaluate(({kind,variant})=>{
  const price=kind==="fsc"?21.5:20;
  const notice={headline:"สมัครสมาชิกโครงการ\nยางมาตรฐาน FSC",intro:"เตรียมเอกสาร สมัครสมาชิก FSC",documents:"1. สำเนาบัตรประชาชน\n2. สำเนาสมุดเกษตรกร (1 อย่าง)\nสมุดเขียว / สมุดเหลือง\n3. สำเนาเอกสารสิทธิ์ที่ดิน (1 อย่าง)\nโฉนด / น.ส.3 / ส.ป.ก. / ภ.บ.ท.5\n4. พิกัด X, Y ของแปลงสวนยาง\n5. รูปถ่ายแปลงสวนยาง",note:"ลูกค้าใหม่ยื่นข้อ 1–2 เพื่อสมัครได้",deadline:"หมดเขต 20 ธันวาคม 2569"};
  const bill={id:"local",clientTempId:"local",localBillNo:"DEMO-001",billDate:"2026-12-17",syncStatus:"pending",customerName:"ลูกค้าตัวอย่าง",weighItems:[{id:"w",label:"ชั่ง1",inWeight:1000,outWeight:0,netWeight:1000,price}],deductWeight:0,acidItems:[],debtItems:[],purchaseFsc:{kind,documents:kind==="fsc"?[1,2]:[],sixCuts:kind==="fsc",basePrice:20,rate:1.5,price:21.5,settingsRevision:1,notice}};
  if(variant==='text'||variant==='hidden')notice.promotion={mode:variant,text:'สมัครสมาชิก FSC\nติดต่อสาขาเพื่อรับสิทธิ์'};
  return window.display.renderRubberBillReceiptHtml(window.display.buildRubberBillReceiptModel(bill));
 },{kind,variant});
 fs.writeFileSync("output/fsc-verification/receipt-"+variant+".html",html);
 const bytes=await page.evaluate(async html=>Array.from(new Uint8Array(await (await window.printer.createReceiptPdfFile(html,"receipt.pdf")).arrayBuffer())),html);
 fs.writeFileSync("output/fsc-verification/receipt-"+variant+".pdf",Buffer.from(bytes));
 await page.setContent(html);
 await page.screenshot({path:"output/fsc-verification/receipt-"+variant+".png",fullPage:true});
}
await browser.close();
console.log(results);
