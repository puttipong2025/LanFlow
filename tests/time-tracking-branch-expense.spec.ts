import { expect, request as playwrightRequest, test } from "@playwright/test";
import { confirmedTransaction } from "./helpers/confirmed-payroll-transaction";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const password = process.env.TEST_PASSWORD || "password123";
const adminId = "00000000-0000-4000-8000-000000000002";

function serviceClient() {
  expect(serviceRoleKey).toBeTruthy();
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function bangkokDate(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

async function createEmployee(suffix: string) {
  const service = serviceClient();
  const phone = `+669${String(Date.now()).slice(-7)}${suffix}`.slice(0, 12);
  const created = await service.auth.admin.createUser({
    phone,
    password,
    phone_confirm: true,
    user_metadata: { name: `ทดสอบค่าใช้จ่าย ${suffix}` },
  });
  expect(created.error).toBeNull();
  const profileId = created.data.user!.id;
  const profile = await service.from("profiles").upsert({
    id: profileId,
    phone,
    name: `ทดสอบค่าใช้จ่าย ${suffix}`,
    role: "user",
    is_active: true,
    daily_wage: 500,
    can_access_super_admin_features: false,
  });
  expect(profile.error).toBeNull();
  return profileId;
}

async function deleteEmployee(profileId: string) {
  const service = serviceClient();
  await service.from("time_tracking_resume_schedules").delete().eq("profile_id", profileId);
  await service.from("time_tracking_audit_logs").delete().eq("record_id", profileId);
  await service.from("time_tracking_audit_logs").delete().eq("admin_id", profileId);
  await service.from("admin_account_audit_logs").delete().eq("target_user_id", profileId);
  await service.from("admin_account_audit_logs").delete().eq("actor_user_id", profileId);
  await service.from("financial_transactions").delete().eq("profile_id", profileId);
  await service.from("time_segments").delete().eq("profile_id", profileId);
  await service.from("payroll_slips").delete().eq("profile_id", profileId);
  const profile = await service.from("profiles").delete().eq("id", profileId);
  expect(profile.error).toBeNull();
  const auth = await service.auth.admin.deleteUser(profileId);
  expect(auth.error).toBeNull();
}

test.describe("Time Tracking branch expense @time-tracking", () => {
  test.use({ storageState: "playwright/.auth/super_admin.json" });

  test("approved withdrawal derives one expense and permanent deletion removes both source and expense", async ({ request }) => {
    const employeeId = await createEmployee("3");
    try {
      const me = await (await request.get("/api/auth/me")).json() as {
        profile: { locationIds: string[] };
      };
      const locationId = me.profile.locationIds[0];
      expect(locationId).toBeTruthy();
      const amount = 10_000 + (Date.now() % 1_000);

      const created = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "ADMIN_REQUEST_WITHDRAWAL",
        payload: {
          user_id: employeeId,
          amount,
          effective_date: bangkokDate(),
          payment: {
            channel: "branch_and_transfer",
            expenseLocationId: locationId,
            transferAmount: "0",
            expectedSourceAmount: amount,
          },
        },
      } });
      expect(created.ok(), await created.text()).toBeTruthy();
      const sourceId = ((await created.json()).result as { id: string }).id;

      const service = serviceClient();
      const initiallyCentral = await service
        .from("financial_transactions")
        .select("status, expense_location_id")
        .eq("id", sourceId)
        .single();
      expect(initiallyCentral.error).toBeNull();
      expect(initiallyCentral.data).toEqual({ status: "APPROVED", expense_location_id: locationId });

      const feed = await request.get(
        `/api/lanflow/income-expense/feed?locationId=${locationId}&from=${bangkokDate()}&to=${bangkokDate()}`,
      );
      expect(feed.ok()).toBeTruthy();
      const rows = (await feed.json()).rows as Array<{
        relationSourceId?: string;
        relationSourceType?: string;
        cost?: number;
      }>;
      expect(rows).toContainEqual(expect.objectContaining({
        relationSourceType: "time_tracking_withdrawal",
        relationSourceId: sourceId,
        cost: amount,
      }));

      const changedToCentral = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CHANGE_PAYMENT_ALLOCATION",
        payload: {
          source_type: "transaction",
          source_id: sourceId,
          payment: {
            channel: "outside_system",
            expenseLocationId: null,
            transferAmount: null,
            expectedSourceAmount: amount,
          },
          admin_comment: "",
        },
      } });
      expect(changedToCentral.ok(), await changedToCentral.text()).toBeTruthy();
      const centralFeed = await request.get(
        `/api/lanflow/income-expense/feed?locationId=${locationId}&from=${bangkokDate()}&to=${bangkokDate()}`,
      );
      const centralRows = (await centralFeed.json()).rows as Array<{ relationSourceId?: string }>;
      expect(centralRows.some((row) => row.relationSourceId === sourceId)).toBeFalsy();

      const changedBackToBranch = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CHANGE_PAYMENT_ALLOCATION",
        payload: {
          source_type: "transaction",
          source_id: sourceId,
          payment: {
            channel: "branch_and_transfer",
            expenseLocationId: locationId,
            transferAmount: "0",
            expectedSourceAmount: amount,
          },
        },
      } });
      expect(changedBackToBranch.ok(), await changedBackToBranch.text()).toBeTruthy();

      const deleted = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "DELETE_TRANSACTION",
        payload: await confirmedTransaction(service, sourceId),
      } });
      expect(deleted.ok()).toBeTruthy();

      const afterDelete = await request.get(
        `/api/lanflow/income-expense/feed?locationId=${locationId}&from=${bangkokDate()}&to=${bangkokDate()}`,
      );
      const afterRows = (await afterDelete.json()).rows as Array<{ relationSourceId?: string }>;
      expect(afterRows.some((row) => row.relationSourceId === sourceId)).toBeFalsy();
    } finally {
      await deleteEmployee(employeeId);
    }
  });

  test("approves a zero-net current-month slip without creating an expense", async ({ request }) => {
    const employeeId = await createEmployee("4");
    try {
      const month = bangkokDate().slice(0, 7);
      const created = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CREATE_PAYROLL_SLIP",
        payload: {
          user_id: employeeId,
          month,
          expected_net_pay: 0,
        },
      } });
      expect(created.ok(), await created.text()).toBeTruthy();
      const slip = (await created.json()).slip as { id: string; net_pay: number };
      expect(Number(slip.net_pay)).toBe(0);

      const service = serviceClient();
      const approvedSlip = await service
        .from("payroll_slips")
        .select("status, expense_location_id, month, net_pay, payment_revision")
        .eq("id", slip.id)
        .single();
      expect(approvedSlip.error).toBeNull();
      expect(approvedSlip.data).toMatchObject({
        status: "APPROVED",
        expense_location_id: null,
      });

      const deleted = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "DELETE_PAYROLL_SLIP",
        payload: { slip_id: slip.id, expected: approvedSlip.data },
      } });
      expect(deleted.ok()).toBeTruthy();
    } finally {
      await deleteEmployee(employeeId);
    }
  });

  test("positive payroll can move between central outside payment and a branch expense", async ({ request }) => {
    const employeeId = await createEmployee("7");
    try {
      const approvalDate = bangkokDate();
      const workDate = bangkokDate(-1);
      const month = workDate.slice(0, 7);
      const work = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "SET_PAYROLL_ACTIVE_PERIOD",
        payload: { user_id: employeeId, action: "ENABLE", effective_date: workDate },
      } });
      expect(work.ok(), await work.text()).toBeTruthy();

      const previewResponse = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "PREVIEW_PAYROLL_SLIP",
        payload: { user_id: employeeId, month },
      } });
      expect(previewResponse.ok(), await previewResponse.text()).toBeTruthy();
      const preview = (await previewResponse.json()).preview as { netPay: number };
      const expectedNetPay = Number(preview.netPay);
      expect(expectedNetPay).toBeGreaterThan(0);

      const created = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CREATE_PAYROLL_SLIP",
        payload: {
          user_id: employeeId,
          month,
          expected_net_pay: expectedNetPay,
          payment: {
            channel: "outside_system",
            expenseLocationId: null,
            transferAmount: null,
            expectedSourceAmount: expectedNetPay,
          },
        },
      } });
      expect(created.ok(), await created.text()).toBeTruthy();
      const slip = (await created.json()).slip as { id: string; net_pay: number };
      expect(Number(slip.net_pay)).toBeGreaterThan(0);

      const service = serviceClient();
      const initiallyCentral = await service
        .from("payroll_slips")
        .select("status, expense_location_id")
        .eq("id", slip.id)
        .single();
      expect(initiallyCentral.error).toBeNull();
      expect(initiallyCentral.data).toEqual({ status: "APPROVED", expense_location_id: null });

      const me = await (await request.get("/api/auth/me")).json() as {
        profile: { locationIds: string[] };
      };
      for (const locationId of me.profile.locationIds) {
        const feed = await request.get(
          `/api/lanflow/income-expense/feed?locationId=${locationId}&from=${approvalDate}&to=${approvalDate}`,
        );
        expect(feed.ok()).toBeTruthy();
        const rows = (await feed.json()).rows as Array<{ relationSourceId?: string }>;
        expect(rows.some((row) => row.relationSourceId === slip.id)).toBeFalsy();
      }

      const branchId = me.profile.locationIds[0];
      expect(branchId).toBeTruthy();
      const changedToBranch = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CHANGE_PAYMENT_ALLOCATION",
        payload: {
          source_type: "payroll_slip",
          source_id: slip.id,
          payment: {
            channel: "branch_and_transfer",
            expenseLocationId: branchId,
            transferAmount: "0",
            expectedSourceAmount: Number(slip.net_pay),
          },
          admin_comment: "",
        },
      } });
      expect(changedToBranch.ok(), await changedToBranch.text()).toBeTruthy();
      const branchFeed = await request.get(
        `/api/lanflow/income-expense/feed?locationId=${branchId}&from=${approvalDate}&to=${approvalDate}`,
      );
      const branchRows = (await branchFeed.json()).rows as Array<{ relationSourceId?: string; relationSourceType?: string }>;
      expect(branchRows).toContainEqual(expect.objectContaining({
        relationSourceId: slip.id,
        relationSourceType: "payroll_slip",
      }));

      const changedBackToCentral = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CHANGE_PAYMENT_ALLOCATION",
        payload: {
          source_type: "payroll_slip",
          source_id: slip.id,
          payment: {
            channel: "outside_system",
            expenseLocationId: null,
            transferAmount: null,
            expectedSourceAmount: Number(slip.net_pay),
          },
        },
      } });
      expect(changedBackToCentral.ok(), await changedBackToCentral.text()).toBeTruthy();
    } finally {
      await deleteEmployee(employeeId);
    }
  });

  test("approves a withdrawal as an outside-system central payment without deriving an expense", async ({ request }) => {
    const employeeId = await createEmployee("6");
    try {
      const created = await request.post("/api/lanflow/time-tracking/admin", { data: {
        action: "ADMIN_REQUEST_WITHDRAWAL",
        payload: {
          user_id: employeeId,
          amount: 321,
          effective_date: bangkokDate(),
          payment: {
            channel: "outside_system",
            expenseLocationId: null,
            transferAmount: null,
            expectedSourceAmount: 321,
          },
        },
      } });
      expect(created.ok(), await created.text()).toBeTruthy();
      const sourceId = ((await created.json()).result as { id: string }).id;

      const service = serviceClient();
      const stored = await service
        .from("financial_transactions")
        .select("status, expense_location_id")
        .eq("id", sourceId)
        .single();
      expect(stored.error).toBeNull();
      expect(stored.data).toEqual({ status: "APPROVED", expense_location_id: null });

      const me = await (await request.get("/api/auth/me")).json() as {
        profile: { locationIds: string[] };
      };
      for (const locationId of me.profile.locationIds) {
        const feed = await request.get(
          `/api/lanflow/income-expense/feed?locationId=${locationId}&from=${bangkokDate()}&to=${bangkokDate()}`,
        );
        expect(feed.ok()).toBeTruthy();
        const rows = (await feed.json()).rows as Array<{ relationSourceId?: string }>;
        expect(rows.some((row) => row.relationSourceId === sourceId)).toBeFalsy();
      }
    } finally {
      await deleteEmployee(employeeId);
    }
  });
});

