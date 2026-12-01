import { NextRequest, NextResponse } from "next/server";

import { requireSystemManager } from "@/lib/server/auth";
import {
  isJsonObject,
  isNonNegativeNumeric12Scale2,
  isNonNegativePostgresInteger,
  isSafePositiveInteger,
  managementAuthFailure,
  managementErrorResponse,
} from "@/lib/server/management-route-error";
import { isRubberApprovalGroupsResult } from "@/lib/server/rubber-approval-groups";

export async function PUT(request: NextRequest) {
  try {
    const authCheck = await requireSystemManager(request);
    if (!authCheck.ok) return managementAuthFailure(authCheck.response);
    const body: unknown = await request.json().catch(() => null);
    if (!isJsonObject(body)
        || (body.editWindowMinutes !== undefined && !isNonNegativePostgresInteger(body.editWindowMinutes))
        || !isNonNegativeNumeric12Scale2(body.priceAllowance)
        || !isSafePositiveInteger(body.expectedRevision)) {
      return NextResponse.json({ errorMessage: "ข้อมูลกลุ่มเริ่มต้นไม่ถูกต้อง" }, { status: 400 });
    }
    let legacyMinutes = body.editWindowMinutes;
    if (legacyMinutes === undefined) {
      const current = await authCheck.supabase.rpc("list_rubber_approval_groups");
      if (current.error) return managementErrorResponse(current.error, "โหลดกลุ่มเริ่มต้นไม่สำเร็จ");
      if (!isRubberApprovalGroupsResult(current.data)) return NextResponse.json({ errorMessage: "ข้อมูลกลุ่มเริ่มต้นไม่ถูกต้อง" }, { status: 500 });
      legacyMinutes = (current.data.ungroupedDefaults as { editWindowMinutes: number }).editWindowMinutes;
    }
    const { data, error } = await authCheck.supabase.rpc("save_rubber_ungrouped_defaults", {
      p_edit_window_minutes: legacyMinutes,
      p_price_allowance: body.priceAllowance,
      p_expected_revision: body.expectedRevision,
    });
    if (error) return managementErrorResponse(error, "บันทึกกลุ่มเริ่มต้นไม่สำเร็จ");
    if (!isRubberApprovalGroupsResult(data, {
      ungroupedDefaults: {
        editWindowMinutes: body.editWindowMinutes as number | undefined,
        priceAllowance: body.priceAllowance,
        revision: body.expectedRevision,
      },
    })) {
      return NextResponse.json({ errorMessage: "ระบบไม่ตอบกลับผลการบันทึก" }, { status: 500 });
    }
    return NextResponse.json({
      ...data,
      canEditMaxPriceAllowance: authCheck.auth.role === "super_admin",
      canEditPriceAllowanceAutoReset: authCheck.auth.role === "super_admin",
    });
  } catch {
    return NextResponse.json({ errorMessage: "ระบบตั้งค่าบิลยางไม่พร้อมใช้งาน กรุณาลองอีกครั้ง" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
