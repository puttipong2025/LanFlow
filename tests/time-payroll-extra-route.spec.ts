import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "2b310000-0000-4000-8000-000000000001";
const version = "a".repeat(32);
const input = { user_id: id, operation: "create", amount: 400, requestId: id, payment: null, version };

function admin(system: boolean, payroll: boolean, receipt?: unknown) {
  const calls: Array<{name: string; args: Record<string, unknown>}> = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", { "@/lib/server/auth": {
      requireAuth: async () => ({ ok: true, auth: { canManageTimePayroll: payroll, canAccessSystemManager: system }, supabase: {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({name,args});
          if (receipt !== undefined) return {data:receipt,error:null};
          if (name.includes("wage_recalculation")) {
            return {data:{profileId:id,oldWage:300,newWage:args.p_daily_wage,oldMonthly:false,newMonthly:args.p_monthly,
              digest:version.repeat(2),throughMonth:"2026-10",months:[],totals:{oldDeduction:0,newDeduction:0,delta:0,restoredAmount:0,additionalDeduction:0},
              noOp:false,committed:name.startsWith("commit")},error:null};
          }
          const data = args.p_input as typeof input;
          if (data?.amount === 601) return {error:{message:"PAYMENT_REQUEST_CHANGED"}};
          if (data?.amount === 600) return {error:{message:"EXTRA_STALE"}};
          return { data: {id, status:"approved", net:data?.payment ? 100 : 0, deducted:400}, error:null };
        },
      } }),
    } },
  );
  return {calls,post:(action:string,payload:object)=>route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/admin",{
    method:"POST",body:JSON.stringify({action,payload}),
  }))};
}

for(const payroll of [false,true]) test(`no system role, payroll=${payroll} cannot manage extras or wages`,async()=>{
  const {calls,post}=admin(false,payroll);
  for(const action of ["UPDATE_WAGE","PREVIEW_WAGE_RECALCULATION","COMMIT_WAGE_RECALCULATION"]) {
    expect((await post(action,{user_id:id,daily_wage:"200",monthly:true})).status).toBe(403);
  }
  for(const operation of ["list","create","preview_delete","delete"]) {
    expect((await post("EXTRA_PAY",{...input,operation})).status).toBe(403);
  }
  expect(calls).toHaveLength(0);
});

test("system manager forwards wage basis and validates zero and positive extra receipts",async()=>{
  const {calls,post}=admin(true,true);
  for(const action of ["PREVIEW_WAGE_RECALCULATION","COMMIT_WAGE_RECALCULATION"]) {
    expect((await post(action,{user_id:id,daily_wage:"10000",monthly:true,expected_digest:version.repeat(2)})).status).toBe(200);
    expect(calls.at(-1)?.args).toMatchObject({p_monthly:true,p_daily_wage:10000});
  }
  expect((await post("UPDATE_WAGE",{user_id:id,daily_wage:"200",monthly:true})).status).toBe(400);
  expect((await post("EXTRA_PAY",input)).status).toBe(200);
  expect(calls.at(-1)).toMatchObject({name:"time_payroll_extra",args:{p_action:"create",p_profile:id,p_input:{payment:null,requestId:id}}});
  const payment={channel:"outside_system",expenseLocationId:null,transferAmount:null,expectedSourceAmount:100};
  expect((await post("EXTRA_PAY",{...input,amount:500,payment})).status).toBe(200);
  expect((await post("EXTRA_PAY",{...input,amount:500,payment:null})).ok).toBe(false);
  expect((await post("EXTRA_PAY",{...input,amount:600})).status).toBe(409);
  for(const invalid of [{amount:0},{amount:0.001},{requestId:undefined},{version:""},{net:400},{operation:"update"},{payment:{}}]){
    expect((await post("EXTRA_PAY",{...input,...invalid})).status).toBe(400);
  }
});

