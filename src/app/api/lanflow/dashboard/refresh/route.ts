import { NextRequest, NextResponse } from "next/server";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { isJsonObject, isSafePositiveInteger, isUuid, sameUuid } from "@/lib/validation/primitives";
import { DASHBOARD_HEADERS, dashboardUnavailable } from "@/lib/server/dashboard-response";

import {
  hasSystemManagerAccess,
  requireRoleOrSystemManager,
} from "@/lib/server/auth";

const EDGE_TIMEOUT_MS = 15_000;

export async function POST(request: NextRequest) {
  try { return await requestRefresh(request); }
  catch { return dashboardUnavailable("เริ่มคำนวณ Dashboard ไม่สำเร็จ"); }
}

async function requestRefresh(request: NextRequest) {
  const result = await requireRoleOrSystemManager(request, ["admin"]);
  if (!result.ok) return result.response;

  const input = await readBoundedUtf8Body(request, 4 * 1024);
  if (input.status === "too_large") return NextResponse.json({ error: "คำขอคำนวณใหญ่เกินไป" }, { status: 413, headers: DASHBOARD_HEADERS });
  let body: unknown;
  try { body = input.status === "ok" ? JSON.parse(input.text) : null; } catch { body = null; }
  if (!isJsonObject(body) || !isUuid(body.locationId)) {
    return NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400, headers: DASHBOARD_HEADERS });
  }

  const { locationId } = body;
  if (
    !hasSystemManagerAccess(result.auth) &&
    !result.auth.locationIds.some(id => sameUuid(id, locationId))
  ) {
    return NextResponse.json(
      { error: "ไม่มีสิทธิ์คำนวณ Dashboard สำหรับสาขานี้" },
      { status: 403, headers: DASHBOARD_HEADERS },
    );
  }

  const { data, error } = await result.supabase.functions.invoke(
    "dashboard-refresh",
    {
      body: { locationId: locationId.toLowerCase() },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(EDGE_TIMEOUT_MS)]),
    },
  );
  if (error) {
    // The Edge marker distinguishes an explicit denial from older or gateway errors.
    if (error instanceof FunctionsHttpError && error.context instanceof Response) {
      const upstream = error.context;
      if (upstream.status === 401 || upstream.status === 403) {
        const detail: unknown = await upstream.json().catch(() => null);
        if (isJsonObject(detail)) {
          if (upstream.status === 401 && detail.error === "session_rejected") {
            return NextResponse.json({ error: "ไม่ได้เข้าสู่ระบบ หรือ session หมดอายุ" }, {
              status: 401, headers: DASHBOARD_HEADERS,
            });
          }
          if (upstream.status === 403 && detail.error === "refresh_access_denied") {
            return NextResponse.json({ error: "ไม่มีสิทธิ์คำนวณ Dashboard สำหรับสาขานี้" }, {
              status: 403, headers: DASHBOARD_HEADERS,
            });
          }
        }
      }
    }
    return dashboardUnavailable("เริ่มคำนวณ Dashboard ไม่สำเร็จ");
  }
  if (!isJsonObject(data) || !isSafePositiveInteger(data.requestedVersion)
    || data.sourceVersion !== data.requestedVersion || (data.status !== "queued" && data.status !== "running")
    || typeof data.snapshotVersion !== "number" || !Number.isSafeInteger(data.snapshotVersion)
    || data.snapshotVersion < 0 || data.snapshotVersion >= data.requestedVersion) {
    return dashboardUnavailable("ระบบไม่ได้ยืนยันรุ่นข้อมูลที่ต้องคำนวณ");
  }

  return NextResponse.json(data, {
    status: 202,
    headers: DASHBOARD_HEADERS,
  });
}
