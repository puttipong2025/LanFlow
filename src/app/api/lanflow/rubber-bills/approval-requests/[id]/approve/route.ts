import { NextRequest, NextResponse } from "next/server";

import { requireRubberApprover } from "@/lib/server/auth";
import { purchaseCorrectionWeightMessage } from "@/lib/rubber-bills/purchase-correction-error";
import { isConfirmedRubberManagerResult } from "@/lib/rubber-bills/central-queue-contract";
import {
  isUuid,
  managementAuthFailure,
  opaqueRpcErrorResponse,
  managementErrorResponse,
} from "@/lib/server/management-route-error";

export async function POST(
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
    const { data, error } = await authCheck.supabase.rpc(
      "approve_rubber_bill_approval_request",
      { p_request_id: requestId }
    );

    if (error?.code === "55P03") return NextResponse.json({ errorMessage: "ข้อมูลกำลังใช้งาน กรุณาลองใหม่" }, { status: 409 });
    if (error?.message.startsWith("PURCHASE_CORRECTION_FORBIDDEN")) return NextResponse.json({
      errorMessage: "การแก้บิลที่ผูกเอกสารต้องใช้สิทธิ์ Super Admin หรือ System Manager",
    }, { status: 403 });
    const weightMessage = purchaseCorrectionWeightMessage(error?.message);
    if (weightMessage) return NextResponse.json({ errorMessage: weightMessage }, { status: 400 });
    if (error?.message.startsWith("APPROVAL_PRICE_LIMIT_EXCEEDED:")) return managementErrorResponse(error, "ราคาเกินเพดาน");
    if (error) {
      return opaqueRpcErrorResponse(error, "อนุมัติคำขอไม่สำเร็จ", ["P0001"]);
    }
    if (!isConfirmedRubberManagerResult(data, "approve", requestId)) {
      return NextResponse.json(
        { errorMessage: "ระบบไม่ตอบกลับผลการอนุมัติตามรูปแบบที่กำหนด" },
        { status: 500 },
      );
    }

    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ errorMessage: "อนุมัติคำขอไม่สำเร็จ" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
