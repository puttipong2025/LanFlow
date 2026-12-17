import { NextResponse } from "next/server";
import { calculateCashTotal, isCashDenominationCounts } from "@/lib/cash-branch-transfer";
import { mapCashBranchTransferDetail } from "@/lib/cash-branch-transfer-detail";
import { requireAuth } from "@/lib/server/auth";
import { cashTransferErrorResponse } from "@/lib/server/cash-branch-transfer-response";
import { readCashTransferBody } from "@/lib/server/cash-branch-transfer-request";
import { isJsonObject, isUuid } from "@/lib/server/management-route-error";
import { isPostgresText } from "@/lib/validation/primitives";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return await getDetail(request, await params); }
  catch {
    console.error("Cash branch transfer detail unavailable");
    return NextResponse.json({ error: "โหลดรายละเอียดเงินสดไม่สำเร็จ" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
}

async function getDetail(request: Request, { id }: { id: string }) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  if (!isUuid(id)) return NextResponse.json({ error: "ไม่พบรายการเงินสด" }, { status: 404 });
  const { data, error } = await result.supabase.rpc("get_cash_branch_transfer_detail", {
    p_transfer_id: id,
  });
  if (error) {
    if (/not found/i.test(error.message)) {
      return NextResponse.json({ error: "ไม่พบรายการเงินสด" }, { status: 404 });
    }
    if (/access denied|authentication required/i.test(error.message)) {
      return NextResponse.json({ error: "ไม่มีสิทธิ์เข้าถึงรายการเงินสด" }, { status: 403 });
    }
    console.error("Cash branch transfer detail error:", error.message);
    return NextResponse.json({ error: "โหลดรายละเอียดเงินสดไม่สำเร็จ" }, { status: 500 });
  }
  mapCashBranchTransferDetail(data, id);
  return NextResponse.json({ transfer: data }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  try {
    const { data, error } = await result.supabase.rpc("delete_cash_branch_transfer", { p_transfer_id: id });
    if (error) return cashTransferErrorResponse(error.message);
    if (!isJsonObject(data) || !isUuid(data.id) || data.id.toLowerCase() !== id.toLowerCase()
      || (data.status !== "deleted" && data.status !== "pending_approval")
      || (data.status === "pending_approval" && !isUuid(data.requestId))) {
      return cashTransferErrorResponse("CASH_TRANSFER_DELETE_RESPONSE_INVALID");
    }
    return NextResponse.json(data);
  } catch {
    return cashTransferErrorResponse("CASH_TRANSFER_DELETE_UNAVAILABLE");
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const body = await readCashTransferBody(request, "ข้อมูลไม่ถูกต้อง");
  if (!body.ok) return body.response;
  const { payload } = body;
  if (
    !isUuid(payload.targetLocationId)
    || (payload.note != null && (typeof payload.note !== "string" || !isPostgresText(payload.note)))
    || !isCashDenominationCounts(payload.sent)
    || calculateCashTotal(payload.sent) <= 0
  ) {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }
  try {
    const { data, error } = await result.supabase.rpc("update_cash_branch_transfer", { p_transfer_id: id, payload });
    if (error) return cashTransferErrorResponse(error.message);
    if (!isJsonObject(data) || !isUuid(data.id) || data.id.toLowerCase() !== id.toLowerCase() || data.status !== "synced") {
      return cashTransferErrorResponse("CASH_TRANSFER_UPDATE_RESPONSE_INVALID");
    }
    return NextResponse.json(data);
  } catch {
    return cashTransferErrorResponse("CASH_TRANSFER_UPDATE_UNAVAILABLE");
  }
}
