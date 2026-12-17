import { NextRequest, NextResponse } from "next/server";
import {
  hasSystemManagerAccess,
  requireAuth,
  type AuthTokenPayload,
} from "@/lib/server/auth";
import { cashTransferErrorResponse } from "@/lib/server/cash-branch-transfer-response";
import { readCashTransferBody } from "@/lib/server/cash-branch-transfer-request";
import { calculateCashTotal, isCashDenominationCounts, isCashBranchTransferPendingSummary } from "@/lib/cash-branch-transfer";
import { isJsonObject, isUuid } from "@/lib/server/management-route-error";
import { isPostgresText } from "@/lib/validation/primitives";

export const dynamic = "force-dynamic";

function canAccess(result: { auth: AuthTokenPayload }, locationId: string) {
  return hasSystemManagerAccess(result.auth) || result.auth.locationIds.includes(locationId);
}

export async function GET(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const rawLocationId = request.nextUrl.searchParams.get("locationId");
  const view = request.nextUrl.searchParams.get("view") ?? "pending";
  if (view !== "pending") return NextResponse.json({ error: "พารามิเตอร์รายการเงินสดไม่ถูกต้อง" }, { status: 400 });
  if (!isUuid(rawLocationId)) return NextResponse.json({ error: "พารามิเตอร์รายการเงินสดไม่ถูกต้อง" }, { status: 400 });
  const locationId = rawLocationId.toLowerCase();
  if (!canAccess(result, locationId)) return NextResponse.json({ error: "ไม่มีสิทธิ์เข้าถึงสาขา" }, { status: 403 });

  const failure = () => {
    console.error("Cash branch transfer pending summary unavailable");
    return NextResponse.json({ error: "โหลดคิวรอรับเงินสดไม่สำเร็จ" }, { status: 500 });
  };
  try {
    const { data, error } = await result.supabase.rpc("get_cash_branch_transfer_pending_summary", {
      p_location_id: locationId,
    });
    if (error || !isCashBranchTransferPendingSummary(data)) return failure();
    return NextResponse.json(data);
  } catch {
    return failure();
  }
}

export async function POST(request: Request) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const body = await readCashTransferBody(request, "ข้อมูลไม่ถูกต้อง");
  if (!body.ok) return body.response;
  const { payload } = body;
  if (
    !isUuid(payload.sourceLocationId)
    || !isUuid(payload.targetLocationId)
    || (payload.id != null && !isUuid(payload.id))
    || (payload.clientTempId != null && (
      typeof payload.clientTempId !== "string" || payload.clientTempId.trim() === ""
      || !isPostgresText(payload.clientTempId)
    ))
    || (payload.idempotencyKey != null && (
      typeof payload.idempotencyKey !== "string" || payload.idempotencyKey.trim() === ""
      || !isPostgresText(payload.idempotencyKey)
    ))
    || (payload.note != null && (typeof payload.note !== "string" || !isPostgresText(payload.note)))
    || !isCashDenominationCounts(payload.sent)
    || calculateCashTotal(payload.sent) <= 0
  ) {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }
  try {
    const { data, error } = await result.supabase.rpc("create_cash_branch_transfer", { payload });
    if (error) return cashTransferErrorResponse(error.message);
    if (!isJsonObject(data) || !isUuid(data.id) || data.status !== "synced") {
      return cashTransferErrorResponse("CASH_TRANSFER_CREATE_RESPONSE_INVALID");
    }
    return NextResponse.json(data);
  } catch {
    return cashTransferErrorResponse("CASH_TRANSFER_CREATE_UNAVAILABLE");
  }
}
