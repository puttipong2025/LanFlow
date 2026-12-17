import { cashCountDatabaseErrorResponse, cashCountUnavailableResponse } from "@/lib/server/cash-count-response";
import { after, NextRequest, NextResponse } from "next/server";
import { cleanupUnusedCashCountEvidence } from "@/lib/server/cash-count-evidence-cleanup";
import { requireAuth } from "@/lib/server/auth";
import { cashCountErrorResponse } from "@/lib/server/cash-count-response";
import { pendingWorkErrorResponse } from "@/lib/server/pending-work-response";
import { isUuid } from "@/lib/server/management-route-error";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const locationId = request.nextUrl.searchParams.get("locationId");
    if (!isUuid(locationId)) return cashCountErrorResponse("กรุณาระบุสาขา");
    const { data, error } = await result.supabase.rpc("get_cash_count_session", { p_location_id: locationId });
    if (error) return cashCountDatabaseErrorResponse(error);
    after(() => cleanupUnusedCashCountEvidence(result.auth.sub).catch(() => undefined));
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch {
    return cashCountUnavailableResponse();
  }
}

export async function POST(request: Request) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const body = await request.json().catch(() => null) as { locationId?: string } | null;
    if (!isUuid(body?.locationId)) return cashCountErrorResponse("กรุณาระบุสาขา");
    const { data, error } = await result.supabase.rpc("start_cash_count_session", { p_location_id: body.locationId });
    if (error) {
      const blockedResponse = pendingWorkErrorResponse(error);
      if (blockedResponse) return blockedResponse;
      return cashCountDatabaseErrorResponse(error);
    }
    return NextResponse.json(data, { status: 201, headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch {
    return cashCountUnavailableResponse();
  }
}

export async function DELETE(request: Request) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const body = await request.json().catch(() => null) as { sessionId?: string } | null;
    if (!isUuid(body?.sessionId)) return cashCountErrorResponse("กรุณาระบุช่วงตรวจนับ");
    const { data, error } = await result.supabase.rpc("cancel_cash_count_session", { p_session_id: body.sessionId });
    if (error) return cashCountDatabaseErrorResponse(error);
    const sessionId = body.sessionId;
    try {
      after(async () => {
        const { drainRubberQueueAfterCashSession } = await import("@/lib/server/rubber-queue-immediate");
        await drainRubberQueueAfterCashSession(result.supabase, sessionId);
      });
      after(() => cleanupUnusedCashCountEvidence(result.auth.sub).catch(() => undefined));
    } catch { /* Cancellation is committed; cron retains queued-work recovery. */ }
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch {
    return cashCountUnavailableResponse();
  }
}
