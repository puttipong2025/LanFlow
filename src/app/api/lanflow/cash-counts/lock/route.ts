import { after, NextRequest, NextResponse } from "next/server";
import { drainRubberQueueAfterUnlock } from "@/lib/server/rubber-queue-immediate";
import { parseCashCountLocks } from "@/lib/cash-count-lock";
import { requireAuth, requireSystemManager } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { cashCountErrorResponse, cashCountUnavailableResponse } from "@/lib/server/cash-count-response";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";

const headers = { "Cache-Control": "private, no-store" };
const UNLOCK_MAX_BYTES = 4 * 1024;

function lockResponse(
  { data, error }: { data: unknown; error: { code: string; message: string } | null },
  forbiddenMessage: string,
) {
  if (error) {
    if (error.code === "42501" || (error.code === "P0001" && error.message.includes("ไม่มีสิทธิ์"))) {
      return NextResponse.json({ error: forbiddenMessage }, { status: 403, headers });
    }
    return cashCountUnavailableResponse();
  }
  const lock = parseCashCountLocks(data);
  return lock ? NextResponse.json(lock, { headers }) : cashCountUnavailableResponse();
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const locationId = request.nextUrl.searchParams.get("locationId");
    if (locationId !== null && !isUuid(locationId)) return cashCountErrorResponse("รหัสสาขาไม่ถูกต้อง");
    const result = await auth.supabase.rpc("get_cash_count_overdue_status", { p_location_id: locationId });
    return lockResponse(result, "ไม่มีสิทธิ์ดูสถานะล็อก");
  } catch { return cashCountUnavailableResponse(); }
}

export async function POST(request: Request) {
  try {
    const auth = await requireSystemManager(request);
    if (!auth.ok) return auth.response;
    const input = await readBoundedUtf8Body(request, UNLOCK_MAX_BYTES);
    if (input.status === "too_large") {
      return NextResponse.json({ error: "คำขอปลดล็อกใหญ่เกินไป" }, { status: 413, headers });
    }
    let body: unknown;
    try {
      body = input.status === "ok" ? JSON.parse(input.text) : null;
    } catch {
      body = null;
    }
    if (!isJsonObject(body) || !isUuid(body.locationId)) return cashCountErrorResponse("รหัสสาขาไม่ถูกต้อง");
    const result = await auth.supabase.rpc("unlock_cash_count_overdue", { p_location_id: body.locationId });
    const response = lockResponse(result, "ไม่มีสิทธิ์ปลดล็อกสาขา");
    if (response.ok) {
      const locationId = body.locationId;
      try { after(() => drainRubberQueueAfterUnlock(locationId)); }
      catch { /* Unlock is committed; durable due dates and cron retain recovery. */ }
    }
    return response;
  } catch { return cashCountUnavailableResponse(); }
}
