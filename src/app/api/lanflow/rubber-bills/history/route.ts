import { NextRequest, NextResponse } from "next/server";
import { requireRubberApprover } from "@/lib/server/auth";
import { isUuid, isIsoTimestamp, managementAuthFailure } from "@/lib/server/management-route-error";
import { requestPurchaseProduct } from "@/lib/purchase-product";
import { isPurchaseHistory } from "@/lib/rubber-bills/purchase-history";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (message: string, status: number) => NextResponse.json({ errorMessage: message }, { status, headers });
export async function GET(request: NextRequest) {
  try {
    const auth = await requireRubberApprover(request);
    if (!auth.ok) return managementAuthFailure(auth.response);
    const p = request.nextUrl.searchParams;
    const location = p.get("locationId"), before = p.get("before"), beforeId = p.get("beforeId"), id = p.get("id");
    if ((location !== null && !isUuid(location)) || (id !== null && !isUuid(id))
      || (before !== null && !isIsoTimestamp(before)) || (beforeId !== null && !isUuid(beforeId))
      || (before === null) !== (beforeId === null)) return fail("ตัวกรองไม่ถูกต้อง", 400);
    const product = requestPurchaseProduct(request);
    const { data, error, status } = await auth.supabase.rpc("get_purchase_approval_history", {
      p_product: product, p_location: location?.toLowerCase() ?? null, p_before: before,
      p_before_id: beforeId?.toLowerCase() ?? null, p_request: id?.toLowerCase() ?? null,
    });
    if (error && (status === 0 || status === 502 || status === 503 || status === 504
      || error.code === "57014" || error.code === "55P03")) return fail("ระบบประวัติไม่พร้อมชั่วคราว กรุณาลองใหม่", 503);
    if (error) return fail(error.code === "42501" ? "ไม่มีสิทธิ์ดูประวัติ" : "โหลดประวัติไม่สำเร็จ", error.code === "42501" ? 403 : 500);
    if (!isPurchaseHistory(data, product, location?.toLowerCase(), id?.toLowerCase(),
      before && beforeId ? { at: before, id: beforeId } : undefined)) return fail("ข้อมูลประวัติไม่ถูกต้อง", 503);
    return NextResponse.json(data, { headers });
  } catch { return fail("โหลดประวัติไม่สำเร็จ กรุณาลองใหม่", 503); }
}
