import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { cashCountActiveResponse, cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { isJsonObject, isUuid } from "@/lib/server/management-route-error";
import {
  isApprovalDecisionResult,
  isValidApprovalComment,
  publicIncomeExpenseErrorMessage,
} from "@/lib/income-expense/contracts";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const adminCheck = await requireSystemManager(request);
    if (!adminCheck.ok) return adminCheck.response;

    const { id } = await params;
    const input = await readBoundedUtf8Body(request, 8 * 1024);
    if (input.status !== "ok") return NextResponse.json(
      { status: "failed", errorMessage: input.status === "too_large" ? "ข้อมูลคำขอมีขนาดใหญ่เกินไป" : "ข้อมูลคำขอไม่ใช่ UTF-8 ที่ถูกต้อง" },
      { status: input.status === "too_large" ? 413 : 400, headers: { "Cache-Control": "private, no-store" } },
    );
    let body: unknown;
    try { body = JSON.parse(input.text); } catch { body = null; }
    if (!isJsonObject(body)) {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid request body" }, { status: 400 });
    }
    const decision = body.decision;

    if (!isUuid(id)) {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid request ID" }, { status: 400 });
    }

    if (decision !== "approved" && decision !== "rejected") {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid decision" }, { status: 400 });
    }
    const requestId = id.toLowerCase();
    if (!isValidApprovalComment(body.comment)) {
      return NextResponse.json({ status: "failed", errorMessage: "Invalid request body" }, { status: 400 });
    }

    const { data, error } = await adminCheck.supabase.rpc(
      "decide_income_expense_approval_request",
      {
        p_request_id: requestId,
        p_decision: decision,
        p_comment: typeof body.comment === "string" ? body.comment : null,
      }
    );

    if (error) {
      const lock = cashCountLockResponse(error.message) ?? cashCountActiveResponse(error.message);
      if (lock) return lock;
      console.error("RPC decide_income_expense_approval_request error:", error);
      return NextResponse.json({ status: "failed", errorMessage: "ดำเนินการคำขอไม่สำเร็จ" }, { status: 503 });
    }

    const rawResult = isJsonObject(data) ? data : {};
    const result = (rawResult.status === "conflict" || rawResult.status === "failed")
      && rawResult.requestId === undefined
      ? { ...rawResult, requestId }
      : rawResult;
    if (!isApprovalDecisionResult(result, requestId, decision)) {
      return NextResponse.json(
        { status: "failed", errorMessage: "ระบบไม่ตอบกลับผลการอนุมัติตามรูปแบบที่กำหนด" },
        { status: 500 },
      );
    }
    if (result.status === "approved") {
      return NextResponse.json({ requestId, status: result.status, incomeExpenseId: result.incomeExpenseId });
    }
    if (result.status === "rejected") {
      return NextResponse.json({ requestId, status: result.status });
    }

    if (typeof result.errorMessage === "string") {
      const lock = cashCountLockResponse(result.errorMessage) ?? cashCountActiveResponse(result.errorMessage);
      if (lock) return lock;
    }
    return NextResponse.json({
      requestId,
      status: result.status,
      errorMessage: publicIncomeExpenseErrorMessage(result.errorMessage, "ดำเนินการคำขอไม่สำเร็จ"),
    }, { status: result.status === "conflict" ? 409 : 400 });
  } catch (error: unknown) {
    console.error("Decide income-expense approval request API error:", error);
    return NextResponse.json({ status: "failed", errorMessage: "ดำเนินการคำขอไม่สำเร็จ" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
