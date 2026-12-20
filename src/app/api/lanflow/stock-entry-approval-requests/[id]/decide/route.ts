import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { stockApprovalFailure, stockApprovalResultResponse } from "@/lib/server/stock-approval-response";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authCheck = await requireSystemManager(request);
    if (!authCheck.ok) return authCheck.response;
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ status: "failed", errorMessage: "รหัสคำขอไม่ถูกต้อง" }, { status: 400 });
    }
    const body: unknown = await request.json().catch(() => null);
    if (!isJsonObject(body)) {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid request body" }, { status: 400 });
    }
    const decision = body.decision;
    if (decision !== "approved" && decision !== "rejected") {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid decision" }, { status: 400 });
    }
    const requestId = id.toLowerCase();
    const { data, error } = await authCheck.supabase.rpc("decide_stock_entry_delete_approval_request", {
      p_request_id: requestId,
      p_decision: decision,
      p_comment: typeof body.comment === "string" ? body.comment : null,
    });
    return error ? stockApprovalFailure(error) : stockApprovalResultResponse(data, decision, requestId);
  } catch (error) {
    return stockApprovalFailure(error);
  }
}
