import { NextRequest, NextResponse } from "next/server";

import { requireRubberApprover } from "@/lib/server/auth";
import {
  isUuid,
  managementAuthFailure,
  opaqueRpcErrorResponse,
} from "@/lib/server/management-route-error";

function unconfirmedDelete() {
  return NextResponse.json({ errorMessage: "ยังยืนยันผลการลบไม่ได้ กรุณาตรวจรายการล่าสุด" }, {
    status: 503, headers: { "Cache-Control": "private, no-store" },
  });
}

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
    const { error, status } = await authCheck.supabase.rpc(
      "delete_rubber_bill_approval_request",
      { p_request_id: requestId }
    );

    if (status === 0 || status >= 502) return unconfirmedDelete();
    if (error) {
      return opaqueRpcErrorResponse(error, "ลบคำขอไม่สำเร็จ", ["P0001"]);
    }
    if (status !== 204) return unconfirmedDelete();

    return NextResponse.json({ status: "deleted", requestId });
  } catch {
    return unconfirmedDelete();
  }
}
