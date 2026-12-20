import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import { isJsonObject } from "@/lib/validation/primitives";
import { stockApprovalFailure, stockApprovalResultResponse } from "@/lib/server/stock-approval-response";

export async function POST(request: NextRequest) {
  try {
    const authCheck = await requireAuth(request);
    if (!authCheck.ok) return authCheck.response;
    const payload: unknown = await request.json().catch(() => null);
    if (!isJsonObject(payload)) {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid request body" }, { status: 400 });
    }
    const { data, error } = await authCheck.supabase.rpc("create_stock_entry_delete_approval_request", { payload });
    return error ? stockApprovalFailure(error) : stockApprovalResultResponse(data, "pending");
  } catch (error) {
    return stockApprovalFailure(error);
  }
}
