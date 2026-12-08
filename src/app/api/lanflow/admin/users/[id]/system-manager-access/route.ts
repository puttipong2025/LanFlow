import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/server/auth";
import { createSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { isJsonObject, isUuid } from "@/lib/server/management-route-error";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const adminCheck = await requireRole(request, ["super_admin"]);
  if (!adminCheck.ok) return adminCheck.response;

  try {
    const { id: userId } = await params;
    if (!isUuid(userId)) {
      return NextResponse.json({ error: "รหัสพนักงานไม่ถูกต้อง" }, { status: 400 });
    }
    const body: unknown = await request.json();

    if (!isJsonObject(body) || typeof body.canAccessSystemManager !== "boolean") {
      return NextResponse.json(
        { error: "canAccessSystemManager is required and must be a boolean" },
        { status: 400 }
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: updated, error } = await admin
      .from("profiles")
      .update({
        can_access_super_admin_features: body.canAccessSystemManager,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId)
      .eq("role", "admin")
      .eq("is_active", true)
      .select("can_access_money_transfer, can_manage_time_payroll, can_manage_rubber_exports, can_approve_rubber_bills, can_manage_master_data")
      .maybeSingle();

    if (error) throw error;
    if (!updated) {
      return NextResponse.json(
        { error: "ต้องตั้งบัญชีเป็น Admin ที่ใช้งานอยู่ก่อน" },
        { status: 403 },
      );
    }

    return NextResponse.json({
      success: true,
      canAccessSystemManager: body.canAccessSystemManager,
      canAccessMoneyTransfer:
        body.canAccessSystemManager || updated.can_access_money_transfer === true,
      canManageTimePayroll:
        body.canAccessSystemManager || updated.can_manage_time_payroll === true,
      canManageRubberExports:
        body.canAccessSystemManager || updated.can_manage_rubber_exports === true,
      canApproveRubberBills: body.canAccessSystemManager || updated.can_approve_rubber_bills === true,
      canManageMasterData: body.canAccessSystemManager || updated.can_manage_master_data === true,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    console.error("Admin system manager access update error:", error);
    return NextResponse.json({ errorMessage: "อัปเดตสิทธิ์ผู้จัดการระบบไม่สำเร็จ" }, { status: 500 });
  }
}
