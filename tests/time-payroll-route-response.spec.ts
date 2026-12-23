import { expect, test } from "@playwright/test";

import { loadSourceModule } from "./helpers/load-source-module";

const diagnostic = 'relation "private.time_payroll_secret" does not exist';
const profileId = "00000000-0000-4000-8000-000000000003";

function resolvedQuery(error: { message: string } | null = null, data: unknown = [], orders?: string[]) {
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    gt: () => query,
    order: (column: string, { ascending }: { ascending: boolean }) => {
      orders?.push(`${column}:${ascending}`);
      return query;
    },
    limit: () => query,
    range: () => query,
    then: (resolve: (value: { data: unknown; error: { message: string } | null }) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve({ data, error }).then(resolve, reject),
  };
  return query;
}

function routeDependencies({
  queryError = null,
  audit,
  pageRows,
}: {
  queryError?: { message: string } | null;
  audit?: { rows: unknown; orders: string[] };
  pageRows?: unknown[][];
} = {}) {
  let pageRead = 0;
  const supabase = {
    from: (table: string) => table === "time_tracking_audit_logs" && audit
      ? resolvedQuery(queryError, audit.rows, audit.orders) : resolvedQuery(queryError),
    rpc: async () => ({ data: [], error: null }),
  };
  return {
    "@/lib/server/auth": {
      requireAuth: async () => ({
        ok: true,
        auth: {
          sub: profileId,
          role: "super_admin",
          locationIds: [],
          canManageTimePayroll: true,
          canAccessSystemManager: true,
        },
        supabase,
      }),
    },
    "@/lib/supabase-pages": {
      readAllSupabaseRows: async () => {
        if (pageRows) return pageRows[pageRead++] ?? [];
        throw new Error(diagnostic);
      },
    },
  };
}

test("time/payroll summary keeps inactive branch admins available for retained audit history", async () => {
  const historicalActor = {
    id: "b4fe8fc2-d74b-45a7-9bb5-1dac3058f839",
    name: "อดีตผู้จัดการเงินเดือน",
    phone: "0800000000",
    daily_wage: 500,
    role: "admin",
    is_active: false,
    can_access_super_admin_features: false,
    user_locations: [],
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts",
    routeDependencies({ pageRows: [[historicalActor], [], [], []] }),
  );

  const response = await route.GET(new Request("http://local/api/lanflow/time-tracking/admin") as never);

  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.users).toEqual([]);
  expect(payload.admins).toEqual([{
    id: historicalActor.id,
    name: historicalActor.name,
  }]);
});

test("time/payroll admin route redacts unexpected database diagnostics", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts",
    routeDependencies(),
  );

  const response = await route.GET(new Request("http://local/api/lanflow/time-tracking/admin") as never);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "โหลดข้อมูลจัดการเงินเดือนไม่สำเร็จ" });
});

test("time/payroll employee route redacts unexpected database diagnostics", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/user/route")>(
    "src/app/api/lanflow/time-tracking/user/route.ts",
    routeDependencies(),
  );

  const response = await route.GET(new Request("http://local/api/lanflow/time-tracking/user?month=2026-09") as never);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "โหลดข้อมูลเวลาและเงินเดือนไม่สำเร็จ" });
});

test("time/payroll audit validates the filtered history and uses a stable order", async () => {
  const row = { id: "b4fe8fc2-d74b-45a7-9bb5-1dac3058f839", admin_id: profileId,
    action: "CREATE_EXTRA_PAY", comment: null, created_at: "2026-10-01T00:00:00.123456+00:00" };
  const audit = { rows: null as unknown, orders: [] as string[] };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts", routeDependencies({ audit }),
  );
  const read = (rows: unknown, payload: object = { admin_user_id: profileId }) => {
    audit.rows = rows;
    audit.orders.length = 0;
    return route.POST(new Request("http://local/api/lanflow/time-tracking/admin", {
      method: "POST", body: JSON.stringify({ action: "GET_AUDIT_LOGS", payload }),
    }) as never);
  };
  expect(await (await read([])).json()).toEqual({ logs: [] });
  expect(await (await read([row])).json()).toEqual({ logs: [row] });
  const other = { ...row, admin_id: row.id };
  expect(await (await read([other], {})).json()).toEqual({ logs: [other] });
  for (const rows of [null, {}, [null], [other], [row, row], [{ ...row, created_at: "2026-02-30T00:00:00Z" }],
    [{ ...row, action: {} }], [{ ...row, comment: { diagnostic } }]]) {
    const response = await read(rows);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "โหลดประวัติไม่สำเร็จ" });
  }
  expect(audit.orders).toEqual(["created_at:false", "id:false"]);
});

test("time/payroll admin mutation route redacts unexpected database diagnostics", async () => {
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/time-tracking/admin/route")>(
    "src/app/api/lanflow/time-tracking/admin/route.ts",
    routeDependencies({ queryError: { message: diagnostic } }),
  );
  const request = new Request("http://local/api/lanflow/time-tracking/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "GET_AUDIT_LOGS", payload: {} }),
  });

  const response = await route.POST(request as never);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "ดำเนินการข้อมูลเวลาและเงินเดือนไม่สำเร็จ" });
});
