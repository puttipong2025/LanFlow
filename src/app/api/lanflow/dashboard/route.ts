import { NextRequest, NextResponse } from "next/server";
import { hasSystemManagerAccess, requireAuth } from "@/lib/server/auth";
import { isUuid, sameUuid } from "@/lib/validation/primitives";
import {
  DASHBOARD_HEADERS, dashboardAccessDenied, dashboardForbidden,
  dashboardUnavailable, decodeDashboardCursor, validDashboardOverview,
} from "@/lib/server/dashboard-response";
import type { DashboardOverview } from "@/types/dashboard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    return await readOverview(request);
  } catch {
    console.error("Dashboard overview request failed");
    return NextResponse.json(
      { error: "โหลดข้อมูลภาพรวมไม่สำเร็จ" },
      { status: 500, headers: DASHBOARD_HEADERS },
    );
  }
}

async function readOverview(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;

  const locationId = request.nextUrl.searchParams.get("locationId");
  if (
    !isUuid(locationId) ||
    (!hasSystemManagerAccess(result.auth) &&
      !result.auth.locationIds.some(id => sameUuid(id, locationId)))
  ) {
    return dashboardForbidden();
  }

  const cursor = decodeDashboardCursor(request.nextUrl.searchParams.get("cursor"), "overview");
  if (!cursor) {
    return NextResponse.json({ error: "cursor ไม่ถูกต้อง" }, { status: 400, headers: DASHBOARD_HEADERS });
  }

  const { data, error } = await result.supabase.rpc("get_dashboard_overview", {
    p_location_id: locationId.toLowerCase(),
    p_cursor_at: cursor.at,
    p_cursor_key: cursor.key,
    p_page_size: 10,
  });

  if (error) {
    if (dashboardAccessDenied(error)) return dashboardForbidden();
    console.error("Dashboard overview error:", error.message);
    return NextResponse.json({ error: "โหลดข้อมูลภาพรวมไม่สำเร็จ" }, { status: 500, headers: DASHBOARD_HEADERS });
  }

  if (!validDashboardOverview(data)) return dashboardUnavailable("ข้อมูลภาพรวมไม่สมบูรณ์");

  const nextCursor = data.nextCursor
    ? Buffer.from(`${data.nextCursor.at}|${data.nextCursor.key}`, "utf8").toString("base64")
    : null;

  return NextResponse.json({
    ...data,
    nextCursor,
  } satisfies DashboardOverview, {
    headers: DASHBOARD_HEADERS,
  });
}
