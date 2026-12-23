import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "a7310000-0000-4000-8000-000000000004";
const month = "2026-10";
const attendance = {
  month, mode: "EXCEPTIONS", workdayEndTime: "16:00", eligibleThrough: "2026-10-05",
  periods: [{ id, startOn: "2026-10-05", endOn: "2026-10-05" }], exceptions: [],
  summary: { fullDays: 1, halfDays: 0, offDays: 0, paidDays: 1, grossPay: 10.12 },
};
const totals = { usedThisMonth: 0, totalDebt: 0 };

function payrollOverviewFixture(endpoint: "admin" | "user", sourceFields: Record<string, unknown> = {}) {
  let summary: unknown;
  const user = { id, name: "Test", role: "user", is_active: true, user_locations: [] };
  const source = { id, type: "WITHDRAWAL", status: "APPROVED", amount: 200, cancelled_at: null, ...sourceFields };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    `src/app/api/lanflow/time-tracking/${endpoint}/route.ts`, { "@/lib/server/auth": { requireAuth: async () => ({
      ok: true, auth: { sub: id, canManageTimePayroll: true, canAccessSystemManager: true }, supabase: {
        from: (table: string) => {
          const query = { select: () => query, eq: () => query, in: () => query, is: () => query,
            gt: () => query, order: () => query, limit: async () => ({ data: [source], error: null }),
            range: async () => ({ data: table === "profiles" ? [user] : [], error: null }) };
          return query;
        },
        rpc: async (name: string) => ({ data: name === "get_time_payroll_user_totals" ? totals
          : name === "get_time_payroll_attendance_month" ? attendance
          : name === "get_time_payroll_manager_overview" || name === "get_withdrawal_adjustment_summaries" ? summary : [],
          error: null }),
      },
    }) } });
  return (data: unknown) => {
    summary = data;
    return route.GET(new NextRequest(`http://localhost/api/lanflow/time-tracking/${endpoint}?month=${month}`));
  };
}

test("manager GET never replaces missing payroll debt or slip months with zero", async () => {
  const read = payrollOverviewFixture("admin");
  const row = { profileId: id, debtAmount: 0.49, missingPayrollMonths: [month] };
  const valid = await read([row]);
  expect(valid.status).toBe(200);
  expect((await valid.json()).users[0]).toMatchObject({ debt_remaining_amount: 0.49, missing_payroll_months: [month] });
  expect((await read([{ ...row, debtAmount: 0, missingPayrollMonths: [] }])).status).toBe(200);
  for (const data of [null, [], [row, row], [{ ...row, profileId: "a7310000-0000-4000-8000-000000000005" }],
    [{ ...row, debtAmount: null }], [{ ...row, debtAmount: -1 }], [{ ...row, missingPayrollMonths: [month, month] }],
    [{ ...row, missingPayrollMonths: ["2026-13"] }]]) {
    expect((await read(data)).status).toBe(503);
  }
});

test("employee GET requires a reliable summary for every visible live approved withdrawal", async () => {
  const read = payrollOverviewFixture("user");
  const row = { withdrawalId: id, latestTarget: 0, closedSlipFloor: 0, pendingAdjustmentId: null,
    latestApprovedAdjustmentId: "a7310000-0000-4000-8000-000000000005", blockingSlip: null };
  const valid = await read([row]);
  expect(valid.status).toBe(200);
  expect((await valid.json()).adjustmentSummaries).toEqual([row]);
  expect((await read([{ ...row, blockingSlip: { id, status: "PENDING", month } }])).status).toBe(200);
  for (const data of [null, {}, [], [row, row], [{ ...row, latestTarget: null }], [{ ...row, closedSlipFloor: -1 }],
    [{ ...row, pendingAdjustmentId: "invalid" }], [{ ...row, blockingSlip: {} }]]) {
    expect((await read(data)).status).toBe(503);
  }
});

test("employee GET needs no adjustment summary for debt, pending or cancelled sources", async () => {
  for (const fields of [{ type: "DEBT" }, { status: "PENDING" }, { cancelled_at: "2026-10-01T00:00:00Z" }]) {
    const read = payrollOverviewFixture("user", fields);
    expect((await read([])).status).toBe(200);
  }
});

function payrollReadFixture(attendanceResponse: unknown, totalsResponse: unknown, sourceFields?: Record<string, unknown>,
  slipPage: (from: number) => unknown = () => [], recent: unknown = []) {
  return { "@/lib/server/auth": { requireAuth: async () => ({
    ok: true, auth: { sub: id }, supabase: {
      from: (table: string) => {
        const source = { id, profile_id: id, type: "WITHDRAWAL", status: "PENDING", cancelled_at: null,
          effective_date: month + "-05", created_at: month + "-05T00:00:00Z", approved_by: null,
          amount: 5, remaining_amount: 5, ...sourceFields };
        const query = { select: () => query, eq: () => query, in: () => query, is: () => query,
          gt: () => query, order: () => query, limit: () => Promise.resolve({ data: recent, error: null }),
          range: async (from: number) => ({ data: table === "payroll_slips" ? slipPage(from) : [], error: null }),
          maybeSingle: async () => ({
            data: table === "financial_transactions" ? source : { name: "พนักงาน", daily_wage: 10.12 }, error: null,
          }),
        };
        return query;
      },
      rpc: async (name: string) => ({
        data: name === "get_time_payroll_user_totals" ? totalsResponse
          : name === "get_time_payroll_attendance_month" ? attendanceResponse : [], error: null,
      }),
    },
  }) } };
}

async function withdrawalDocument(attendanceResponse: unknown, totalsResponse: unknown, sourceFields?: Record<string, unknown>) {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route")>(
    "src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route.ts", payrollReadFixture(attendanceResponse, totalsResponse, sourceFields),
  );
  return route.GET(new NextRequest("http://localhost/documents/withdrawal/" + id), {
    params: Promise.resolve({ sourceType: "withdrawal", id }),
  });
}

