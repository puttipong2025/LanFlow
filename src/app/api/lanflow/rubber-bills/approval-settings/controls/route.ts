import { requestPurchaseProduct } from "@/lib/purchase-product";
import { NextRequest, NextResponse } from "next/server";
import { requireRole, requireRubberApprover } from "@/lib/server/auth";
import { isJsonObject, isNonNegativeNumeric12Scale2, isNonNegativePostgresInteger, isSafePositiveInteger, managementAuthFailure, managementErrorResponse } from "@/lib/server/management-route-error";
import { isRubberApprovalControls } from "@/lib/rubber-bills/approval-controls";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (errorMessage: string, status: number) => NextResponse.json({ errorMessage }, { status, headers });
export async function GET(request: NextRequest) {
  try {
    const auth = await requireRubberApprover(request);
    if (!auth.ok) return managementAuthFailure(auth.response);
    const { data, error } = await auth.supabase.rpc("get_rubber_approval_controls");
    if (error) return managementErrorResponse(error, "โหลดกติกาอนุมัติไม่สำเร็จ");
    return isRubberApprovalControls(data, requestPurchaseProduct(request) !== "rubber") ? NextResponse.json(data, { headers }) : fail("ข้อมูลกติกาอนุมัติไม่ถูกต้อง", 500);
  } catch { return fail("ระบบตั้งค่าบิลยางไม่พร้อมใช้งาน", 503); }
}
export async function PUT(request: NextRequest) {
  try {
    const auth = await requireRole(request, ["super_admin"]);
    if (!auth.ok) return managementAuthFailure(auth.response);
    const body: unknown = await request.json().catch(() => null);
    if (!isJsonObject(body) || !isSafePositiveInteger(body.expectedRevision)
        || !(body.kind === "adminAllowance" ? isNonNegativeNumeric12Scale2(body.value)
          : body.kind === "editWindowMinutes" && isNonNegativePostgresInteger(body.value))) return fail("ค่ากติกาไม่ถูกต้อง", 400);
    const { data, error } = await auth.supabase.rpc("save_rubber_approval_control", {
      p_kind: body.kind, p_value: body.value, p_expected_revision: body.expectedRevision,
    });
    if (error) return managementErrorResponse(error, "บันทึกกติกาไม่สำเร็จ");
    if (!isRubberApprovalControls(data, requestPurchaseProduct(request) !== "rubber") || data[body.kind as "adminAllowance" | "editWindowMinutes"] !== body.value
        || (data.revision !== body.expectedRevision && data.revision !== body.expectedRevision + 1)) return fail("ผลบันทึกกติกาไม่ถูกต้อง กรุณาโหลดใหม่", 500);
    return NextResponse.json(data, { headers });
  } catch { return fail("ระบบตั้งค่าบิลยางไม่พร้อมใช้งาน", 503); }
}
