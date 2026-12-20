import { expect, test } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

const args=["exec","-i","supabase_db_lanflow-queue-1217-local","psql","-X","-q","-At","-v","ON_ERROR_STOP=1","-U","supabase_admin","-d","postgres"];
const sql=(input:string)=>execFileSync("docker",args,{input,encoding:"utf8"}).trim();
const run=promisify(execFile);
const branch="cf200000-0000-4000-8000-000000000201",actor="cf200000-0000-4000-8000-000000000202";
test("identical rounded-purchase commands replay once across concurrent sessions",async()=>{
  test.setTimeout(30000);
  sql(`insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated') on conflict do nothing;
    insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values('${actor}','0899202202','Kip concurrent','admin',true,true) on conflict do nothing;
    insert into public.locations(id,name,code,show_kip_ui,kip_exchange_rate,kip_ui_revision) values('${branch}','Kip concurrent','KRCC',true,600.25,1) on conflict do nothing;
    insert into private.kip_rate_history(location_id,revision,rate) values('${branch}',1,600.25) on conflict do nothing;
    update public.rubber_bill_approval_settings set central_price=50,configured_price=50,ungrouped_price_allowance=0,non_current_date_requires_approval=false where product_type='rubber';`);
  const id=`kip-race-${crypto.randomUUID()}`;
  const payload={operation:"create",formulaVersion:2,expectedRevisionNo:0,clientTempId:id,idempotencyKey:`create:${id}`,locationId:branch,
    billDate:new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Bangkok"}),localBillNo:id,recordStatus:"active",customerName:id,billType:"บิลเครื่องชั่งเล็ก",
    deductWeight:0,weight:123.45,netWeight:123.45,rubberValue:4999,netRubberValue:4999,averagePrice:40.49,netTotal:4999,
    deductionTotal:0,payableBeforeRounding:4999,acidPackCount:0,createdByUserId:actor,createdByName:"Kip operator",createdByPhone:"0899202102",
    clientRecordedAt:new Date().toISOString(),clientCreatedAt:new Date().toISOString(),
    currencyPayment:{kind:"bill",mode:"kip",baht:0,kip:3000000,rate:600.25,rateRevision:1,kipBeforeRounding:3000649.75,roundingDifference:-649.75,kipRoundingStep:5000},
    items:[{itemType:"weigh",title:"one",inWeight:123.45,outWeight:0,netWeight:123.45,unitPrice:40.5,totalAmount:4999,sequenceNo:1}]};
  const statement=`select set_config('request.jwt.claim.sub','${actor}',false);select public.sync_rubber_bill('${JSON.stringify(payload)}'::jsonb);`;
  const responses=await Promise.all([run("docker",[...args,"-c",statement]),run("docker",[...args,"-c",statement])]);
  expect(responses.map(r=>JSON.parse(r.stdout.trim().split("\n").at(-1)!)).map(r=>r.status)).toEqual(["synced","synced"]);
  expect(sql(`select count(*)||'|'||max(revision_no)||'|'||sum((currency_payment->>'kip')::numeric) from public.rubber_bills where client_temp_id='${id}'`)).toBe("1|1|3000000");
});
