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

function payrollReadFixture(attendanceResponse: unknown, totalsResponse: unknown, sourceFields?: Record<string, unknown>) {
  return { "@/lib/server/auth": { requireAuth: async () => ({
    ok: true, auth: { sub: id }, supabase: {
      from: (table: string) => {
        const source = { id, profile_id: id, type: "WITHDRAWAL", status: "PENDING", cancelled_at: null,
          effective_date: month + "-05", created_at: month + "-05T00:00:00Z", approved_by: null,
          amount: 5, remaining_amount: 5, ...sourceFields };
        const query = { select: () => query, eq: () => query, in: () => query, is: () => query,
          gt: () => query, order: () => query, limit: () => Promise.resolve({ data: [], error: null }),
          range: async () => ({ data: [], error: null }),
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

test("payroll read routes reject missing or mis-scoped calculations and preserve valid zero values", async () => {
  for (const [attendanceResponse, totalsResponse, status] of [
    [attendance, totals, 200],
    [attendance, null, 500],
    [{ ...attendance, summary: {} }, totals, 500],
    [{ ...attendance, month: "2026-09" }, totals, 500],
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

const dependencies = (rpc: () => Promise<unknown>) => ({
  "@/lib/server/auth": {
    requireAuth: async () => ({ ok: true, auth: { sub: id, canManageTimePayroll: true }, supabase: { rpc } }),
  },
});

function employeeMutation(rpc: () => Promise<unknown>, requireAuth = dependencies(rpc)["@/lib/server/auth"].requireAuth) {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts", { "@/lib/server/auth": { requireAuth } },
  );
  return (action: string, payload: object) => route.POST(new NextRequest("http://localhost/user", {
    method: "POST", body: JSON.stringify({ action, payload }),
  }));
}

test("employee mutations only confirm a matching database acknowledgement", async () => {
  const otherId = "a7310000-0000-4000-8000-000000000005";
  let data: unknown;
  const post = employeeMutation(async () => ({ data, error: null }));
  for (const [action, payload, valid, invalid] of [
    ["REQUEST_WITHDRAWAL", { amount: 150 }, { id, status: "pending" }, null],
    ["REQUEST_WITHDRAWAL_ADJUSTMENT", { withdrawal_id: id, target_amount: 150 }, { id: otherId, status: "pending" }, { id: otherId, status: "rejected" }],
    ["WITHDRAW_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id }, { id, status: "withdrawn" }, { id: otherId, status: "withdrawn" }],
    ["DELETE_TRANSACTION", { transaction_id: id }, { sourceId: id, sourceType: "transaction", status: "deleted" },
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

function managerMutation(rpc: () => Promise<unknown>) {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", dependencies(rpc),
  );
  return (action: string, payload: object) => route.POST(new NextRequest("http://localhost/admin", {
    method: "POST", body: JSON.stringify({ action, payload }),
  }));
}

test("manager mutations confirm the right decision, deleted source and newly created payroll slip", async () => {
  const otherId = "a7310000-0000-4000-8000-000000000005";
  let data: unknown;
  const post = managerMutation(async () => ({ data, error: null }));
  const slip = { id: otherId, profile_id: id, month, net_pay: 0, status: "APPROVED" };
  const deletion = { sourceId: id, sourceType: "payroll_slip", status: "deleted" };
  for (const [action, payload, valid, invalid] of [
    ["ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT", { withdrawal_id: id, target_amount: 150, expense_location_id: null },
      { id: otherId, status: "approved" }, [null]],
    ["DECIDE_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id, status: "REJECTED" },
      { id, status: "rejected" }, [{ id, status: "approved" }, { id: otherId, status: "rejected" }]],
    ["DELETE_PAYROLL_SLIP", { slip_id: id }, deletion,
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
    method: "POST", body: JSON.stringify({ action: "DELETE_TRANSACTION", payload: { transaction_id: id } }),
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
  ["REQUEST_WITHDRAWAL_ADJUSTMENT", { withdrawal_id: id, target_amount: 1200 }],
  ["WITHDRAW_WITHDRAWAL_ADJUSTMENT", { adjustment_id: id }],
  ["DELETE_TRANSACTION", { transaction_id: id }],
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
    method: "POST", body: JSON.stringify({ action: "REQUEST_WITHDRAWAL_ADJUSTMENT", payload: { withdrawal_id: id, target_amount: "1200" } }),
  }));
  expect(invalid.status).toBe(400);
  expect(calls).toBe(0);
  const conflict = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/user", {
    method: "POST", body: JSON.stringify({ action: "REQUEST_WITHDRAWAL_ADJUSTMENT", payload: { withdrawal_id: id, target_amount: 1200 } }),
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
    method: "POST", body: JSON.stringify({ action: "REQUEST_WITHDRAWAL_ADJUSTMENT", payload: { withdrawal_id: id, target_amount: 1200 } }),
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
