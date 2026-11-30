import { NextRequest, NextResponse } from "next/server";

import { requireRubberApprover } from "@/lib/server/auth";
import {
  isUuid,
  managementAuthFailure,
  opaqueRpcErrorResponse,
} from "@/lib/server/management-route-error";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireRubberApprover(request);
    if (!authCheck.ok) return managementAuthFailure(authCheck.response);

    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ errorMessage: "รหัสคำขอไม่ถูกต้อง" }, { status: 400 });
    }
    const requestId = id.toLowerCase();
    const { error } = await authCheck.supabase.rpc(
      "delete_rubber_bill_approval_request",
      { p_request_id: requestId }
    );

    if (error) {
      return opaqueRpcErrorResponse(error, "ลบคำขอไม่สำเร็จ", ["P0001"]);
    }

    return NextResponse.json({ status: "deleted", requestId });
  } catch {
    return NextResponse.json({ errorMessage: "ลบคำขอไม่สำเร็จ" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