test("withdrawal document uses the same decimal gross pay as the database", async () => {
  const response = await withdrawalDocument(attendance, totals);
  expect(response.status).toBe(200);
  expect((await response.json()).summary).toEqual(expect.arrayContaining([
    { label: "ค่าแรงสะสม", value: "10.12 บาท" },
    { label: "ค่าแรงคงเหลือหลังเบิก", value: "5.12 บาท" },
  ]));
});

test("withdrawal document uses the branch ID when a legacy payment has no branch name", async () => {
  const approved = { status: "APPROVED", approved_at: month + "-05T00:00:00Z", payment_channel: null };
  for (const [locationId, locationName, paymentLabel] of [
    [id, "", "จ่ายโดยสาขา (ไม่พบชื่อสาขาผู้จ่าย)"],
    [id, "สาขาทดสอบ", "จ่ายโดยสาขา สาขาทดสอบ"],
    [null, null, "จ่ายนอกระบบ"],
  ] as const) {
    const response = await withdrawalDocument(attendance, totals, {
      ...approved, expense_location_id: locationId, expense_location_name: locationName,
    });
    expect(response.status).toBe(200);
    expect.soft((await response.json()).paymentLabel).toBe(paymentLabel);
  }
});

test("slip history rejects incomplete pages and invalid payment rows on both routes", async () => {
  const slip = { id, profile_id: id, month, status: "APPROVED", gross_pay: 120.25, total_deductions: 20.25,
    net_pay: 100, created_at: "2026-11-01T00:00:00Z", payment_revision: 0, payment_channel: null };
  const batch = Array.from({ length: 500 }, (_, i) => ({
    ...slip, id: "a7310000-0000-4000-8000-" + String(i).padStart(12, "0"),
    month: new Date(Date.UTC(2026, 9-i, 1)).toISOString().slice(0, 7),
  }));
  let pages: unknown[] = [];
  const fixture = payrollReadFixture(attendance, totals, undefined, from => pages[from/500]);
  const user = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts", fixture);
  const admin = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", { "@/lib/server/auth": {
      requireAuth: async () => ({...await fixture["@/lib/server/auth"].requireAuth(),auth:{sub:id,canManageTimePayroll:true}}),
    } });
  async function check(status: number, ...responsesByPage: unknown[]) {
    pages = responsesByPage;
    const responses = await Promise.all([
      user.GET(new NextRequest("http://localhost/user?month="+month)),
      admin.POST(new NextRequest("http://localhost/admin",{method:"POST",
        body:JSON.stringify({action:"LIST_PAYROLL_SLIPS",payload:{user_id:id}})})),
    ]);
    for(const response of responses){
      expect.soft(response.status).toBe(status);
      if(status===200) expect((await response.json()).slips).toEqual(pages.flat());
    }
  }
  const branch = { ...slip, payment_channel: "branch_and_transfer", expense_location_id: id, payment_transfer_amount: 25 };
  await check(200, []);
  await check(200, [branch]);
  await check(200, [{ ...slip, expense_location_id: id }]);
  await check(200, batch, []);
  await check(500, batch, null);
  await check(500, batch, [batch[499]]);
  await check(500, null);
  for (const invalid of [null, { ...slip, profile_id: batch[0].id }, { ...slip, net_pay: null },
    { ...slip, created_at: "invalid" }, { ...branch, payment_transfer_amount: 110 },
    { ...branch, payment_transfer_amount: 0, currency_payment: {} }]) {
    await check(500, [invalid]);
  }
});

test("employee detail limits extra history to employee fields even with manager metadata",async()=>{
  const row={id,approved_at:"2026-10-01T08:00:00+07:00",gross:300,deducted:200,net:100};
  const extras={balance:300,version:"a".repeat(32),items:[{...row,payment_revision:1,
    expense_location_id:id,payment_channel:"branch_and_transfer",payment_transfer_amount:100,report_lock_no:"RPT123"}]};
  const user=loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts",payrollReadFixture(attendance,{...totals,extras}),
  );
  const response=await user.GET(new NextRequest("http://localhost/user?month="+month));
  expect(response.status).toBe(200);
  expect((await response.json()).extras).toEqual({items:[row]});
});

test("employee detail rejects corrupt extras and allows read-only history",async()=>{
  const row={id,approved_at:"2026-10-01T08:00:00+07:00",gross:300,deducted:300,net:0};
  for(const [extras,status] of [
    [{items:[row]},200], [{items:"not an array"},500], [{items:[null]},500],
    [{items:[row,row]},500],
    [{items:[{...row,net:200}]},500], [{items:[{...row,approved_at:"invalid"}]},500],
  ] as const) {
    const user=loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
      "src/app/api/lanflow/time-tracking/user/route.ts",payrollReadFixture(attendance,{...totals,extras}),
    );
    const response=await user.GET(new NextRequest("http://localhost/user?month="+month));
    expect.soft(response.status).toBe(status);
    if(status===200) expect((await response.json()).extras).toEqual(extras);
  }
});

test("employee remaining wages preserve satang and never report a negative balance",async()=>{
  for(const [usedThisMonth,expected] of [[10.11,0.01],[10.12,0],[10.13,0],[0,10.12]]) {
    const user=loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
      "src/app/api/lanflow/time-tracking/user/route.ts",payrollReadFixture(attendance,{...totals,usedThisMonth}),
    );
    const response=await user.GET(new NextRequest("http://localhost/user?month="+month));
    expect(response.status).toBe(200);
    expect.soft((await response.json()).wageInfo.remainingBalance).toBe(expected);
  }
});

test("employee GET distinguishes missing recent transactions from an empty history", async () => {
  for (const recent of [[], null, {}, [null]]) {
    const user = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
      "src/app/api/lanflow/time-tracking/user/route.ts", payrollReadFixture(attendance, totals, undefined, undefined, recent),
    );
    const response = await user.GET(new NextRequest("http://localhost/user?month=" + month));
    expect.soft(response.status).toBe(Array.isArray(recent) && !recent.length ? 200 : 503);
  }
});