test("changed extra replay returns a stable conflict code for safe recovery",async()=>{
  const {post}=admin(true,true);
  const response=await post("EXTRA_PAY",{...input,amount:601});
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({code:"PAYMENT_REQUEST_CHANGED",error:expect.any(String)});
});

test("unconfirmed or mismatched wage receipts never report success",async()=>{
  const payload={user_id:id,daily_wage:"10000",monthly:true,expected_digest:version.repeat(2)};
  for(const bad of [null, {}, {profileId:id,newWage:10000,newMonthly:false,committed:true,digest:payload.expected_digest}]) {
    const {post}=admin(true,true,bad);
    for(const action of ["PREVIEW_WAGE_RECALCULATION","COMMIT_WAGE_RECALCULATION"]) {
      expect.soft((await post(action,payload)).status).toBe(503);
    }
    expect.soft((await post("UPDATE_WAGE",{user_id:id,daily_wage:"350"})).status).toBe(503);
  }
});

test("extra list rejects invalid balances, missing versions and broken history",async()=>{
  for(const result of [{},{balance:-1,version,items:[]},{balance:0,items:[]},{version,balance:0,items:[null]}]) {
    const {post}=admin(true,true,result);
    expect.soft((await post("EXTRA_PAY",{user_id:id,operation:"list"})).status).toBe(503);
  }
});

test("extra history must put the latest approval first without duplicate IDs",async()=>{
  const row={id,gross:500,deducted:500,net:0,payment_revision:0,approved_at:"2026-10-01T08:00:00.000002+07:00"};
  const other={...row,id:"2b310000-0000-4000-8000-000000000002",approved_at:"2026-10-01T01:00:00.000001Z"};
  const tied={...other,approved_at:"2026-10-01T01:00:00.000002Z"};
  for (const [items,status] of [
    [[row,other],200], [[tied,row],200], [[other,row],503], [[row,tied],503],
    [[row,row],503], [[row,{...other,id:row.id.toUpperCase()}],503],
  ] as const) {
    const {post}=admin(true,true,{balance:0,version,items});
    expect.soft((await post("EXTRA_PAY",{user_id:id,operation:"list"})).status).toBe(status);
  }
});

test("extra history and reversal only accept payments matching the net amount",async()=>{
  const base={id,gross:400,net:300};
  for (const [channel,location,transfer,currency,status] of [
    ["outside_system",null,0,null,200], ["branch_and_transfer",id,125,null,200],
    ["branch_and_transfer",id,301,null,503], ["branch_and_transfer",id,0,{kip:"bad"},503],
    ["branch_and_transfer",null,0,null,503], ["outside_system",id,0,null,503],
    ["unknown",null,0,null,503],
  ] as const) {
    const item={...base,approved_at:"2026-10-01T08:00:00+07:00",deducted:100,payment_revision:1,
      payment_channel:channel,expense_location_id:location,payment_transfer_amount:transfer,currency_payment:currency};
    const preview={...base,version,balance:0,allocated:0,restore:100,after:100,channel,location,transfer,currency,paymentRevision:1};
    const list=admin(true,true,{version,balance:0,items:[item]});
    const undo=admin(true,true,preview);
    expect.soft((await list.post("EXTRA_PAY",{user_id:id,operation:"list"})).status).toBe(status);
    expect.soft((await undo.post("EXTRA_PAY",{user_id:id,operation:"preview_delete",id})).status).toBe(status);
  }
});

