import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isJsonObject, isUuid, managementAuthFailure, managementErrorResponse } from "@/lib/server/management-route-error";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const result = await requireSystemManager(request);
    if (!result.ok) return managementAuthFailure(result.response);
    const { id } = await params;
    const body: unknown = await request.json();
    if (!isUuid(id) || !isJsonObject(body) || typeof body.canApproveRubberBills !== "boolean") {
      return NextResponse.json({ errorMessage: "ข้อมูลสิทธิ์อนุมัติบิลยางไม่ถูกต้อง" }, { status: 400 });
    }
    const { data, error } = await result.supabase.rpc("set_rubber_approval_access", {
      p_user_id: id, p_enabled: body.canApproveRubberBills,
    });
    if (error) return managementErrorResponse(error, "บันทึกสิทธิ์อนุมัติบิลยางไม่สำเร็จ");
    if (data !== body.canApproveRubberBills) throw new Error("Invalid capability acknowledgement");
    return NextResponse.json({ success: true, canApproveRubberBills: data });
  } catch (error) {
    return NextResponse.json({ errorMessage: "บันทึกสิทธิ์อนุมัติบิลยางไม่สำเร็จ" }, {
      status: error instanceof SyntaxError ? 400 : 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
