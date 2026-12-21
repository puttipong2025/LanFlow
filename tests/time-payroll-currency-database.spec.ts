import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { billPayment } from "../src/lib/currency/payment";
import { createTimePayrollTransaction } from "../src/lib/server/time-payroll-payment-mutations";
import { matchesPaymentAllocation } from "../src/lib/server/time-payroll-mutation-receipts";
import { parsePaymentAllocationInput } from "../src/lib/time-tracking/payment-allocation";
import type { SupabaseClient } from "@supabase/supabase-js";

test.skip(!process.env.PAYROLL_VERIFY_DATABASE_URL, "Set PAYROLL_VERIFY_DATABASE_URL to a dedicated payroll database");

test("create RPC receipts and concurrent payment edits use the same native allocation",async()=>{
 const target=new URL(process.env.PAYROLL_VERIFY_DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:58462/lanflow_payroll_currency_fresh");
 if(target.hostname!=="127.0.0.1" || !target.pathname.startsWith("/lanflow_payroll_currency_")) throw Error("Use a dedicated payroll verification database");
 const sql=postgres(target.toString(),{max:4});
 const manager=crypto.randomUUID(),employee=crypto.randomUUID(),branch=crypto.randomUUID(),branch2=crypto.randomUUID();
 const source=crypto.randomUUID();
 try {
  const original=readFileSync("supabase/tests/payroll_branch_balance_test.sql","utf8");
  let seed=original.slice(original.indexOf("insert into public.locations"),original.indexOf("create function pg_temp.check_balance"));
  for(const [from,to] of [["81000000-0000-4000-8000-000000000001",branch],["81000000-0000-4000-8000-000000000002",branch2],["82000000-0000-4000-8000-000000000001",manager],["82000000-0000-4000-8000-000000000002",employee]]) seed=seed.replaceAll(from,to);
  seed=seed.replaceAll("Balance Test 2",branch2).replaceAll("Balance Test",branch);
  seed=seed.replaceAll("PBB1",branch.slice(0,8)).replaceAll("PBB2",branch2.slice(0,8)).replace("0898200001","08"+Date.now().toString().slice(-8)).replace("0898200002","09"+Date.now().toString().slice(-8));
  await sql.begin(tx=>tx.unsafe(seed));
  await sql`update public.locations set show_kip_ui=true,kip_exchange_rate=650,kip_ui_revision=1 where id=${branch}`;
  await sql`insert into private.kip_rate_history(location_id,revision,rate) values(${branch},1,650)`;
  const payment={channel:"branch_and_transfer" as const,expenseLocationId:branch,transferAmount:0,expectedSourceAmount:10000,currencyPayment:{...billPayment("mixed",10000,4000,650,5000),rateRevision:1},requestId:crypto.randomUUID()};
  const client={rpc:async(name:string,args:Record<string,unknown>)=>{
    expect(name).toBe("create_time_tracking_withdrawal_with_payment");
    const data=await sql.begin(async tx=>{
      await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)",[manager]);
      const [row]=await tx.unsafe("select public.create_time_tracking_withdrawal_with_payment($1::uuid,$2,current_date,$3,$4::text::jsonb,null) receipt",[String(args.p_profile_id),Number(args.p_amount),String(args.p_description),JSON.stringify(args.p_payment)]);
      return row.receipt;
    });
    return {data,error:null};
  }} as unknown as SupabaseClient;
  const payload={user_id:employee,amount:10000,description:"native concurrency",payment};
  const first=await createTimePayrollTransaction(client,"ADMIN_REQUEST_WITHDRAWAL",payload);
  const replay=await createTimePayrollTransaction(client,"ADMIN_REQUEST_WITHDRAWAL",payload);
  expect(replay.data).toEqual(first.data);
  expect(matchesPaymentAllocation(first.data.payment,parsePaymentAllocationInput(payment,10000))).toBe(true);

  await sql`insert into public.time_payroll_settings(singleton) values(true) on conflict do nothing`;
  await sql`insert into public.time_payroll_active_periods(profile_id,start_on,created_by,updated_by) values(${employee},'2026-11-01',${manager},${manager})`;
  const createdPayroll=await sql.begin(async tx=>{
    await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)",[manager]);
    const [preview]=await tx.unsafe("select public.preview_time_tracking_payroll_slip($1,'2026-11') preview",[employee]);
    const net=Number(preview.preview.netPay);
    expect(net).toBeGreaterThan(0);
    const cash={...payment,requestId:crypto.randomUUID(),expectedSourceAmount:net,currencyPayment:{...billPayment("kip",net,0,650,5000),rateRevision:1}};
    const [row]=await tx.unsafe("select public.create_time_tracking_payroll_slip_with_payment($1,'2026-11',false,$2::text::jsonb,null,$3) receipt",[employee,JSON.stringify(cash),net]);
    return {receipt:row.receipt,expected:parsePaymentAllocationInput(cash,net),cash,net};
  });
  expect(matchesPaymentAllocation(createdPayroll.receipt.payment,createdPayroll.expected)).toBe(true);
  const retryPayroll = (comment: string | null = null) => sql.begin(async tx => {
    await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [manager]);
    const [row] = await tx.unsafe(
      "select public.create_time_tracking_payroll_slip_with_payment($1,'2026-11',false,$2::text::jsonb,$3,$4) receipt",
      [employee, JSON.stringify(createdPayroll.cash), comment, createdPayroll.net],
    );
    return row.receipt;
  });
  // This call occurs after the first transaction committed, simulating a lost response.
  await sql`update public.locations set kip_exchange_rate=700,kip_ui_revision=2 where id=${branch}`;
  expect(await retryPayroll()).toEqual(createdPayroll.receipt);
  await sql`update public.locations set kip_exchange_rate=650,kip_ui_revision=1 where id=${branch}`;
  await expect(retryPayroll("changed after the first save")).rejects.toThrow("PAYMENT_REQUEST_CHANGED");
  const [slips] = await sql`select count(*)::int as count from public.payroll_slips where profile_id=${employee} and month='2026-11'`;
  expect(slips.count).toBe(1);

  await sql`insert into public.payroll_slips(id,profile_id,month,gross_pay,total_deductions,net_pay,total_days,daily_wage,status,created_by,approved_by,approved_at,expense_location_id)
  values(${source},${employee},'2026-12',10000,0,10000,20,500,'APPROVED',${manager},${manager},now(),${branch})`;
  const change = { ...payment, requestId: crypto.randomUUID(), expectedPaymentRevision: 0 };
  let unlock!:()=>void,locked!:()=>void;
  const gate=new Promise<void>(resolve=>{unlock=resolve;});
  const acquired=new Promise<void>(resolve=>{locked=resolve;});
  const writer=sql.begin(async tx=>{
    await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)",[manager]);
    const [result] = await tx.unsafe("select public.change_time_tracking_payment('payroll_slip',$1,$2::text::jsonb) receipt",[source,JSON.stringify(change)]);
    locked(); await gate;
    return result.receipt;
  });
  await acquired;
  const waiting=sql.begin(async tx=>{
    await tx.unsafe("set local statement_timeout='5s'");
    await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)",[manager]);
    return tx.unsafe("select public.change_time_tracking_payment('payroll_slip',$1,$2::text::jsonb)",[source,JSON.stringify({...change,requestId:crypto.randomUUID()})]);
  }).then(()=>null,error=>error);
  await new Promise(resolve=>setTimeout(resolve,100));
  unlock(); const committedChange = await writer;
  expect((await waiting)?.message).toContain("PAYMENT_REVISION_CHANGED");
  const retryChange = (value: typeof change) => sql.begin(async tx => {
    await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [manager]);
    const [result] = await tx.unsafe("select public.change_time_tracking_payment('payroll_slip',$1,$2::text::jsonb) receipt", [source, JSON.stringify(value)]);
    return result.receipt;
  });
  expect(await retryChange(change)).toEqual(committedChange);
  await expect(retryChange({ ...change, currencyPayment: { ...billPayment("mixed", 10000, 3950, 650, 5000), rateRevision: 1 } }))
    .rejects.toThrow("PAYMENT_REQUEST_CHANGED");
  const [audit] = await sql`select count(*)::int as count from public.time_tracking_audit_logs where record_id=${source} and action='CHANGE_PAYROLL_PAYMENT'`;
  expect(audit.count).toBe(1);
  await sql`update public.profiles set can_manage_time_payroll=false where id=${manager}`;
  await expect(retryChange(change)).rejects.toThrow("Forbidden");


  const [row]=await sql`select payment_revision,currency_payment from public.payroll_slips where id=${source}`;
  expect(row.payment_revision).toBe(1);
  expect(row.currency_payment).toMatchObject({baht:4000,kip:3900000});
 } finally {await sql.end();}
});