test("payroll read routes reject missing or mis-scoped calculations and preserve valid zero values", async () => {
  const off = { date: "2026-10-05", status: "OFF" };
  for (const [attendanceResponse, totalsResponse, status] of [
    [attendance, totals, 200],
    [attendance, null, 500],
    [{ ...attendance, summary: {} }, totals, 500],
    [{ ...attendance, month: "2026-09" }, totals, 500],
    [{ ...attendance, periods: [null] }, totals, 500],
    [{ ...attendance, periods: [{ id, startOn: "2026-10-05", endOn: "2026-10-04" }] }, totals, 500],
    [{ ...attendance, exceptions: [null] }, totals, 500],
    [{ ...attendance, exceptions: [off, off] }, totals, 500],
    [{ ...attendance, exceptions: [{ ...off, date: "2026-09-30" }] }, totals, 500],
    [{ ...attendance, exceptions: [{ ...off, status: "FULL" }] }, totals, 500],
    [{ ...attendance, eligibleThrough: "2026-02-30" }, totals, 500],
    [{ ...attendance, workdayEndTime: "25:00" }, totals, 500],
    [{ ...attendance, summary: { ...attendance.summary, paidDays: 2 } }, totals, 500],
    [{ ...attendance, summary: { ...attendance.summary, offDays: {} } }, totals, 500],
  ] as const) {
    const user = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
      "src/app/api/lanflow/time-tracking/user/route.ts", payrollReadFixture(attendanceResponse, totalsResponse),
    );
    const workspace = await user.GET(new NextRequest("http://localhost/user?month=" + month));
    expect.soft(workspace.status).toBe(status);
    if (status === 200) {
      expect((await workspace.json()).wageInfo).toEqual({
        totalDays: 1, grossPay: 10.12, remainingBalance: 10.12, totalDebt: 0,
      });
    }
    expect.soft((await withdrawalDocument(attendanceResponse, totalsResponse)).status).toBe(status);
  }
});

for (const sourceType of ["payroll", "withdrawal"]) for (const [message, status] of [
  ["Authentication required", 401], ["Forbidden", 403], ["private document database transport failure", 500],
] as const) test(`document ${sourceType} preserves post-authentication ${status} failures`, async () => {
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: null, error: { message } }),
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route")>(
    "src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route.ts",
    { "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { from: () => query } }) } },
  );
  const response = await route.GET(new NextRequest(`http://localhost/api/lanflow/time-tracking/documents/${sourceType}/${id}`), {
    params: Promise.resolve({ sourceType, id }),
  });
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body.error).not.toContain("private document");
  if (status === 401) expect(body.error).toContain("เข้าสู่ระบบ");
  if (status === 403) expect(body.error).toContain("สิทธิ์");
});

type MutationRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
const dependencies = (rpc: MutationRpc) => ({
  "@/lib/server/auth": {
    requireAuth: async () => ({ ok: true, auth: { sub: id, canManageTimePayroll: true }, supabase: { rpc } }),
  },
});

function employeeMutation(rpc: MutationRpc, requireAuth = dependencies(rpc)["@/lib/server/auth"].requireAuth) {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts", { "@/lib/server/auth": { requireAuth } },
  );
  return (action: string, payload: object) => route.POST(new NextRequest("http://localhost/user", {
    method: "POST", body: JSON.stringify({ action, payload }),
  }));
}

const withdrawalDelete = { transaction_id: id, expected: {
  type: "WITHDRAWAL", status: "PENDING", amount: 500, payment_revision: 0, expense_location_id: null,
} };

test("employee mutations only confirm a matching database acknowledgement", async () => {
  const otherId = "a7310000-0000-4000-8000-000000000005";
  let data: unknown;
  const post = employeeMutation(async () => ({ data, error: null }));
  for (const [action, payload, valid, invalid] of [
    ["REQUEST_WITHDRAWAL", { amount: 150 }, { id, status: "pending" }, null],
    ["REQUEST_WITHDRAWAL_ADJUSTMENT", { withdrawal_id: id, expected_base_amount: 1000, target_amount: 150 }, { id: otherId, status: "pending" }, { id: otherId, status: "rejected" }],
    ["WITHDRAW_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id }, { id, status: "withdrawn" }, { id: otherId, status: "withdrawn" }],
    ["DELETE_TRANSACTION", withdrawalDelete, { sourceId: id, sourceType: "transaction", status: "deleted" },
      { sourceId: otherId, sourceType: "transaction", status: "deleted" }],
  ] as const) {
    data = valid;
    const result = await post(action, payload);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ success: true, result: valid });
    data = invalid;
    const uncertain = await post(action, payload);
    expect.soft(uncertain.status).toBe(503);
    expect.soft(await uncertain.json()).not.toHaveProperty("success");
  }
});

test("payroll routes reject fractional satang before writing debts or withdrawals", async () => {
  let calls = 0;
  const allocation = { channel: "outside_system", expenseLocationId: null, transferAmount: 0,
    expectedSourceAmount: 10.12, contractVersion: 1, branchPaidAmount: 0 };
  const rpc = async () => { calls++; return { data: { id, status: "approved", payment: allocation }, error: null }; };
  const employee = employeeMutation(rpc);
  const manager = managerMutation(rpc);
  const values = { user_id: id, effective_date: month + "-01", description: "ทดสอบเศษสตางค์" };
  for (const [amount, status] of [[10.12, 200], [10.129, 400]]) {
    const payment = { channel: "outside_system", transferAmount: null, expenseLocationId: null, expectedSourceAmount: amount };
    expect.soft((await employee("REQUEST_WITHDRAWAL", { amount })).status).toBe(status);
    expect.soft((await manager("CREATE_DEBT", { ...values, amount })).status).toBe(status);
    expect.soft((await manager("ADMIN_REQUEST_WITHDRAWAL", { ...values, amount, payment })).status).toBe(status);
  }
  expect(calls).toBe(3);
});

