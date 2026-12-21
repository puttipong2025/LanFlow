import { NextRequest, NextResponse } from "next/server";

import { hasSystemManagerAccess, requireAuth } from "@/lib/server/auth";
import {
  DASHBOARD_HEADERS as NO_STORE_HEADERS,
  dashboardAccessDenied,
  dashboardForbidden,
  dashboardUnavailable,
  decodeDashboardCursor,
  validDashboardMoneyHistory,
} from "@/lib/server/dashboard-response";
import { isIsoTimestamp, isUuid, sameUuid } from "@/lib/validation/primitives";
import type { DashboardMoneyHistory } from "@/types/dashboard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    return await readMoneyHistory(request);
  } catch {
    console.error("Dashboard money history request failed");
    return NextResponse.json(
      { error: "โหลดรายการเงินล่าสุดไม่สำเร็จ" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

async function readMoneyHistory(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const rawPage = request.nextUrl.searchParams.get("page");
  const page = rawPage === null ? null : Number(rawPage);
  if (rawPage !== null && (!/^[1-9]\d*$/.test(rawPage) || !Number.isSafeInteger(page) || page! > 2147483647 || request.nextUrl.searchParams.has("cursor"))) {
    return NextResponse.json({ error: "เลขหน้าไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const locationId = request.nextUrl.searchParams.get("locationId");
  if (!isUuid(locationId) || (!hasSystemManagerAccess(result.auth)
    && !result.auth.locationIds.some(id => sameUuid(id, locationId)))) {
    return dashboardForbidden();
  }

  const cursor = decodeDashboardCursor(request.nextUrl.searchParams.get("cursor"), "history");
  if (!cursor) {
    return NextResponse.json({ error: "cursor ไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const eventDate = request.nextUrl.searchParams.get("date");
  if (eventDate !== null && !isIsoTimestamp(`${eventDate}T00:00:00Z`)) {
    return NextResponse.json({ error: "วันที่ไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const action = request.nextUrl.searchParams.get("action") ?? "all";
  if (action !== "all" && action !== "create" && action !== "update" && action !== "delete") {
    return NextResponse.json({ error: "action ไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const { data, error } = await result.supabase.rpc(
    "get_dashboard_money_history",
    {
      p_location_id: locationId.toLowerCase(),
      ...(page === null ? {} : { p_page: page }),
      p_event_date: eventDate,
      p_action: action,
      p_cursor_at: cursor.at,
      p_cursor_id: cursor.key,
      p_page_size: 10,
    },
  );
  if (error) {
    if (dashboardAccessDenied(error)) return dashboardForbidden();
    if (error.message.includes("outside retention window")) {
      return NextResponse.json(
        { error: "วันที่อยู่นอกช่วงเก็บประวัติที่กำหนด" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    console.error("Dashboard money feed error:", error.message);
    return NextResponse.json(
      { error: "โหลดรายการเงินล่าสุดไม่สำเร็จ" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  if (!validDashboardMoneyHistory(data, eventDate, action, page)) {
    return dashboardUnavailable("ข้อมูลรายการเงินไม่สมบูรณ์ กรุณาลองใหม่");
  }

  const nextCursor = data.nextCursor
    ? Buffer.from(
        `${data.nextCursor.at}|${data.nextCursor.id}`,
        "utf8",
      ).toString("base64")
    : null;

  return NextResponse.json(
    { ...data, nextCursor } satisfies DashboardMoneyHistory,
    { headers: NO_STORE_HEADERS },
  );
}