test.describe("Time Tracking permission matrix @time-tracking", () => {
  test("normal admin has user-level access and cannot call manager API", async ({ browser }) => {
    const context = await browser.newContext({
      storageState: "playwright/.auth/admin.json",
    });
    const page = await context.newPage();
    try {
      const response = await page.request.get("/api/lanflow/time-tracking/admin");
      expect(response.status()).toBe(403);

      await page.goto("/");
      await page.getByRole("button", { name: "เวลาและเงินเดือน" }).click();
      await expect(page.getByRole("heading", { name: "ระบบเวลาและเงินเดือน (ของตนเอง)" })).toBeVisible();
      await expect(page.getByRole("button", { name: "เริ่มนับเวลา" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "หยุดงาน" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "ขอเบิกเงินตนเอง" })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("system-manager capability gets the same module and active-location rights as super admin", async () => {
    const service = serviceClient();
    const profileUpdate = await service
      .from("profiles")
      .update({ can_access_super_admin_features: true })
      .eq("id", adminId);
    expect(profileUpdate.error).toBeNull();

    const employeeId = await createEmployee("5");
    const managerRequest = await playwrightRequest.newContext({
      baseURL: "http://127.0.0.1:3000",
      storageState: "playwright/.auth/admin.json",
    });
    try {
      const dashboard = await managerRequest.get("/api/lanflow/time-tracking/admin");
      expect(dashboard.ok(), await dashboard.text()).toBeTruthy();

      const allLocations = await service
        .from("locations")
        .select("id")
        .eq("is_active", true)
        .order("id");
      expect(allLocations.error).toBeNull();
      const locationId = allLocations.data?.at(-1)?.id;
      expect(locationId).toBeTruthy();

      const created = await managerRequest.post("/api/lanflow/time-tracking/admin", { data: {
        action: "ADMIN_REQUEST_WITHDRAWAL",
        payload: {
          user_id: employeeId,
          amount: 99,
          effective_date: bangkokDate(),
          payment: {
            channel: "outside_system",
            expenseLocationId: null,
            transferAmount: null,
            expectedSourceAmount: 99,
          },
        },
      } });
      expect(created.ok()).toBeTruthy();
      const sourceId = ((await created.json()).result as { id: string }).id;

      const initiallyCentral = await service
        .from("financial_transactions")
        .select("status, expense_location_id")
        .eq("id", sourceId)
        .single();
      expect(initiallyCentral.error).toBeNull();
      expect(initiallyCentral.data).toEqual({ status: "APPROVED", expense_location_id: null });

      const changedToBranch = await managerRequest.post("/api/lanflow/time-tracking/admin", { data: {
        action: "CHANGE_PAYMENT_ALLOCATION",
        payload: {
          source_type: "transaction",
          source_id: sourceId,
          payment: {
            channel: "branch_and_transfer",
            expenseLocationId: locationId,
            transferAmount: "0",
            expectedSourceAmount: 99,
          },
        },
      } });
      expect(changedToBranch.ok(), await changedToBranch.text()).toBeTruthy();

      const deleted = await managerRequest.post("/api/lanflow/time-tracking/admin", { data: {
        action: "DELETE_TRANSACTION",
        payload: await confirmedTransaction(service, sourceId),
      } });
      expect(deleted.ok()).toBeTruthy();
    } finally {
      await managerRequest.dispose();
      await service
        .from("profiles")
        .update({ can_access_super_admin_features: false })
        .eq("id", adminId);
      await deleteEmployee(employeeId);
    }
  });
});
