import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { isDashboardInterval } from "@/lib/dashboard-freshness";
import {
  DASHBOARD_HEADERS,
  dashboardUnavailable,
  validDashboardSettings,
} from "@/lib/server/dashboard-response";
import { isJsonObject } from "@/lib/validation/primitives";

const UNAVAILABLE = "ระบบตั้งค่ารอบคำนวณ Dashboard ชั่วคราวไม่พร้อมใช้งาน";

function intervalResponse({ data, error }: {
  data: unknown;
  error: { code: string; message: string } | null;
}, expectedMinutes?: number) {
  if (error?.code === "42501" ||
    (error?.code === "P0001" && error.message === "ไม่มีสิทธิ์จัดการ Dashboard")) {
    return NextResponse.json({ error: "ไม่มีสิทธิ์ตั้งค่า Dashboard" }, {
      status: 403, headers: DASHBOARD_HEADERS,
    });
  }
  if (error || !validDashboardSettings(data, expectedMinutes)) return dashboardUnavailable(UNAVAILABLE);
  return NextResponse.json(data, { headers: DASHBOARD_HEADERS });
}

export async function GET(request: NextRequest) {
  try {
    const result = await requireSystemManager(request);
    if (!result.ok) return result.response;
    return intervalResponse(await result.supabase.rpc("get_dashboard_refresh_settings"));
  } catch {
    return dashboardUnavailable(UNAVAILABLE);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const result = await requireSystemManager(request);
    if (!result.ok) return result.response;

    const input = await readBoundedUtf8Body(request, 4 * 1024);
    if (input.status === "too_large") {
      return NextResponse.json({ error: "คำขอตั้งค่าใหญ่เกินไป" }, { status: 413, headers: DASHBOARD_HEADERS });
    }
    let body: unknown;
    try {
      body = input.status === "ok" ? JSON.parse(input.text) : null;
    } catch {
      body = null;
    }
    if (!isJsonObject(body) || !isDashboardInterval(body.intervalMinutes)) {
      return NextResponse.json({ error: "รอบคำนวณต้องอยู่ระหว่าง 10 ถึง 1,440 นาที" }, {
        status: 400, headers: DASHBOARD_HEADERS,
      });
    }

    const receipt = await result.supabase.rpc("save_dashboard_refresh_interval", {
      p_interval_minutes: body.intervalMinutes,
    });
    return intervalResponse(receipt, body.intervalMinutes);
  } catch {
    return dashboardUnavailable(UNAVAILABLE);
  }
}
