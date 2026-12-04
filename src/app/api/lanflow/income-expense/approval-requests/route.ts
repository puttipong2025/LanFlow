import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import {
  isApprovalRequestResult,
  isIncomeExpenseSubmission,
  publicIncomeExpenseErrorMessage,
} from "@/lib/income-expense/contracts";

type ApprovalRpcResponse = {
  status?: string;
  errorMessage?: string;
};

export async function POST(request: NextRequest) {
  try { return await createApproval(request); }
  catch {
    return NextResponse.json({ status: "failed", errorMessage: "ตรวจสอบคำขออนุมัติไม่สำเร็จ" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}

async function createApproval(request: NextRequest) {
  const authCheck = await requireAuth(request);
  if (!authCheck.ok) return authCheck.response;

  const body = await readBoundedUtf8Body(request, 1024 * 1024);
  if (body.status !== "ok") return NextResponse.json(
    { status: "failed", errorMessage: body.status === "too_large" ? "ข้อมูลรับ–จ่ายมีขนาดใหญ่เกินไป" : "ข้อมูลรับ–จ่ายไม่ใช่ UTF-8 ที่ถูกต้อง" },
    { status: body.status === "too_large" ? 413 : 400, headers: { "Cache-Control": "private, no-store" } },
  );
  let payload: unknown;
  try {
    payload = JSON.parse(body.text);
  } catch {
    return NextResponse.json({ status: "failed", errorMessage: "Invalid request body" }, { status: 400 });
  }
  if (!isIncomeExpenseSubmission(payload)) {
    return NextResponse.json({ status: "failed", errorMessage: "Invalid request body" }, { status: 400 });
  }

  try {
    const { data, error } = await authCheck.supabase.rpc(
      "create_income_expense_approval_request",
      { payload }
    );

    if (error) {
      console.error("RPC create_income_expense_approval_request error:", error);
      return NextResponse.json({ status: "failed", errorMessage: "ตรวจสอบคำขออนุมัติไม่สำเร็จ" }, { status: 503 });
    }

    const result = (data || {}) as ApprovalRpcResponse;
    if (!isApprovalRequestResult(result)) {
      return NextResponse.json(
        { status: "failed", errorMessage: "ระบบไม่ตอบกลับผลคำขออนุมัติตามรูปแบบที่กำหนด" },
        { status: 500 },
      );
    }
    if (result.status === "pending" || result.status === "no_approval") {
      return NextResponse.json(result, { status: 200 });
    }

    return NextResponse.json({
      ...result,
      errorMessage: publicIncomeExpenseErrorMessage(result.errorMessage, "ตรวจสอบคำขออนุมัติไม่สำเร็จ"),
    }, { status: 400 });
  } catch (error: unknown) {
    console.error("Create income-expense approval request API error:", error);
    return NextResponse.json({ status: "failed", errorMessage: "ตรวจสอบคำขออนุมัติไม่สำเร็จ" }, { status: 503 });
  }
}
