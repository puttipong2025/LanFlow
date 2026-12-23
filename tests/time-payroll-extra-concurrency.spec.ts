import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const url = process.env.PAYROLL_VERIFY_DATABASE_URL;
test.skip(!url, "Requires a dedicated local payroll database");

function localPayroll() {
  const target = new URL(url!);
  if (target.hostname !== "127.0.0.1" || !target.pathname.startsWith("/lanflow_payroll_currency_")) throw Error("Dedicated local database only");
  return postgres(target.toString(), { max: 4 });
}

test("admin route accepts PostgreSQL wage and reversal receipts for zero and positive payouts", async () => {
  const sql = localPayroll();
  const user_id = "ae100000-0000-4000-8000-000000000002";
  const fixture = readFileSync("supabase/tests/time_payroll_extra_monthly_test.sql", "utf8");
  const connection = await sql.reserve();
  try {
    await connection.unsafe(fixture.slice(0,fixture.indexOf("create temp table ex")));
    const rpc = async (name:string, args:Record<string,unknown>) => {
      const queries = {
        preview_time_tracking_payroll_slip: ["select public.preview_time_tracking_payroll_slip($1,$2) result",
          [args.p_profile_id,args.p_month]],
        create_time_tracking_payroll_slip_with_payment: [
          "select public.create_time_tracking_payroll_slip_with_payment($1,$2,$3,$4::text::jsonb,null,$5) result",
          [args.p_profile_id,args.p_month,args.p_auto_start_next_month,
            args.p_payment == null ? null : JSON.stringify(args.p_payment),args.p_expected_net_pay]],
        time_payroll_extra: ["select public.time_payroll_extra($1,$2,$3::text::jsonb) result",
          [args.p_action,args.p_profile,JSON.stringify(args.p_input)]],
        preview_time_tracking_wage_recalculation: ["select public.preview_time_tracking_wage_recalculation($1,$2,$3) result",
          [args.p_profile_id,args.p_daily_wage,args.p_monthly]],
        commit_time_tracking_wage_recalculation: ["select public.commit_time_tracking_wage_recalculation($1,$2,$3,$4) result",
          [args.p_profile_id,args.p_daily_wage,args.p_expected_digest,args.p_monthly]],
      } as const;
      const [query,values] = queries[name as keyof typeof queries];
      const [row] = await connection.unsafe(query,values.map(value=>value === null || typeof value === "boolean" ? value : String(value)));
      return {data:row.result,error:null};
    };
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
      "src/app/api/lanflow/time-tracking/admin/route.ts", { "@/lib/server/auth": {
        requireAuth: async()=>({ok:true,auth:{canManageTimePayroll:true,canAccessSystemManager:true},supabase:{rpc}}),
      } },
    );
    const post = async(action:string, payload:object) => {
      const response = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/admin",{
        method:"POST",body:JSON.stringify({action,payload:{user_id,...payload}}),
      }));
      const body = await response.json();
      expect(response.status,JSON.stringify(body)).toBe(200);
      return body.preview ?? body.result ?? body.slip;
    };
    const wage={daily_wage:"10000",monthly:true};
    const preview=await post("PREVIEW_WAGE_RECALCULATION",wage);
    expect((await post("COMMIT_WAGE_RECALCULATION",{...wage,expected_digest:preview.digest})).committed).toBe(true);
    const expenseLocationId="ae000000-0000-4000-8000-000000000001";
    await connection.unsafe("reset role");
    await connection`update public.locations set show_kip_ui=true,kip_exchange_rate=650,kip_ui_revision=1 where id=${expenseLocationId}`;
    await connection`insert into private.kip_rate_history(location_id,revision,rate) values(${expenseLocationId},1,650)`;
    await connection.unsafe("set local role authenticated");
    const branch={channel:"branch_and_transfer",expenseLocationId,expectedSourceAmount:300};
    for(const payment of [
      null,
      {channel:"outside_system",transferAmount:null,expenseLocationId:null,expectedSourceAmount:300},
      {...branch,transferAmount:100},
      {...branch,transferAmount:0,currencyPayment:{kind:"bill",mode:"mixed",rate:650,baht:100,kip:130000,
        kipBeforeRounding:130000,roundingDifference:0,kipRoundingStep:5000,rateRevision:1}},
    ]){
      const amount=payment ? 1500 : 300;
      const {version}=await post("EXTRA_PAY",{operation:"list"});
      const {id}=await post("EXTRA_PAY",{operation:"create",amount,version,payment,requestId:crypto.randomUUID()});
      const history=await post("EXTRA_PAY",{operation:"list"});
      expect(history.items).toMatchObject([{id,gross:amount,net:payment?.expectedSourceAmount ?? 0}]);
      const undo=await post("EXTRA_PAY",{operation:"preview_delete",id});
      expect(undo.after).toBe(1200);
      await post("EXTRA_PAY",{operation:"delete",id,version:undo.version,requestId:crypto.randomUUID()});
    }
    await connection.unsafe("reset role");
    await connection`insert into public.time_payroll_active_periods(profile_id,start_on,end_on,created_by,updated_by)
      values(${user_id},'2024-02-01','2024-02-29',auth.uid(),auth.uid())`;
    for (const [gross,net] of [[0.49,0],[100.50,101]]) {
      await connection.unsafe("savepoint preview_case");
      await connection`update public.profiles set monthly_wage=${gross} where id=${user_id}`;
      await connection.unsafe("set local role authenticated");
      const month="2024-02";
      expect(await post("PREVIEW_PAYROLL_SLIP",{month})).toMatchObject({grossPay:gross,netPay:net});
      const payment=net ? {...branch,transferAmount:25,expectedSourceAmount:net} : null;
      const slip=await post("CREATE_PAYROLL_SLIP",{month,expected_net_pay:net,payment});
      expect(slip).toMatchObject({status:"APPROVED",net_pay:net,payment:net ? {transferAmount:25,branchPaidAmount:76} : null});
      await connection.unsafe("rollback to preview_case");
    }
  } finally {
    await connection.unsafe("rollback");
    connection.release();
    await sql.end();
  }
});

