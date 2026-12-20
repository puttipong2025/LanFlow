import { NextResponse } from "next/server";
import { isCashDenominationCounts } from "@/lib/cash-branch-transfer";
import { requireAuth } from "@/lib/server/auth";
import { cashTransferErrorResponse } from "@/lib/server/cash-branch-transfer-response";
import { readCashTransferBody } from "@/lib/server/cash-branch-transfer-request";
import { isJsonObject, isUuid } from "@/lib/server/management-route-error";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    const body = await readCashTransferBody(request, "ข้อมูลไม่ถูกต้อง");
    if (!body.ok) return body.response;
    const { payload } = body;
    if (!isCashDenominationCounts(payload.received)) {
      return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }

    const { data, error } = await result.supabase.rpc("receive_cash_branch_transfer", { p_transfer_id: id, payload });
    if (error) return cashTransferErrorResponse(error.message);
    if (!isJsonObject(data) || !isUuid(data.id) || data.id.toLowerCase() !== id.toLowerCase()
      || data.status !== "synced" || typeof data.difference !== "number" || !Number.isFinite(data.difference)) {
      return cashTransferErrorResponse("CASH_TRANSFER_RECEIVE_RESPONSE_INVALID");
    }
    return NextResponse.json(data);
  } catch {
    return cashTransferErrorResponse("CASH_TRANSFER_RECEIVE_UNAVAILABLE");
  }
}