test("manager withdrawal requires matching amount and payment receipt even without currency metadata", async () => {
  const payment = { channel: "branch_and_transfer", expenseLocationId: id, transferAmount: 20, expectedSourceAmount: 100 };
  const receipt = { id, status: "approved", payment: { ...payment, contractVersion: 1, branchPaidAmount: 80 } };
  let calls = 0;
  let data: unknown = receipt;
  const post = managerMutation(async () => { calls++; return { data, error: null }; });
  const payload = { user_id: id, effective_date: month + "-01", amount: 100, payment };
  expect.soft((await post("ADMIN_REQUEST_WITHDRAWAL", { ...payload, amount: 101 })).status).toBe(400);
  expect.soft(calls).toBe(0);
  expect((await post("ADMIN_REQUEST_WITHDRAWAL", payload)).status).toBe(200);
  for (const invalid of [{ ...receipt, status: "pending" }, { id, status: "approved" },
    { ...receipt, payment: { ...receipt.payment, transferAmount: 30, branchPaidAmount: 70 } }]) {
    data = invalid;
    expect.soft((await post("ADMIN_REQUEST_WITHDRAWAL", payload)).status).toBe(503);
  }
});

test("employee withdrawal rejects amounts smaller than one satang before writing", async () => {
  let calls = 0;
  const post = employeeMutation(async () => { calls++; return { data: { id, status: "pending" }, error: null }; });
  expect((await post("REQUEST_WITHDRAWAL", { amount: 0.01 })).status).toBe(200);
  expect((await post("REQUEST_WITHDRAWAL", { amount: 0.009 })).status).toBe(400);
  expect(calls).toBe(1);
});

test("employee mutations explain temporary cash count locks and missing adjustment requests", async () => {
  for (const [message, expected] of [
    ["CASH_COUNT_ACTIVE: สาขากำลังนับเงิน", "สาขากำลังนับเงิน"],
    ["CASH_COUNT_OVERDUE_LOCKED: สาขาเกินกำหนดนับเงิน", "สาขาเกินกำหนดนับเงิน"],
    ["ADJUSTMENT_NOT_FOUND", "ไม่พบรายการนี้"],
  ] as const) {
    const post = employeeMutation(async () => ({ data: null, error: { code: "P0001", message } }));
    const response = await post("WITHDRAW_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id });
    expect.soft(response.status).toBe(409);
    const body = await response.json();
    expect.soft(body.error).toContain(expected);
    if (message.startsWith("CASH_COUNT_OVERDUE_LOCKED")) expect.soft(body.errorCode).toBe("CASH_COUNT_OVERDUE_LOCKED");
  }
});

test("employee mutation contains a thrown authentication failure", async () => {
  const post = employeeMutation(async () => { throw new Error("must not call RPC"); }, async () => { throw new Error("private auth diagnostic"); });
  const response = await post("REQUEST_WITHDRAWAL", { amount: 150 }).catch(() => null);
  expect(response?.status).toBe(500);
  expect(await response?.json()).toEqual({ error: "ดำเนินการข้อมูลเวลาและเงินเดือนไม่สำเร็จ" });
});

function managerMutation(rpc: MutationRpc) {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", dependencies(rpc),
  );
  return (action: string, payload: object) => route.POST(new NextRequest("http://localhost/admin", {
    method: "POST", body: JSON.stringify({ action, payload }),
  }));
}

const expectedSlip = { status: "APPROVED", month, net_pay: 0, payment_revision: 0, expense_location_id: null };

