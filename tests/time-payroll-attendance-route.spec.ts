import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { loadSourceModule } from "./helpers/load-source-module";
import type { AttendanceMonthDto } from "../src/lib/time-tracking/attendance-contract";
const id = "7ef10000-0000-4000-8000-000000000041";

for (const action of ["replace", "correct"] as const) for (const [status, body] of [
  [400, "invalid JSON"], [200, "invalid JSON"], [200, "null"],
] as const) test(`${action} attendance keeps HTTP ${status} result when response is ${body}`, async () => {
  let reads = 0;
  const locks: boolean[] = [];
  const notices: string[] = [];
  const { createEmployeeAttendanceActions } = loadSourceModule<typeof import("../src/components/time-tracking/employee/employee-attendance-actions")>(
    "src/components/time-tracking/employee/employee-attendance-actions.ts", {
      "@/lib/auth-fetch": { authFetch: async () => new Response(body, { status }) },
      sonner: { toast: { success: (message: string) => notices.push(message) } },
    },
  );
  const attendance: AttendanceMonthDto = { month: "2026-10", revision: "b".repeat(32), mode: "EXCEPTIONS",
    workdayEndTime: "16:00", eligibleThrough: "2026-10-31", periods: [], exceptions: [],
    summary: { fullDays: 0, halfDays: 0, offDays: 0, paidDays: 0, grossPay: 0 } };
  const actions = createEmployeeAttendanceActions({ online: true, canConfigure: true, attendance,
    managedUserId: id, setMutation: next => { locks.push(next); return true; },
    loadData: async () => { reads++; } });
  const result = await (action === "replace" ? actions.replaceAttendanceExceptions([], attendance.revision)
    : actions.correctPayrollPeriodStart(id, "2026-10-01"));
  expect(locks).toEqual([true, false]);
  if (status === 200) {
    expect(result).toBeNull();
    expect(reads).toBe(1);
    expect(notices).toHaveLength(1);
  } else {
    expect(result).toEqual(expect.any(String));
    expect(reads).toBe(0);
    expect(notices).toHaveLength(0);
  }
});

for (const expected of [undefined,"invalid","b".repeat(32)]) test(`attendance route checks and forwards revision ${expected ?? "missing"}`, async () => {
  let called = false;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", { "@/lib/server/auth": {
      requireAuth: async () => ({ ok: true, auth: { sub: id, canManageTimePayroll: true }, supabase: {
        rpc: async (name: string, args: Record<string, unknown>) => {
          called = true;
          expect(name).toBe("replace_time_payroll_attendance_exceptions");
          expect(args.p_expected_revision).toBe(expected);
          return { data: null, error: { message: "ATTENDANCE_STALE" } };
        },
      } }),
    } },
  );
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/admin", {
    method: "POST", body: JSON.stringify({ action: "REPLACE_ATTENDANCE_EXCEPTIONS",
      payload: { user_id: id, month: "2026-10", selections: [], expected_revision: expected } }),
  }));
  expect(response.status).toBe(expected?.length === 32 ? 409 : 400);
  expect(called).toBe(expected?.length === 32);
  if (called) expect(await response.json()).toMatchObject({ code: "ATTENDANCE_STALE", error: "ข้อมูลเปลี่ยน กรุณาโหลดใหม่" });
});

const periodId = "7ef10000-0000-4000-8000-000000000042";
const totals = { deductionsChanged: false, oldOpenDeduction: 0, newOpenDeduction: 0 };
const selectedEffectiveOn = "2026-10-01";
const period = { profileId: id, action: "ENABLE", selectedEffectiveOn, activationOn: selectedEffectiveOn };
const selection = { date: selectedEffectiveOn, status: "OFF" };
const attendancePayload = { user_id: id, month: "2026-10", selections: [selection], expected_revision: "b".repeat(32) };

async function submitAttendance(action: string, payload: unknown, data: unknown) {
  const calls: Record<string, unknown>[] = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", { "@/lib/server/auth": {
      requireAuth: async () => ({ ok: true, auth: { sub: id, role: "super_admin", canManageTimePayroll: true }, supabase: {
        rpc: async (_name: string, args: Record<string, unknown>) => {
          calls.push(args);
          return { data, error: null };
        },
      } }),
    } },
  );
  const response = await route.POST(new NextRequest("http://localhost/api/lanflow/time-tracking/admin", {
    method: "POST", body: JSON.stringify({ action, payload }),
  }));
  return { response, calls };
}

for (const [action, payload, receipt, mismatch] of [
  ["REPLACE_ATTENDANCE_EXCEPTIONS", attendancePayload, { month: "2026-10", changed: 1, ...totals },
    [{ month: "2026-09" }, { changed: 0 }, { deductionsChanged: true, newOpenDeduction: null }]],
  ["CORRECT_PAYROLL_PERIOD_START", { user_id: id, period_id: periodId, start_on: selectedEffectiveOn },
    { profileId: id, periodId, newStartOn: selectedEffectiveOn, ...totals },
    [{ profileId: periodId }, { periodId: id }, { newStartOn: "2026-09-30" }, { oldOpenDeduction: -1 }]],
  ["SET_PAYROLL_ACTIVE_PERIOD", { user_id: id, action: "ENABLE", effective_date: selectedEffectiveOn },
    { ...period, scheduled: false }, [{ profileId: periodId }, { action: "END" }, { selectedEffectiveOn: "2026-10-02" }]],
  ["CANCEL_PAYROLL_ACTIVE_PERIOD_SCHEDULE", { user_id: id }, { ...period, cancelled: true },
    [{ profileId: periodId }, { cancelled: false }]],
  ["UPDATE_TIME_PAYROLL_CONFIG", { workday_end_time: "16:30" },
    { workdayEndTime: "17:00", pendingWorkdayEndTime: "16:30", pendingEffectiveDate: "2026-10-02" },
    [{ pendingWorkdayEndTime: "17:00" }, { pendingEffectiveDate: null }]],
] as const) test(`attendance confirms only matching RPC results for ${action}`, async () => {
  const valid = await submitAttendance(action, payload, receipt);
  expect(valid.response.status).toBe(200);
  expect(valid.calls).toHaveLength(1);
  for (const data of [null, ...mismatch.map(fields => ({ ...receipt, ...fields }))]) {
    const { response } = await submitAttendance(action, payload, data);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).not.toHaveProperty("success");
  }
});

test("attendance rejects invalid cutoff times before calling the database", async () => {
  for (const time of ["24:00", "09:60", "9:00", "16:30:00", ""]) {
    const { response, calls } = await submitAttendance("UPDATE_TIME_PAYROLL_CONFIG", { workday_end_time: time }, null);
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  }
});

test("attendance stores only date and status in the audit selections", async () => {
  const { response, calls } = await submitAttendance("REPLACE_ATTENDANCE_EXCEPTIONS",
    { ...attendancePayload, selections: [{ ...selection, extra: "unrelated" }] },
    { month: "2026-10", changed: 1, ...totals });
  expect(response.status).toBe(200);
  expect(calls[0].p_selections).toEqual([selection]);
});