for (const kind of ["transaction","payroll_slip"]) test(`${kind} deletion rechecks the confirmed state after waiting for another manager's approval`, async () => {
  const sql = localPayroll();
  const actor = crypto.randomUUID(), manager = crypto.randomUUID(), employee = crypto.randomUUID(), source = crypto.randomUUID();
  const suffix = Date.now().toString().slice(-8);
  const transaction = kind === "transaction";
  const expected = { status:"PENDING", payment_revision:0, expense_location_id:null,
    ...(transaction ? {type:"WITHDRAWAL",amount:500} : {month:"2025-02",net_pay:500}) };
  try {
    await sql.begin(async connection => {
      const tx = connection as unknown as typeof sql;
      await tx`insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features,daily_wage) values
        (${actor},${"07"+suffix},'Approver','admin',true,true,0),
        (${manager},${"08"+suffix},'Manager','admin',true,true,0),
        (${employee},${"06"+suffix},'Staff','user',true,false,500)`;
      if (transaction) await tx`insert into public.financial_transactions(id,profile_id,type,amount,status,effective_date)
        values(${source},${employee},'WITHDRAWAL',500,'PENDING',current_date)`;
      else await tx`insert into public.payroll_slips(id,profile_id,month,gross_pay,total_deductions,net_pay,total_days,daily_wage,status,created_by)
        values(${source},${employee},'2025-02',500,0,500,1,500,'PENDING',${actor})`;
    });
    let deleting: Promise<unknown> | undefined;
    await sql.begin(async connection => {
      const tx = connection as unknown as typeof sql;
      await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
      const payment = {channel:"outside_system",expenseLocationId:null,transferAmount:null,expectedSourceAmount:500};
      await tx`select public.decide_time_tracking_approval_with_payment(${kind},${source},'APPROVED',null,${tx.json(payment)})`;
      deleting = sql.begin(async session => {
        const other = session as unknown as typeof sql;
        await other`select set_config('request.jwt.claim.sub',${manager},true), set_config('application_name',${source},true)`;
        await other.unsafe("set local role authenticated");
        return transaction ? other`select public.delete_time_tracking_transaction_checked(${source},${other.json(expected)})`
          : other`select public.delete_time_tracking_payroll_slip_checked(${source},${other.json(expected)})`;
      }).catch(error => error.message);
      await expect.poll(async () => (await sql`select count(*)::int as waiting from pg_stat_activity
        where application_name=${source} and wait_event_type='Lock'`)[0].waiting).toBe(1);
    });
    expect(await deleting).toBe(transaction ? "PAYROLL_TRANSACTION_STALE" : "PAYROLL_SLIP_STALE");
    const [row] = transaction ? await sql`select status,payment_revision from public.financial_transactions where id=${source}`
      : await sql`select status,payment_revision from public.payroll_slips where id=${source}`;
    expect(row).toEqual({status:"APPROVED",payment_revision:1});
    await sql.begin(async connection => {
      const tx = connection as unknown as typeof sql;
      await tx`select set_config('request.jwt.claim.sub',${manager},true)`;
      await tx.unsafe("set local role authenticated");
      const [deleted] = transaction
        ? await tx`select public.delete_time_tracking_transaction_checked(${source},${tx.json({...expected,...row,
          latestTarget:500,latestApprovedAdjustmentId:null,pendingAdjustmentId:null})}) result`
        : await tx`select public.delete_time_tracking_payroll_slip_checked(${source},${tx.json({...expected,...row})}) result`;
      expect(deleted.result).toMatchObject({status:"deleted",sourceId:source});
    });
  } finally { await sql.end(); }
});

