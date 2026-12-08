import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;

    return NextResponse.json({
      profile: {
        id: result.auth.sub,
        phone: result.auth.phone,
        name: result.auth.name,
        role: result.auth.role,
        isActive: true,
        locationIds: result.auth.locationIds,
        canAccessSystemManager: result.auth.canAccessSystemManager,
        canAccessMoneyTransfer: result.auth.canAccessMoneyTransfer,
        canManageTimePayroll: result.auth.canManageTimePayroll,
        canManageRubberExports: result.auth.canManageRubberExports,
        canApproveRubberBills: result.auth.canApproveRubberBills,
        canManageMasterData: result.auth.canManageMasterData,
        primaryLocationId: result.auth.primaryLocationId
      }
    });
  } catch (error) {
    console.error("Auth me error", error);
    return NextResponse.json({ error: "เกิดข้อผิดพลาด" }, { status: 500 });
  }
}
