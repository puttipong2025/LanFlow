import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { buildLaoReceiptUi } from "./helpers/lao-receipt-ui";

let bundle: string;
type Probe = Window & { setLaoKip: (enabled:boolean)=>void; changeLaoScope:(id:string,owner?:string)=>void; shareMode:string; shares:Array<{same:boolean;html:string;size:number}>; pdfHtml:string; firstFile?:File };
test.beforeAll(async () => { test.setTimeout(90_000); bundle = await buildLaoReceiptUi(); });

async function open(page: Page) {
  await page.route("http://127.0.0.1:48321/**", route => {
    const pathname = new URL(route.request().url()).pathname;
    return route.fulfill(pathname === "/" ? {contentType:"text/html",body:'<!doctype html><html><body><div id="root"></div></body></html>'}
      : {contentType:"font/ttf",body:readFileSync(`public${pathname}`)});
  });
  await page.goto("http://127.0.0.1:48321/");
  await page.evaluate(() => {
    const state = window as unknown as Probe; state.shares=[]; state.shareMode="shared";
    const original = CanvasRenderingContext2D.prototype.drawImage;
    Reflect.set(CanvasRenderingContext2D.prototype,"drawImage",function(this:CanvasRenderingContext2D,...args:unknown[]){
      state.pdfHtml=document.querySelector("iframe")?.contentDocument?.documentElement.outerHTML??"";
      return Reflect.apply(original,this,args);
    });
    Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
    Object.defineProperty(navigator,"share",{configurable:true,value:async(data:ShareData)=>{
      const file=data.files![0];state.firstFile??=file;
      state.shares.push({same:file===state.firstFile,html:state.pdfHtml,size:file.size});
      if(state.shareMode==="cancel")throw new DOMException("cancel","AbortError");
    }});
  });
  await page.addScriptTag({content:bundle});
  await expect(page.getByRole("button",{name:"เปิดบิล",exact:true})).toBeVisible();
}
const shares = (page:Page) => page.evaluate(()=>(window as unknown as Probe).shares);

test("receipt retry keeps the same file while a newly generated old bill uses fresh branch settings", async ({ page }) => {
  await open(page); await page.evaluate(()=>(window as unknown as Probe).setLaoKip(true));
  await page.getByRole("button",{name:"เปิดบิล",exact:true}).click();
  await page.evaluate(()=>(window as unknown as Probe).shareMode="cancel");
  await page.getByRole("button",{name:"สร้างบิล PDF",exact:true}).click();
  await expect(page.getByRole("button",{name:"แชร์ไฟล์เดิม"})).toBeVisible();
  expect((await shares(page))[0].html).toContain('lang="lo"');
  await page.evaluate(()=>{const p=window as unknown as Probe;p.setLaoKip(false);p.shareMode="shared";});
  await page.getByRole("button",{name:"แชร์ไฟล์เดิม"}).click();
  await expect.poll(async()=>(await shares(page)).length).toBe(2);
  expect((await shares(page))[1].same).toBe(true);
  await page.getByRole("button",{name:"สร้างบิล PDF",exact:true}).click();
  await expect.poll(async()=>(await shares(page)).length).toBe(3);
  expect((await shares(page))[2].html).toContain('lang="th"');
  expect((await shares(page))[2].same).toBe(false);
});

test("appointment screen stays Thai and cancellation reuses its number with a Lao PDF", async ({ page }) => {
  await open(page); await page.clock.setFixedTime(new Date("2026-12-16T16:30:00Z"));
  await page.evaluate(()=>(window as unknown as Probe).setLaoKip(true));
  await page.getByRole("button",{name:"เปิดบัตรนัด",exact:true}).click();
  await page.getByRole("button",{name:"เลือกเวลารอ 60 นาที",exact:true}).click();
  await page.getByPlaceholder("กรอกชื่อถ้าต้องการ").fill("ลูกค้า กีบ");
  await expect(page.getByText("17/12/2569",{exact:true})).toBeVisible();
  await page.evaluate(()=>(window as unknown as Probe).shareMode="cancel");
  await page.getByRole("button",{name:"แชร์ PDF",exact:true}).click();
  await expect(page.getByPlaceholder("กรอกชื่อถ้าต้องการ")).toBeFocused();
  const first=(await shares(page))[0];expect(first.html).toContain("17/12/2026");expect(first.html).toContain("ลูกค้า กีบ");
  expect(first.html).toContain('class="queue-number">1<');
  await page.evaluate(()=>(window as unknown as Probe).shareMode="shared");
  await page.getByRole("button",{name:"แชร์ PDF",exact:true}).click();
  await expect.poll(async()=>(await shares(page)).length).toBe(2);
  expect((await shares(page))[1].html).toContain('class="queue-number">1<');
});

test("daily and custom queues use latest cached language without changing UI copy", async ({ page }) => {
  await open(page);
  await page.getByRole("button",{name:"เปิดคิว",exact:true}).click();
  await page.locator('input[type="time"]').fill("14:00");
  await page.getByRole("button",{name:"เริ่มคิววันนี้",exact:true}).click();
  await page.getByRole("textbox",{name:"ชื่อลูกค้าสำหรับบัตรคิว"}).fill("วันที่ บาท ลูกค้า");
  await page.getByRole("button",{name:"เพิ่มเข้าคิว",exact:true}).click();
  await page.evaluate(()=>(window as unknown as Probe).setLaoKip(true));
  await page.getByRole("button",{name:"แชร์ PDF บัตรคิว 1",exact:true}).click();
  await expect.poll(async()=>(await shares(page)).length).toBe(1);
  expect((await shares(page))[0].html).toContain("ບັດຄິວ");expect((await shares(page))[0].html).toContain("วันที่ บาท ลูกค้า");
  await page.getByRole("button",{name:"ปิด",exact:true}).click();
  await page.getByRole("button",{name:"เปิดคิวกำหนดเอง",exact:true}).click();
  await page.getByRole("textbox",{name:"เลขลำดับคิว"}).fill("9999");
  await page.getByRole("button",{name:"แชร์ PDF บัตรคิว",exact:true}).click();
  await expect.poll(async()=>(await shares(page)).length).toBe(2);
  expect((await shares(page))[1].html).toContain('lang="lo"');
});

test("changing branch unmounts an in-flight custom ticket before handoff", async ({ page }) => {
  await open(page); await page.evaluate(()=>(window as unknown as Probe).setLaoKip(true));
  let release!:()=>void;const gate=new Promise<void>(r=>release=r);let requested=false;
  await page.route("**/fonts/NotoSansLao.ttf",async route=>{requested=true;await gate;await route.fulfill({contentType:"font/ttf",body:readFileSync("public/fonts/NotoSansLao.ttf")});});
  await page.getByRole("button",{name:"เปิดคิวกำหนดเอง",exact:true}).click();
  await page.getByRole("textbox",{name:"เลขลำดับคิว"}).fill("7");
  await page.getByRole("button",{name:"แชร์ PDF บัตรคิว",exact:true}).click();
  await expect.poll(()=>requested).toBe(true);
  await page.evaluate(()=>(window as unknown as Probe).changeLaoScope("two"));release();
  await expect(page.getByRole("textbox",{name:"เลขลำดับคิว"})).toHaveValue("");
  expect(await shares(page)).toHaveLength(0);
  await page.getByRole("textbox",{name:"เลขลำดับคิว"}).fill("8");
  await page.getByRole("button",{name:"แชร์ PDF บัตรคิว",exact:true}).click();
  await expect.poll(async()=>(await shares(page)).length).toBe(1);
  expect((await shares(page))[0].html).toContain('lang="th"');
});