for (const concurrent of ["wage", "close"]) test(`extra approval waits for ${concurrent} and rejects old balances`, async () => {
  const sql = localPayroll();
  const actor = crypto.randomUUID(), employee = crypto.randomUUID();
  try {
    await sql`insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features,daily_wage) values
      (${actor},${"07" + Date.now().toString().slice(-8)},'Manager','admin',true,true,0),
      (${employee},${"06" + Date.now().toString().slice(-8)},'Extra','user',true,false,${concurrent === "close" ? 100 : 0})`;
    await sql`insert into public.time_payroll_active_periods(profile_id,start_on,end_on,created_by,updated_by)
      values(${employee},'2025-02-01','2025-02-28',${actor},${actor})`;
    await sql`insert into public.financial_transactions(profile_id,type,amount,status,remaining_amount,effective_date,approved_by,approved_at)
      values(${employee},'DEBT',3000,'APPROVED',3000,'2025-02-01',${actor},now())`;
    const [initial] = await sql`select private.extra_balance(${employee})->>'version' as version`;
    let competing: Promise<unknown> | undefined;
    await sql.begin(async connection => {
      const tx = connection as unknown as typeof sql;
      await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
      if (concurrent === "wage") {
        await tx`select public.commit_time_tracking_wage_recalculation(${employee},2800,
          public.preview_time_tracking_wage_recalculation(${employee},2800,true)->>'digest',true)`;
      } else {
        await tx`select public.create_time_tracking_payroll_slip_with_payment(${employee},'2025-02',false,null,null,0)`;
      }
      competing = sql.begin(async session => {
        const other = session as unknown as typeof sql;
        await other`select set_config('request.jwt.claim.sub',${actor},true), set_config('application_name',${employee},true)`;
        return other`select public.time_payroll_extra('create',${employee},${other.json({
          requestId: crypto.randomUUID(), amount: 100, version: initial.version, payment: null,
        })})`;
      }).catch(error => error.message);
      await expect.poll(async () => (await sql`select count(*)::int as waiting from pg_stat_activity
        where application_name=${employee} and wait_event_type='Lock'`)[0].waiting).toBe(1);
    });
    expect(await competing).toContain("EXTRA_STALE");
    const [final] = await sql`select private.extra_balance(${employee})->>'balance' as balance`;
    expect(Number(final.balance)).toBe(200);
  } finally { await sql.end(); }
});

for (const action of ["monthly", "legacy", "payment replay"] as const) {
  test(`recheck manager permission after waiting for employee lock on ${action}`, async () => {
    const sql = localPayroll();
    const actor = crypto.randomUUID(), employee = crypto.randomUUID();
    const payment = { channel: "outside_system", transferAmount: null, expenseLocationId: null, expectedSourceAmount: 100 };
    try {
      await sql`insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features,daily_wage) values
        (${actor},${"07" + Date.now().toString().slice(-8)},'Manager','admin',true,true,0),
        (${employee},${"06" + Date.now().toString().slice(-8)},'Staff','user',true,false,0)`;
      const query = await sql.begin(async connection => {
        const tx = connection as unknown as typeof sql;
        await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
        if (action === "payment replay") {
          const [extra] = await tx`select public.time_payroll_extra('create',${employee},
            jsonb_build_object('requestId',gen_random_uuid(),'amount',100,'payment',${tx.json(payment)},
            'version',private.extra_balance(${employee})->>'version')) ->> 'id' as id`;
          const edit = { ...payment, expectedPaymentRevision: 1, requestId: crypto.randomUUID() };
          await tx`select public.change_time_tracking_payment('transaction',${extra.id},${tx.json(edit)},null)`;
          return (other: typeof sql) => other`select public.change_time_tracking_payment('transaction',${extra.id},${other.json(edit)},null)`;
        }
        if (action === "legacy") return (other: typeof sql) => other`select public.update_time_tracking_wage(${employee},500)`;
        const [preview] = await tx`select public.preview_time_tracking_wage_recalculation(${employee},10000,true)->>'digest' as digest`;
        return (other: typeof sql) => other`select public.commit_time_tracking_wage_recalculation(${employee},10000,${preview.digest},true)`;
      });
      let waiting: Promise<unknown> | undefined;
      await sql.begin(async connection => {
        const tx = connection as unknown as typeof sql;
        await tx`select pg_advisory_xact_lock(hashtextextended('time-tracking:' || ${employee},0))`;
        waiting = sql.begin(async session => {
          const other = session as unknown as typeof sql;
          await other`select set_config('request.jwt.claim.sub',${actor},true),set_config('application_name',${employee},true)`;
          return query(other);
        }).catch(error => error.message);
        await expect.poll(async () => (await sql`select count(*)::int as n from pg_stat_activity
          where application_name=${employee} and wait_event='advisory'`)[0].n).toBe(1);
        await tx`update public.profiles set can_access_super_admin_features=false where id=${actor}`;
      });
      expect(await waiting).toBe("Forbidden");
      const [unchanged] = await sql`select daily_wage,monthly_wage from public.profiles where id=${employee}`;
      expect(Number(unchanged.daily_wage)).toBe(0);
      expect(unchanged.monthly_wage).toBeNull();
    } finally { await sql.end(); }
  });
}