test("debt and withdrawal deletion require the displayed row while adjustment deletion stays separate", async () => {
  const calls: unknown[] = [];
  const rpc: MutationRpc = async (name,args) => {
    calls.push({name,args});
    return { data: null, error: { code:"P0001",message:"PAYROLL_TRANSACTION_STALE" } };
  };
  const user = employeeMutation(rpc), admin = managerMutation(rpc);
  const expected = withdrawalDelete.expected;
  for (const post of [user,admin]) {
    for (const bad of [undefined,null,{}, {...expected,type:"ADJUSTMENT"}, {...expected,amount:0.015},
      {...expected,payment_revision:-1}, {...expected,expense_location_id:undefined}]) {
      expect((await post("DELETE_TRANSACTION",{transaction_id:id,expected:bad})).status).toBe(400);
    }
  }
  for (const bad of [{...expected,type:"DEBT"},{...expected,status:"APPROVED"}]) {
    expect((await user("DELETE_TRANSACTION",{transaction_id:id,expected:bad})).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
  for (const post of [user,admin]) {
    const response = await post("DELETE_TRANSACTION",withdrawalDelete);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("เปลี่ยนแล้ว");
    expect(calls.pop()).toEqual({name:"delete_time_tracking_transaction_checked",args:{p_transaction_id:id,p_expected:expected}});
  }
  await admin("DELETE_TRANSACTION",{transaction_id:id,adjustment:true});
  expect(calls).toEqual([{name:"delete_time_tracking_source_permanently",args:{p_source_type:"transaction",p_source_id:id}}]);
});

test("approved withdrawal deletion requires the visible target and adjustment identities including zero", async () => {
  const calls: unknown[] = [];
  const admin = managerMutation(async (_,args) => {
    calls.push(args.p_expected);
    return {data:{sourceId:id,sourceType:"transaction",status:"deleted"},error:null};
  });
  const send = (expected:object) => admin("DELETE_TRANSACTION",{transaction_id:id,expected});
  const base = {...withdrawalDelete.expected,status:"APPROVED"};
  const zero = {...base,latestTarget:0,latestApprovedAdjustmentId:"a7310000-0000-4000-8000-000000000005",pendingAdjustmentId:null};
  for (const invalid of [base,{...zero,latestTarget:null},{...zero,latestTarget:0.001},
    {...zero,latestApprovedAdjustmentId:null},{...zero,pendingAdjustmentId:""},{...zero,pendingAdjustmentId:undefined}]) {
    expect((await send(invalid)).status).toBe(400);
  }
  expect(calls).toEqual([]);
  const original = {...zero,latestTarget:base.amount,latestApprovedAdjustmentId:null};
  expect((await send(zero)).status).toBe(200);
  expect((await send(original)).status).toBe(200);
  expect(calls).toEqual([zero,original]);
});

test("slip deletion requires the confirmed values and never falls back to an unchecked delete", async () => {
  const calls: unknown[] = [];
  const post = managerMutation(async (name, args) => {
    calls.push({ name, args });
    return { data: null, error: { message: "PAYROLL_SLIP_STALE", code: "P0001" } };
  });
  for (const expected of [undefined, null, {}, { ...expectedSlip, status: "unknown" },
    { ...expectedSlip, month: "2025-13" }, { ...expectedSlip, net_pay: 0.01 },
    { ...expectedSlip, expense_location_id: undefined }, { ...expectedSlip, expense_location_id: "branch" },
    { ...expectedSlip, payment_revision: -1 }, { ...expectedSlip, payment_revision: "0" }]) {
    expect((await post("DELETE_PAYROLL_SLIP", { slip_id: id, expected })).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
  const response = await post("DELETE_PAYROLL_SLIP", { slip_id: id, expected: expectedSlip });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "PAYROLL_SLIP_STALE" });
  expect(calls).toEqual([{ name: "delete_time_tracking_payroll_slip_checked", args: { p_slip_id: id, p_expected: expectedSlip } }]);
});

test("adjustment reasons and decision notes preserve 500 Unicode characters and reject invalid text", async () => {
  const written: unknown[] = [];
  const rpc: MutationRpc = async (_, args) => {
    written.push(args.p_reason ?? args.p_comment);
    return { data: { id, status: "approved" }, error: null };
  };
  const user = employeeMutation(rpc);
  const admin = managerMutation(rpc);
  const input = { withdrawal_id: id, expected_base_amount: 1000, target_amount: 0, expense_location_id: null };
  const valid = "ก".repeat(499) + "🙂";
  for (const submit of [
    (reason: string) => user("REQUEST_WITHDRAWAL_ADJUSTMENT", { ...input, reason }),
    (reason: string) => admin("ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT", { ...input, reason }),
    (admin_comment: string) => admin("DECIDE_WITHDRAWAL_ADJUSTMENT", {
      adjustment_id: id, status: "APPROVED", expense_location_id: null, admin_comment,
    }),
  ]) {
    expect((await submit(valid)).status).toBe(200);
    expect.soft(written.at(-1)).toBe(valid);
    for (const invalid of ["ก".repeat(501), "a\u0000b", "\ud800"]) {
      expect.soft((await submit(invalid)).status).toBe(400);
    }
  }
  expect(written).toHaveLength(3);
});

test("adjustment routes require a confirmed base and relay a stale result without retry", async () => {
  const calls: unknown[] = [];
  const rpc: MutationRpc = async (name, args) => {
    calls.push([name, args.p_expected_base_amount]);
    return { data: null, error: { message: "ADJUSTMENT_STALE" } };
  };
  const user = employeeMutation(rpc);
  const admin = managerMutation(rpc);
  for (const expected_base_amount of [undefined, null, "0", -1, 0.001, 0, 123.45]) {
    const payload = { withdrawal_id: id, expected_base_amount, target_amount: 600 };
    const expected = expected_base_amount === 0 || expected_base_amount === 123.45 ? 409 : 400;
    expect((await user("REQUEST_WITHDRAWAL_ADJUSTMENT", payload)).status).toBe(expected);
    expect((await admin("ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT", { ...payload, expense_location_id: null })).status).toBe(expected);
  }
  expect(calls).toEqual([0, 0, 123.45, 123.45].map(base => ["request_time_tracking_withdrawal_adjustment_checked", base]));
});

test("adjustment routes check the database target range and satang before RPC", async () => {
  let calls = 0;
  const rpc = async () => { calls++; return { data: { id, status: "approved" }, error: null }; };
  const user = employeeMutation(rpc);
  const admin = managerMutation(rpc);
  for (const [target_amount, status] of [[0,200],[0.01,200],[1e9,200],[-1,400],[0.009,400],[1e9+1,400]]) {
    const payload = { withdrawal_id: id, expected_base_amount: 1000, target_amount };
    expect.soft((await user("REQUEST_WITHDRAWAL_ADJUSTMENT", payload)).status).toBe(status);
    expect.soft((await admin("ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT", { ...payload, expense_location_id: null })).status).toBe(status);
  }
  expect(calls).toBe(6);
});

test("payroll preview requires matching deductions and a rounded numeric net", async () => {
  const valid = { grossPay: 100.60, deductions: 0.1, netBeforeRounding: 100.5, netPay: 101 };
  let data: unknown;
  const post = managerMutation(async () => ({ data, error: null }));
  for (const [preview, status] of [
    [valid, 200], [{ grossPay: 0.49, deductions: 0, netBeforeRounding: 0.49, netPay: 0 }, 200],
    [null, 503], [{ netPay: null }, 503], [{ ...valid, netPay: "101" }, 503],
    [{ ...valid, netPay: 100 }, 503], [{ ...valid, deductions: 0.2 }, 503],
  ] as const) {
    data = preview;
    const response = await post("PREVIEW_PAYROLL_SLIP", { user_id: id, month });
    expect.soft(response.status).toBe(status);
    if (status === 200) expect((await response.json()).preview).toEqual(preview);
  }
});

test("new payroll slip confirms the exact split or no payment for a zero net", async () => {
  const payment = { channel: "branch_and_transfer", expenseLocationId: id, transferAmount: 25, expectedSourceAmount: 100 };
  const allocation = { ...payment, contractVersion: 1, branchPaidAmount: 75 };
  const slip = { id, profile_id: id, month, net_pay: 100, status: "APPROVED" };
  const payload = { user_id: id, month, expected_net_pay: 100, payment };
  let calls = 0;
  let data: unknown = { ...slip, payment: allocation };
  const post = managerMutation(async () => { calls++; return { data, error: null }; });
  expect.soft((await post("CREATE_PAYROLL_SLIP", { ...payload, expected_net_pay: 100.25,
    payment: { ...payment, expectedSourceAmount: 100.25 } })).status).toBe(400);
  expect.soft(calls).toBe(0);
  expect((await post("CREATE_PAYROLL_SLIP", payload)).status).toBe(200);
  for (const invalid of [slip, { ...slip, payment: { ...allocation, transferAmount: 10, branchPaidAmount: 90 } },
    { ...slip, payment: allocation, status: "PENDING" }]) {
    data = invalid;
    expect.soft((await post("CREATE_PAYROLL_SLIP", payload)).status).toBe(503);
  }
  data = { ...slip, net_pay: 0, payment: allocation };
  expect.soft((await post("CREATE_PAYROLL_SLIP", { user_id: id, month, expected_net_pay: 0 })).status).toBe(503);
});

test("manager mutations confirm the right decision, deleted source and newly created payroll slip", async () => {
  const otherId = "a7310000-0000-4000-8000-000000000005";
  let data: unknown;
  const post = managerMutation(async () => ({ data, error: null }));
  const slip = { id: otherId, profile_id: id, month, net_pay: 0, status: "APPROVED" };
  const deletion = { sourceId: id, sourceType: "payroll_slip", status: "deleted" };
  for (const [action, payload, valid, invalid] of [
    ["ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT", { withdrawal_id: id, expected_base_amount: 1000, target_amount: 150, expense_location_id: null },
      { id: otherId, status: "approved" }, [null]],
    ["DECIDE_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id, status: "REJECTED" },
      { id, status: "rejected" }, [{ id, status: "approved" }, { id: otherId, status: "rejected" }]],
    ["DELETE_PAYROLL_SLIP", { slip_id: id, expected: expectedSlip }, deletion,
      [{ ...deletion, sourceId: otherId }, { ...deletion, sourceType: "transaction" }]],
    ["CREATE_PAYROLL_SLIP", { user_id: id, month, expected_net_pay: 0 }, slip,
      [null, { ...slip, profile_id: otherId }, { ...slip, month: "2026-09" }, { ...slip, net_pay: 1 }]],
  ] as const) {
    data = valid;
    const committed = await post(action, payload);
    expect(committed.status).toBe(200);
    expect(await committed.json()).toMatchObject({ success: true });
    for (data of invalid) {
      const uncertain = await post(action, payload);
      expect.soft(uncertain.status).toBe(503);
      expect.soft(await uncertain.json()).not.toHaveProperty("success");
    }
  }
});

test("manager approval confirms its decision and payment, including a valid replay", async () => {
  const branch = "a7310000-0000-4000-8000-000000000008";
  const payment = { channel: "branch_and_transfer", expenseLocationId: branch, transferAmount: "50.25", expectedSourceAmount: 150 };
  const allocation = { ...payment, contractVersion: 1, transferAmount: 50.25, branchPaidAmount: 99.75 };
  const approval = { sourceType: "payroll_slip", sourceId: id, status: "approved", payment: allocation };
  const replay = { status: "approved", replayed: true, payment: allocation };
  let data: unknown;
  const post = managerMutation(async () => ({ data, error: null }));
  for (const [receipt, status] of [
    [approval, 200],
    [replay, 200],
    [null, 503],
    [{ ...approval, status: "rejected" }, 503],
    [{ ...approval, sourceId: branch }, 503],
    [{ ...approval, payment: { ...allocation, transferAmount: 75 } }, 503],
    [{ ...replay, payment: { ...allocation, expenseLocationId: id } }, 503],
    [{ ...replay, sourceType: "payroll_slip", sourceId: branch }, 503],
  ] as const) {
    data = receipt;
    const response = await post("APPROVE_PAYROLL_SLIP", { slip_id: id, status: "APPROVED", payment });
    expect.soft(response.status).toBe(status);
    if (status === 200) expect(await response.json()).toEqual({ success: true, result: receipt });
  }
  for (const status of ["APPROVED", "REJECTED"] as const) {
    data = { sourceType: "payroll_slip", sourceId: id, status: status.toLowerCase() };
    expect((await post("APPROVE_PAYROLL_SLIP", { slip_id: id, status })).status).toBe(200);
  }
});

test("legacy branch changes only acknowledge a matching updated or unchanged result", async () => {
  const branch = "71000000-0000-4000-8000-000000000001";
  let data: unknown;
  const post = managerMutation(async () => ({ data, error: null }));
  for (const location of [branch, null]) {
    const payload = { source_type: "transaction", source_id: id, expense_location_id: location };
    const oldLocation = location ? null : branch;
    const result = { status: "updated", expenseLocationId: location, oldExpenseLocationId: oldLocation };
    for (const [receipt, status] of [
      [result, 200], [{ status: "unchanged" }, 200], [null, 503], [{}, 503],
      [{ ...result, status: "failed" }, 503], [{ ...result, expenseLocationId: oldLocation }, 503],
      [{ status: "updated" }, 503],
    ] as const) {
      data = receipt;
      const response = await post("CHANGE_EXPENSE_LOCATION", payload);
      expect.soft(response.status).toBe(status);
      if (status === 503) expect.soft(await response.json()).not.toHaveProperty("success");
    }
  }
});

test("payment changes reject text PostgreSQL cannot store before invoking RPC", async () => {
  let writes = 0;
  const post = managerMutation(async () => { writes++; return { data: null, error: null }; });
  const payment = { channel: "outside_system", expenseLocationId: null, transferAmount: null, expectedSourceAmount: 150 };
  for (const admin_comment of ["bad\u0000note", "\ud800"]) {
    const source = { source_type: "payroll_slip", source_id: id, admin_comment };
    expect.soft((await post("CHANGE_EXPENSE_LOCATION", { ...source, expense_location_id: null })).status).toBe(400);
    expect.soft((await post("CHANGE_PAYMENT_ALLOCATION", { ...source, payment })).status).toBe(400);
    expect.soft((await post("CREATE_DEBT", { user_id: id, effective_date: month + "-01", amount: 150,
      description: admin_comment })).status).toBe(400);
    expect.soft((await post("ADMIN_REQUEST_WITHDRAWAL", { user_id: id, effective_date: month + "-01",
      amount: 150, payment, admin_comment })).status).toBe(400);
    expect.soft((await post("APPROVE_TRANSACTION", { transaction_id: id, status: "REJECTED", admin_comment })).status).toBe(400);
    expect.soft((await post("CREATE_PAYROLL_SLIP", { user_id: id, month,
      expected_net_pay: 150, payment, admin_comment })).status).toBe(400);
  }
  expect(writes).toBe(0);
});

test("manager only confirms a payment change with the requested allocation", async () => {
  const payment = { channel: "outside_system", expenseLocationId: null, transferAmount: null, expectedSourceAmount: 150 };
  const allocation = { ...payment, contractVersion: 1, transferAmount: 0, branchPaidAmount: 0 };
  let data: unknown;
  const post = managerMutation(async () => ({ data, error: null }));
  for (const [receipt, status] of [
    [{ status: "updated", payment: allocation }, 200],
    [{ status: "updated", payment: { ...allocation, expectedSourceAmount: 100 } }, 503],
    [{ status: "updated", payment: { ...allocation, branchPaidAmount: 150 } }, 503],
    [{ status: "updated", payment: null }, 503],
  ] as const) {
    data = receipt;
    const response = await post("CHANGE_PAYMENT_ALLOCATION", { source_type: "transaction", source_id: id, payment });
    expect.soft(response.status).toBe(status);
  }
});

test("manager debt creation rejects amounts smaller than one satang before writing", async () => {
  let writes = 0;
  let data: unknown = { id, status: "approved" };
  const post = managerMutation(async () => { writes++; return { data, error: null }; });
  const values = { user_id: id, effective_date: month + "-01", description: "รายการทดสอบ" };
  expect((await post("CREATE_DEBT", { ...values, amount: 0.01 })).status).toBe(200);
  expect((await post("CREATE_DEBT", { ...values, amount: 0.009 })).status).toBe(400);
  expect(writes).toBe(1);
  data = null;
  expect((await post("CREATE_DEBT", { ...values, amount: 100 })).status).toBe(503);
});

for (const endpoint of ["user", "admin"] as const) for (const [code, message, status] of [
  ["P0001", "INVALID_AMOUNT", 400], ["P0001", "Forbidden", 403],
  ["PGRST000", "private database connection failure", 503],
  ["08006", "private database connection failure", 503],
  ["PGRST003", "private database pool timeout", 504],
] as const) test(`${endpoint} POST classifies returned ${code}/${status} without exposing internals`, async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    `src/app/api/lanflow/time-tracking/${endpoint}/route.ts`,
    dependencies(async () => ({ data: null, error: { code, message } })),
  );
  const response = await route.POST(new NextRequest(`http://localhost/api/lanflow/time-tracking/${endpoint}`, {
    method: "POST", body: JSON.stringify({ action: "DELETE_TRANSACTION", payload: withdrawalDelete }),
  }));
  expect(response.status).toBe(status);
  expect((await response.json()).error).not.toContain("private database");
});

