import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireSystemManager } from "@/lib/server/auth";
import { summarizeUpstreamError } from "@/lib/server/auth-access-failure";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { DASHBOARD_HEADERS as NO_STORE_HEADERS, dashboardThreshold,
  dashboardUnavailable, isDashboardInterval, validDashboardConfig, validDashboardSettings,
  validDashboardThresholds } from "@/lib/server/dashboard-response";

const UNAVAILABLE = "ระบบข้อมูล Dashboard ชั่วคราวไม่พร้อมใช้งาน";

export async function GET(request: NextRequest) {
  try { return await readConfigRequest(request); }
  catch { return dashboardUnavailable(UNAVAILABLE); }
}

async function readConfigRequest(request: NextRequest) {
  const result = await requireSystemManager(request);
  if (!result.ok) return result.response;

  const locationId = request.nextUrl.searchParams.get("locationId");
  if (!isUuid(locationId)) {
    return NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  }
  return readConfig(result.supabase, locationId);
}

async function readConfig(supabase: SupabaseClient, locationId: string) {
  const [
    settingsResult,
    thresholdsResult,
    locationsResult,
    snapshotResult,
  ] = await Promise.all([
    supabase.rpc("get_dashboard_refresh_settings"),
    supabase.rpc("get_dashboard_alert_thresholds", {
      p_location_id: locationId,
    }),
    supabase
      .from("locations")
      .select("id, name")
      .eq("is_active", true)
      .order("name"),
    supabase.rpc("get_dashboard_snapshot", {
      p_location_id: locationId,
    }),
  ]);
  const error =
    settingsResult.error ||
    thresholdsResult.error ||
    locationsResult.error ||
    snapshotResult.error;
  if (error) {
    console.error("Dashboard config unavailable", summarizeUpstreamError(error));
    return dashboardUnavailable(UNAVAILABLE);
  }

  if (!isJsonObject(settingsResult.data)) return dashboardUnavailable(UNAVAILABLE);
  const payload = { ...settingsResult.data, thresholds: thresholdsResult.data,
    locations: locationsResult.data, snapshot: snapshotResult.data };
  if (!validDashboardConfig(payload, locationId)) return dashboardUnavailable(UNAVAILABLE);
  return NextResponse.json(
    payload,
    { headers: NO_STORE_HEADERS },
  );
}

export async function PUT(request: NextRequest) {
  try { return await updateConfig(request); }
  catch { return dashboardUnavailable(UNAVAILABLE); }
}

async function updateConfig(request: NextRequest) {
  const result = await requireSystemManager(request);
  if (!result.ok) return result.response;

  const input = await readBoundedUtf8Body(request, 128 * 1024);
  if (input.status === "too_large") return NextResponse.json({ error: "คำขอตั้งค่าใหญ่เกินไป" }, { status: 413, headers: NO_STORE_HEADERS });
  let body: unknown;
  try { body = input.status === "ok" ? JSON.parse(input.text) : null; } catch { body = null; }
  if (!isJsonObject(body)) return NextResponse.json({ error: "คำขอไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  const { locationId, intervalMinutes, purchaseAverageMin, netCashMin, stockItems } = body;

  if (!isUuid(locationId)) {
    return NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400, headers: NO_STORE_HEADERS });
  }
  if (!isDashboardInterval(intervalMinutes)) {
    return NextResponse.json(
      { error: "รอบคำนวณต้องอยู่ระหว่าง 10 ถึง 1,440 นาที" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (
    !(purchaseAverageMin === null || dashboardThreshold(purchaseAverageMin)) ||
    !dashboardThreshold(netCashMin)
  ) {
    return NextResponse.json(
      { error: "ยอดขั้นต่ำต้องไม่ติดลบ" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (
    !Array.isArray(stockItems) ||
    !stockItems.every(
      (item) =>
        isJsonObject(item) &&
        "productId" in item &&
        isUuid(item.productId) &&
        "minimumBalance" in item &&
        (item.minimumBalance === null ||
          dashboardThreshold(item.minimumBalance)),
    )
  ) {
    return NextResponse.json(
      { error: "เกณฑ์สต็อกไม่ถูกต้อง" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  const ids = stockItems.map(item => (item.productId as string).toLowerCase());
  if (new Set(ids).size !== ids.length) return NextResponse.json({ error: "เกณฑ์สต็อกซ้ำกัน" }, { status: 400, headers: NO_STORE_HEADERS });

  const saveResult = await result.supabase.rpc(
    "save_dashboard_manager_config",
    {
      p_location_id: locationId,
      p_interval_minutes: intervalMinutes,
      p_purchase_average_min: purchaseAverageMin,
      p_net_cash_min: netCashMin,
      p_stock_items: stockItems,
    },
  );
  if (saveResult.error) {
    const error = saveResult.error;
    const messages = ["เกณฑ์สต็อกไม่ถูกต้อง", "เกณฑ์แจ้งเตือนต้องไม่ติดลบ", "ไม่พบสาขาที่เปิดใช้งาน"];
    if (error.code === "42501" || (error.code === "P0001" && /ไม่มีสิทธิ์|FORBIDDEN/.test(error.message))) {
      return NextResponse.json({ error: "ไม่มีสิทธิ์ตั้งค่า Dashboard" }, { status: 403, headers: NO_STORE_HEADERS });
    }
    if ((error.code === "P0001" && messages.includes(error.message)) || error.code === "22003") {
      return NextResponse.json({ error: error.code === "22003" ? "เกณฑ์แจ้งเตือนเกินขอบเขตที่รองรับ" : error.message }, { status: 400, headers: NO_STORE_HEADERS });
    }
    console.error("Dashboard config save unavailable", summarizeUpstreamError(error));
    return dashboardUnavailable(UNAVAILABLE);
  }

  if (!isJsonObject(saveResult.data) || !validDashboardSettings(saveResult.data.settings)
    || !validDashboardThresholds(saveResult.data.thresholds, locationId)) return dashboardUnavailable(UNAVAILABLE);
  return readConfig(result.supabase, locationId);
}