test("wage previews and commits reject duplicate, unordered and out-of-period months",async()=>{
  const payload={user_id:id,daily_wage:"10000",monthly:true,expected_digest:version.repeat(2)};
  const totals={oldDeduction:0,newDeduction:0,delta:0,restoredAmount:0,additionalDeduction:0};
  const first={...totals,closed:false,month:"2026-09"};
  const last={...first,month:"2026-10"};
  for(const commit of [false,true]){
    const result={profileId:id,oldWage:300,newWage:10000,oldMonthly:false,newMonthly:true,
      digest:payload.expected_digest,throughMonth:last.month,noOp:false,totals,...(commit?{committed:true}:{})};
    for(const [months,status] of [
      [[first,last],200], [[],200], [[first,first,last],503], [[last,first],503],
      [[{...first,month:"2026-08"},last],503],
      [[first,{...last,month:"2026-11"}],503], [[{...first,month:"0000-01"},last],503],
      [[first],503], [[{...last,newDeduction:100}],503],
    ] as const){
      const {post}=admin(true,true,{...result,months});
      const action=commit?"COMMIT_WAGE_RECALCULATION":"PREVIEW_WAGE_RECALCULATION";
      expect.soft((await post(action,payload)).status,JSON.stringify({action,months})).toBe(status);
    }
    const rollover={...result,throughMonth:"2027-01",months:[{...first,month:"2026-12"},{...last,month:"2027-01"}]};
    const {post}=admin(true,true,rollover);
    expect((await post(commit?"COMMIT_WAGE_RECALCULATION":"PREVIEW_WAGE_RECALCULATION",payload)).status).toBe(200);
  }
});

test("wage preview totals match open months and exclude closed deductions",async()=>{
  const payload={user_id:id,daily_wage:"10000",monthly:true};
  const totals={oldDeduction:10.10,newDeduction:10.30,delta:0.20,restoredAmount:0,additionalDeduction:0.20};
  const closed={month:"2026-09",closed:true,oldDeduction:100,newDeduction:100,delta:0,restoredAmount:0,additionalDeduction:0};
  const open={...totals,month:"2026-10",closed:false};
  const valid={profileId:id,oldWage:300,newWage:10000,oldMonthly:false,newMonthly:true,
    digest:version.repeat(2),throughMonth:open.month,months:[closed,open],totals,noOp:false};
  for(const [changes,status] of [
    [{},200], [{months:[closed]},503], [{months:[closed,{...open,delta:0}]},503],
    [{totals:{...totals,restoredAmount:50}},503], [{months:[{...closed,newDeduction:0},open]},503],
  ] as const) {
    const {post}=admin(true,true,{...valid,...changes});
    expect.soft((await post("PREVIEW_WAGE_RECALCULATION",payload)).status).toBe(status);
  }
});

test("extra notes must fit in the stored command without truncation",async()=>{
  const {post,calls}=admin(true,true);
  for(const comment of ["a".repeat(501),"a\u0000b"]) {
    expect.soft((await post("EXTRA_PAY",{...input,comment})).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
  expect((await post("EXTRA_PAY",{...input,comment:"a".repeat(500)})).status).toBe(200);
  expect((await post("EXTRA_PAY",{...input,comment:"🙂".repeat(500)})).status).toBe(200);
});

test("extra reversal needs a complete preview and a nonnegative receipt",async()=>{
  for(const paymentRevision of [undefined,-1,0.1]) {
    const {post}=admin(true,true,{id,gross:500,restore:500,net:0,balance:0,allocated:0,after:500,version,paymentRevision});
    expect.soft((await post("EXTRA_PAY",{user_id:id,operation:"preview_delete",id})).status).toBe(503);
  }
  for(const [operation,result] of [
    ["preview_delete",{id}],["delete",{id,status:"deleted",after:-1}],
  ] as const){
    const {post}=admin(true,true,result);
    const payload={user_id:id,operation,id,...(operation==="delete"?{version,requestId:id}:{})};
    expect.soft((await post("EXTRA_PAY",payload)).status).toBe(503);
  }
});

test("reject out-of-range wages and impossible payouts before calling the database",async()=>{
  const {post,calls}=admin(true,true);
  for(const monthly of [false,true]){
    expect.soft((await post("PREVIEW_WAGE_RECALCULATION",{user_id:id,daily_wage:"1000000001",monthly})).status).toBe(400);
  }
  for(const expectedSourceAmount of [0,0.001,401]) {
    const payment={channel:"outside_system",expenseLocationId:null,transferAmount:null,expectedSourceAmount};
    expect.soft((await post("EXTRA_PAY",{...input,payment})).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
});
