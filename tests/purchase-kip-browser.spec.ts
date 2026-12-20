import { test, expect, type Browser, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createBrowserClient } from "@supabase/ssr";
import { selectAppLocation, confirmCurrentBranchIfRequired } from "./helpers/select-app-location";
import { waitForBillIssuer } from "./helpers/wait-bill-issuer";
import { installThresholdAlertHandler } from "./helpers/dismiss-threshold-alert";

const settings = JSON.parse(readFileSync(join(tmpdir(), "lanflow-kip-browser-status.json"), "utf8"));
if (settings.API_URL !== "http://127.0.0.1:57461") throw new Error("Disposable stack required");
const user="cf200000-0000-4000-8000-000000000102", branch="cf200000-0000-4000-8000-000000000101";
const password="Kip-fixture!2026", phone="+66899202102";
const sql=(input:string)=>execFileSync("docker",["exec","-i","supabase_db_lanflow-queue-1217-local","psql","-X","-q","-At","-v","ON_ERROR_STOP=1","-U","postgres","-d","postgres"],{input,encoding:"utf8"}).trim();
test.beforeAll(async()=>{
  const admin=createClient(settings.API_URL,settings.SERVICE_ROLE_KEY,{auth:{persistSession:false}});
  if(!(await admin.auth.admin.getUserById(user)).data.user){
    const result=await admin.auth.admin.createUser({id:user,phone,password,phone_confirm:true,user_metadata:{name:"Kip operator",lanflow_password_copy_version:user},app_metadata:{lanflow_role:"admin"}});
    if(result.error)throw result.error;
  }
  sql(`insert into public.locations(id,name,code,is_active) values('${branch}','Kip browser','KRUI',true) on conflict do nothing;
    insert into public.profiles(id,phone,name,role,is_active) values('${user}','0899202102','Kip operator','admin',true) on conflict do nothing;
    update public.profiles set is_active=true,can_access_super_admin_features=true,current_password_plaintext='${password}',current_password_auth_version='${user}' where id='${user}';
    insert into public.user_locations(user_id,location_id,is_primary) values('${user}','${branch}',true) on conflict do nothing;
    update public.locations set show_kip_ui=true,kip_exchange_rate=600.25,kip_ui_revision=1,show_rubber_ui=true,show_cassava_ui=true,show_dried_cassava_ui=true,rubber_bill_mode='legacy' where id='${branch}';
    insert into private.kip_rate_history(location_id,revision,rate,actor_id) values('${branch}',1,600.25,'${user}') on conflict do nothing;
    update public.rubber_bill_approval_settings set product_ready=true,central_price=50,configured_price=50,ungrouped_price_allowance=0,non_current_date_requires_approval=false;
    update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;`);
});
async function open(browser:Browser){
  const cookies=new Map<string,string>();
  const client=createBrowserClient(settings.API_URL,settings.ANON_KEY,{isSingleton:false,cookies:{getAll:()=>[],setAll:(rows:Array<{name:string;value:string}>)=>rows.forEach(row=>cookies.set(row.name,row.value))}});
  const login=await client.auth.signInWithPassword({phone,password});if(login.error)throw login.error;
  const context=await browser.newContext({baseURL:"http://127.0.0.1:3307",viewport:{width:1280,height:1000},serviceWorkers:"block",storageState:{cookies:[...cookies].map(([name,value])=>({name,value,domain:"127.0.0.1",path:"/",expires:Date.now()/1000+3600,httpOnly:false,secure:false,sameSite:"Lax" as const})),origins:[]}});
  const page=await context.newPage();await installThresholdAlertHandler(page);await page.goto("/");
  await expect(page.getByRole("button",{name:"รับ-จ่าย",exact:true})).toBeVisible({timeout:45000});
  await selectAppLocation(page,branch);await page.getByRole("button",{name:"รับ-จ่าย",exact:true}).click();await waitForBillIssuer(page,branch);
  return {page,context};
}
async function fill(page:Page,product:string,name:string,price="40.5",weight="123.45",fsc=false){
  await page.getByRole("button",{name:new RegExp(`^บิล${product}(?: มีงานที่จัดการได้ \\d+ รายการ)?$`)}).click();
  await page.getByRole("button",{name:`เพิ่มบิล${product}`,exact:true}).click();await confirmCurrentBranchIfRequired(page);
  if(fsc){
    const choice=page.getByRole("dialog",{name:"เลือกประเภทบิลยาง",exact:true});
    await choice.getByRole("checkbox").nth(0).check();await choice.getByRole("checkbox").nth(1).check();
    await choice.getByRole("button",{name:"เปิดบิล FSC",exact:true}).click();
    await page.getByLabel("เบอร์โทร 10 หลัก").fill("0800000000");await page.getByRole("button",{name:"เปิดบิล FSC",exact:true}).click();
  }
  const form=page.getByRole("dialog");await form.locator('input[name="customerName"]').fill(name);
  const fields=form.locator("table").first().locator("tbody tr").first().locator("input");
  await fields.nth(1).fill(weight);if(!fsc)await fields.nth(4).fill(price);await fields.nth(1).blur();return form;
}
for(const product of ["ยาง","หัวมัน","มันแห้ง"])test(`${product} actual cash rounds before offline save and sync without changing price`,async({browser})=>{
  const {page,context}=await open(browser);const name=`Kip-${product}-${Date.now()}`;
  try{
    await page.evaluate(()=>{Reflect.set(window,"kipPdfSizes",[]);Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});Object.defineProperty(navigator,"share",{configurable:true,value:async(data:ShareData)=>{Reflect.get(window,"kipPdfSizes").push(data.files![0].size);}});});
    const form=await fill(page,product,name);
    await page.route("**/api/lanflow/rubber-bills/command-context?**",route=>route.abort());
    await form.getByRole("button",{name:"บันทึกบิล",exact:true}).click();
    const payment=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
    await payment.getByRole("button",{name:"จ่ายกีบ",exact:true}).click();await expect(payment).toContainText("3,000,000 กีบ");
    await payment.getByRole("button",{name:"ยืนยันจ่าย",exact:true}).click();await expect(payment).toHaveCount(0);
    await expect.poll(()=>page.evaluate(()=>Reflect.get(window,"kipPdfSizes") as number[]),{timeout:45000}).toEqual([expect.any(Number)]);
    expect(await page.evaluate(()=>Reflect.get(window,"kipPdfSizes")[0])).toBeGreaterThan(1000);
    expect(sql(`select count(*) from public.rubber_bills where location_id='${branch}' and customer_name='${name}'`)).toBe("0");
    await page.unroute("**/api/lanflow/rubber-bills/command-context?**");
    await expect.poll(()=>{sql(`select private.process_rubber_queue_batch(20,'${branch}');`);return sql(`select net_total||'|'||average_price||'|'||(currency_payment->>'kip')||'|'||(currency_payment->>'kipRoundingStep') from public.rubber_bills where location_id='${branch}' and customer_name='${name}'`);},{timeout:60000}).toBe("4999.00|40.49|3000000|5000");
    expect(sql(`select i.price from public.rubber_bill_items i join public.rubber_bills b on b.id=i.bill_id where b.location_id='${branch}' and b.customer_name='${name}' and i.item_type='weigh'`)).toBe("40.50000");
    const row=page.getByRole("row").filter({hasText:name});
    await expect(row.getByText("ซิงก์แล้ว",{exact:true})).toBeVisible({timeout:30000});
    await row.getByRole("button",{name:/แชร์ PDF/}).click();
    await expect.poll(()=>page.evaluate(()=>Reflect.get(window,"kipPdfSizes").length),{timeout:30000}).toBe(2);
    await row.getByRole("button",{name:"แก้ไข",exact:true}).click();
    const edit=page.getByRole("dialog");await edit.locator('input[name="customerName"]').fill(`${name}-edited`);
    await edit.getByRole("button",{name:"บันทึกบิล",exact:true}).click();
    const editedPayment=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
    await editedPayment.getByRole("button",{name:"จ่ายกีบ",exact:true}).click();await editedPayment.getByRole("button",{name:"ยืนยันจ่าย",exact:true}).click();
    await expect(editedPayment).toHaveCount(0);
    await expect.poll(()=>{sql(`select private.process_rubber_queue_batch(20,'${branch}');`);return sql(`select customer_name from public.rubber_bills where location_id='${branch}' and customer_name='${name}-edited'`);},{timeout:60000}).toBe(`${name}-edited`);
    const editedRow=page.getByRole("row").filter({hasText:`${name}-edited`});await expect(editedRow.getByText("ซิงก์แล้ว",{exact:true})).toBeVisible({timeout:30000});
    await editedRow.getByRole("button",{name:"การจ่าย",exact:true}).click();
    const correction=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
    await correction.getByRole("button",{name:"จ่ายผสม",exact:true}).click();await correction.getByLabel("ยอดจ่าย (บาท)").fill("1");
    await correction.getByRole("button",{name:"ยืนยันจ่าย",exact:true}).click();await expect(correction).toHaveCount(0);
    await expect.poll(()=>{sql(`select private.process_rubber_queue_batch(20,'${branch}');`);return sql(`select count(*) from public.rubber_bill_approval_requests where location_id='${branch}' and client_temp_id=(select client_temp_id from public.rubber_bills where location_id='${branch}' and customer_name='${name}-edited') and request_status='pending'`);},{timeout:60000}).toBe("1");
    expect(sql(`select currency_payment->>'baht' from public.rubber_bills where location_id='${branch}' and customer_name='${name}-edited'`)).toBe("0");
  }finally{await context.close();}
});
test("small kip-only and mixed amounts display a visible remedy and cannot confirm",async({browser})=>{
  const {page,context}=await open(browser);
  try{
    await page.setViewportSize({width:375,height:812});
    const form=await fill(page,"ยาง",`Kip-zero-${Date.now()}`,"1","1");
    await form.getByRole("button",{name:"บันทึกบิล",exact:true}).click();
    const payment=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
    await payment.getByRole("button",{name:"จ่ายกีบ",exact:true}).click();
    await expect(payment.getByRole("alert")).toContainText("เปลี่ยนวิธีจ่าย");await expect(payment.getByRole("button",{name:"ยืนยันจ่าย",exact:true})).toBeDisabled();
    await payment.getByRole("button",{name:"ย้อนกลับ",exact:true}).click();await payment.getByRole("button",{name:"จ่ายผสม",exact:true}).click();
    await payment.getByLabel("ยอดจ่าย (บาท)").fill("0.5");await expect(payment.getByRole("alert")).toContainText("ลดยอดจ่ายบาท");
    await expect(payment.getByRole("button",{name:"ยืนยันจ่าย",exact:true})).toBeDisabled();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await mkdir("output/kip",{recursive:true});await page.screenshot({path:"output/kip/zero-mobile.png",fullPage:true});
  }finally{await context.close();}
});
test("mixed choices preserve baht and FSC formula prices through confirmation",async({browser})=>{
  sql(`update public.locations set rubber_bill_mode='choice',fsc_rate=1.5 where id='${branch}';`);
  const {page,context}=await open(browser);const name=`Kip-FSC-${Date.now()}`;
  try{
    const form=await fill(page,"ยาง",name,"51.5","100",true);
    await expect(form.locator("table").first().locator("tbody tr").first().locator("input").nth(4)).toHaveValue("51.5");
    await form.getByRole("button",{name:"บันทึกบิล",exact:true}).click();
    const payment=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
    for(const mode of ["ผสม","บาท","กีบ","ผสม"]){
      await payment.getByRole("button",{name:`จ่าย${mode}`,exact:true}).click();
      if(mode==="ผสม")await payment.getByLabel("ยอดจ่าย (บาท)").fill("49");
      if(mode==="ผสม")await expect(payment).toContainText("3,060,000 กีบ");
      await payment.getByRole("button",{name:"ย้อนกลับ",exact:true}).click();
    }
    await payment.getByRole("button",{name:"จ่ายผสม",exact:true}).click();await payment.getByLabel("ยอดจ่าย (บาท)").fill("49");
    await expect(payment).toContainText("3,060,000 กีบ");await payment.getByRole("button",{name:"ยืนยันจ่าย",exact:true}).click();
    await expect(payment).toHaveCount(0);
    await expect.poll(()=>{sql(`select private.process_rubber_queue_batch(20,'${branch}');`);return sql(`select net_total||'|'||(purchase_fsc->>'price')||'|'||(currency_payment->>'baht')||'|'||(currency_payment->>'kip') from public.rubber_bills where location_id='${branch}' and customer_name='${name}'`);},{timeout:60000}).toBe("5150.00|51.5|49|3060000");
  }finally{sql(`update public.locations set rubber_bill_mode='legacy' where id='${branch}';`);await context.close();}
});
