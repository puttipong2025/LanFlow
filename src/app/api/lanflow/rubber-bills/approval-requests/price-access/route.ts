import { NextRequest, NextResponse } from "next/server";
import { requireRubberApprover } from "@/lib/server/auth";
import { isUuid, managementAuthFailure, managementErrorResponse } from "@/lib/server/management-route-error";
import { isRubberApprovalPriceAccess } from "@/lib/rubber-bills/approval-price-access";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function priceAccessUnavailable() {
  return NextResponse.json({ errorMessage: "ตรวจเพดานอนุมัติไม่สำเร็จ" }, {
    status: 503, headers: { ...headers, "Retry-After": "3" },
  });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireRubberApprover(request);
    if (!auth.ok) return managementAuthFailure(auth.response);
    const ids = request.nextUrl.searchParams.get("ids")?.split(",") ?? [];
    if (!ids.length || ids.length > 100 || !ids.every(isUuid) || new Set(ids).size !== ids.length)
      return NextResponse.json({ errorMessage: "รหัสคำขอไม่ถูกต้อง" }, { status: 400, headers });
    const canonical = ids.map(id => id.toLowerCase());
    if (new Set(canonical).size !== ids.length) return NextResponse.json({ errorMessage: "รหัสคำขอซ้ำ" }, { status: 400, headers });
    const { data, error, status } = await auth.supabase.rpc("get_rubber_approval_price_access", { p_request_ids: canonical });
    if (error && (status === 0 || status === 502 || status === 503 || status === 504)) return priceAccessUnavailable();
    if (error) return managementErrorResponse(error, "ตรวจเพดานอนุมัติไม่สำเร็จ");
    if (!isRubberApprovalPriceAccess(data, canonical)) return NextResponse.json({ errorMessage: "ข้อมูลเพดานอนุมัติไม่ถูกต้อง" }, { status: 500, headers });
    return NextResponse.json(data, { headers });
  } catch { return priceAccessUnavailable(); }
}