test("document Route renders saved details when optional source metadata is malformed", async () => {
  const source = {
    id, profile_id: id, month: "2026-10", status: "APPROVED", cancelled_at: null,
    created_at: "2026-11-01T00:00:00Z", total_days: 10, daily_wage: 500,
    gross_pay: 5000, total_deductions: 1000, net_pay: 4000, approved_by: null,
    slip_data: { outstandingSources: {}, transactions: [
      { id: "legacy", type: "DEBT", status: "APPROVED", amount: 1000,
        effective_date: "2026-10-05", description: "ค่าซ่อมรถ" },
    ] },
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route")>(
    "src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route.ts",
    { "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { from: (table: string) => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({
        data: table === "payroll_slips" ? source : { name: "พนักงาน", daily_wage: 500 }, error: null,
      }) };
      return query;
    } } }) } },
  );
  const response = await route.GET(new NextRequest(`http://localhost/api/lanflow/time-tracking/documents/payroll/${id}`), {
    params: Promise.resolve({ sourceType: "payroll", id }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.sourceRows).toEqual([{
    id: "legacy", label: "หนี้", dateLabel: "5 ต.ค. 2569", description: "ค่าซ่อมรถ", amount: 1000,
  }]);
  expect(body).not.toHaveProperty("deductionRows");
});

