import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { cashTransferErrorResponse } from "@/lib/server/cash-branch-transfer-response";
import { readCashTransferBody } from "@/lib/server/cash-branch-transfer-request";
import { isUuid } from "@/lib/server/management-route-error";
import { isMatchingApprovalDecision } from "@/lib/income-expense/approval-decision-response";
import { isPostgresText } from "@/lib/validation/primitives";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const manager = await requireSystemManager(request);
    if (!manager.ok) return manager.response;

    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: "ข้อมูลคำตัดสินไม่ถูกต้อง" }, { status: 400 });
    const input = await readCashTransferBody(request, "ข้อมูลคำตัดสินไม่ถูกต้อง");
    if (!input.ok) return input.response;
    const { payload: body } = input;
    if (
      (body.decision !== "approved" && body.decision !== "rejected")
      || (body.comment != null && (typeof body.comment !== "string" || !isPostgresText(body.comment)))
    ) {
      return NextResponse.json({ error: "ข้อมูลคำตัดสินไม่ถูกต้อง" }, { status: 400 });
    }

    const { data, error } = await manager.supabase.rpc(
      "decide_cash_transfer_delete_request",
      {
        p_request_id: id,
        p_decision: body.decision,
        p_comment: typeof body.comment === "string" ? body.comment : null,
      },
    );

    if (error) return cashTransferErrorResponse(error.message);
    if (!isMatchingApprovalDecision(data, id, body.decision)) {
      return cashTransferErrorResponse("CASH_TRANSFER_DECISION_RESPONSE_INVALID");
    }
    return NextResponse.json({ requestId: data.requestId, status: body.decision });
  } catch {
    return NextResponse.json({ error: "ดำเนินการรายการเงินสดไม่สำเร็จ" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
