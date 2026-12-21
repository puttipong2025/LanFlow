import { NextRequest, NextResponse } from "next/server";

import { hasSystemManagerAccess, requireAuth } from "@/lib/server/auth";
import {
  DASHBOARD_HEADERS as NO_STORE_HEADERS, dashboardAccessDenied, dashboardForbidden,
  validDashboardSnapshot, dashboardUnavailable,
} from "@/lib/server/dashboard-response";
import { isUuid, sameUuid } from "@/lib/validation/primitives";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    return await readSnapshot(request);
  } catch {
    console.error("Dashboard snapshot request failed");
    return NextResponse.json(
      { error: "โหลดผลคำนวณ Dashboard ไม่สำเร็จ" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

async function readSnapshot(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;

  const locationId = request.nextUrl.searchParams.get("locationId");
  if (!isUuid(locationId) || (!hasSystemManagerAccess(result.auth)
    && !result.auth.locationIds.some(id => sameUuid(id, locationId)))) {
    return dashboardForbidden();
  }

  const { data, error } = await result.supabase.rpc("get_dashboard_snapshot", {
    p_location_id: locationId.toLowerCase(),
  });
  if (error) {
    if (dashboardAccessDenied(error)) return dashboardForbidden();
    console.error("Dashboard snapshot error:", error.message);
    return NextResponse.json(
      { error: "โหลดผลคำนวณ Dashboard ไม่สำเร็จ" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  if (!validDashboardSnapshot(data)) return dashboardUnavailable("ข้อมูลผลคำนวณ Dashboard ไม่สมบูรณ์ กรุณาลองใหม่");
  return NextResponse.json(data, {
    headers: NO_STORE_HEADERS,
  });
}