test("document Route keeps cancelled legacy debt out of an otherwise normal slip", async () => {
  const source = {
    id, profile_id: id, month: "2026-10", status: "APPROVED", cancelled_at: null,
    created_at: "2026-11-01T00:00:00Z", total_days: 20, daily_wage: 500,
    gross_pay: 10_000, total_deductions: 0, net_pay: 10_000, approved_by: null,
    slip_data: { transactions: [
      { id: "cancelled-debt", type: "DEBT", status: "APPROVED", amount: 1000,
        effective_date: "2026-10-05", cancelled_at: "2026-10-10T00:00:00Z" },
    ], outstandingAdjustments: { beforeDeductions: 0, deductedThisSlip: 0, remainingAfterDeductions: 0 } },
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route")>(
    "src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route.ts",
    { "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: { from: (table: string) => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({
        data: table === "payroll_slips" ? source : { name: "พนักงาน", daily_wage: 500 }, error: null,
      }) };
      return query;
    } } }) } },
  );
  const response = await route.GET(new NextRequest(`http://localhost/api/lanflow/time-tracking/documents/payroll/${id}`), {
    params: Promise.resolve({ sourceType: "payroll", id }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.sourceRows).toEqual([]);
  expect(body.summary).toEqual([
    { label: "ค่าแรงรวม", value: "10,000.00 บาท" },
    { label: "เงินเดือนสุทธิที่ต้องจ่าย", value: "10,000.00 บาท" },
  ]);
});

for (const rpcName of ["get_time_payroll_user_totals", "get_time_payroll_attendance_month"]) {
  test(`withdrawal document preserves authentication failures in ${rpcName}`, async () => {
    const source = { id, profile_id: id, type: "WITHDRAWAL", status: "APPROVED", cancelled_at: null,
      effective_date: "2026-10-05", created_at: "2026-10-05T00:00:00Z", approved_by: null,
      amount: 1000, remaining_amount: 0 };
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route")>(
      "src/app/api/lanflow/time-tracking/documents/[sourceType]/[id]/route.ts",
      { "@/lib/server/auth": { requireAuth: async () => ({ ok: true, supabase: {
        from: (table: string) => {
          const query = { select: () => query, eq: () => query, maybeSingle: async () => ({
            data: table === "financial_transactions" ? source : { name: "พนักงาน", daily_wage: 500 }, error: null,
          }) };
          return query;
        },
        rpc: async (name: string) => ({ data: { mode: "EXCEPTIONS" },
          error: name === rpcName ? { message: "Authentication required" } : null }),
      } }) } },
    );
    const response = await route.GET(new NextRequest(`http://localhost/api/lanflow/time-tracking/documents/withdrawal/${id}`), {
      params: Promise.resolve({ sourceType: "withdrawal", id }),
    });
    expect(response.status).toBe(401);
    expect((await response.json()).error).toContain("เข้าสู่ระบบ");
  });
}

for (const [action, payload] of [
  ["REQUEST_WITHDRAWAL", { amount: 1200 }],
  ["REQUEST_WITHDRAWAL_ADJUSTMENT", { withdrawal_id: id, expected_base_amount: 1000, target_amount: 1200 }],
  ["WITHDRAW_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id }],
  ["DELETE_TRANSACTION", withdrawalDelete],
] as const) test(`employee ${action} converts an unexpected RPC exception into redacted JSON`, async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts",
    dependencies(async () => { throw new Error("private time tracking transport failure"); }),
  );
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/user", {
    method: "POST", body: JSON.stringify({ action, payload }),
  }));
  expect(response.status).toBe(500);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toMatchObject({ error: "ดำเนินการข้อมูลเวลาและเงินเดือนไม่สำเร็จ" });
});

test("returned business errors retain their status and validation stops before the RPC", async () => {
  let calls = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts",
    dependencies(async () => { calls++; return { data: null, error: { message: "ADJUSTMENT_PENDING_EXISTS" } }; }),
  );
  const invalid = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/user", {
    method: "POST", body: JSON.stringify({ action: "REQUEST_WITHDRAWAL_ADJUSTMENT", payload: { withdrawal_id: id, expected_base_amount: 1000, target_amount: "1200" } }),
  }));
  expect(invalid.status).toBe(400);
  expect(calls).toBe(0);
  const conflict = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/user", {
    method: "POST", body: JSON.stringify({ action: "REQUEST_WITHDRAWAL_ADJUSTMENT", payload: { withdrawal_id: id, expected_base_amount: 1000, target_amount: 1200 } }),
  }));
  expect(conflict.status).toBe(409);
  expect((await conflict.json()).error).toContain("รออนุมัติ");
  expect(calls).toBe(1);
});

test("employee route preserves an authentication failure returned after waiting in an RPC", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts",
    dependencies(async () => ({ data: null, error: { message: "Authentication required" } })),
  );
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/user", {
    method: "POST", body: JSON.stringify({ action: "REQUEST_WITHDRAWAL_ADJUSTMENT", payload: { withdrawal_id: id, expected_base_amount: 1000, target_amount: 1200 } }),
  }));
  expect(response.status).toBe(401);
  expect((await response.json()).error).toContain("เข้าสู่ระบบ");
});

for (const endpoint of ["user", "admin"] as const) for (const [message, status] of [
  ["Authentication required", 401], ["Forbidden", 403], ["private database transport failure", 500],
] as const) test(`${endpoint} GET preserves the ${status} result after route authentication`, async () => {
  const empty = { data: [], error: null };
  const query = {
    select: () => query, eq: () => query, in: () => query, is: () => query,
    gt: () => query, order: () => query, limit: () => Promise.resolve(empty), range: () => Promise.resolve(empty),
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    `src/app/api/lanflow/time-tracking/${endpoint}/route.ts`,
    { "@/lib/server/auth": { requireAuth: async () => ({
      ok: true, auth: { sub: id, canManageTimePayroll: true },
      supabase: { from: () => query, rpc: async (name: string) => ({ data: null, error:
        name === (endpoint === "user" ? "get_withdrawal_adjustment_summaries" : "get_time_payroll_manager_overview")
          ? { message } : null }), },
    }) } },
  );
  const response = await route.GET(new NextRequest(`http://localhost/api/lanflow/time-tracking/${endpoint}`));
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body.error).toEqual(expect.any(String));
  expect(body.error).not.toContain("private database");
  if (status === 401) expect(body.error).toContain("เข้าสู่ระบบ");
  if (status === 403) expect(body.error).toContain("สิทธิ์");
});


test("manager payment routes acknowledge exact cash with PostgreSQL decimal metadata", async () => {
  const { billPayment } = await import("../src/lib/currency/payment");
  const branch = "a7310000-0000-4000-8000-000000000001";
  const currencyPayment = { ...billPayment("mixed", 10_000, 4_000.01, 650.1234, 5000), rateRevision: 1 };
  const payment = { channel: "branch_and_transfer", expenseLocationId: branch, transferAmount: 0,
    expectedSourceAmount: 10_000, currencyPayment };
  const databaseCash = { ...currencyPayment, kipBeforeRounding: 3900733.898766, roundingDifference: -733.898766 };
  const allocation = { ...payment, contractVersion: 1, branchPaidAmount: 10_000, currencyPayment: databaseCash };

  for (const [action, payload, base] of [
    ["ADMIN_REQUEST_WITHDRAWAL", { user_id: id, amount: 10_000, effective_date: "2026-10-02", payment }, { id, status: "approved" }],
    ["APPROVE_PAYROLL_SLIP", { slip_id: id, status: "APPROVED", payment }, { sourceId: id, sourceType: "payroll_slip", status: "approved" }],
    ["CREATE_PAYROLL_SLIP", { user_id: id, month, expected_net_pay: 10_000, payment }, { id, profile_id: id, month, net_pay: 10_000, status: "APPROVED" }],
    ["CHANGE_PAYMENT_ALLOCATION", { source_type: "payroll_slip", source_id: id, payment }, { status: "updated" }],
  ] as const) {
    let calls = 0;
    const post = managerMutation(async () => {
      calls++;
      return { data: { ...base, payment: allocation }, error: null };
    });
    expect.soft((await post(action, payload)).status, action).toBe(200);
    expect.soft((await post(action, { ...payload, payment: { ...payment, expenseLocationId: [branch] } })).status, action).toBe(400);
    expect.soft(calls, action).toBe(1);
  }
});
