import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import { isUuidV1ToV8 as isUuid } from "@/lib/validation/primitives";
import { rubberExportPaymentError } from "@/lib/server/rubber-export-payment";
import { isRubberExportPaymentWorkspace } from "@/lib/rubber-exports/payment-contract";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const locationId = request.nextUrl.searchParams.get("locationId")?.toLowerCase();
    const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
    const page = Number(rawPage);
    if (!isUuid(locationId) || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1 || page > 100000) {
      return NextResponse.json({ error: "สาขาหรือหน้าไม่ถูกต้อง" }, { status: 400 });
    }
    const { data, error } = await auth.supabase.rpc("get_rubber_export_payment_workspace", { p_location_id: locationId, p_page: page });
    if (error) return rubberExportPaymentError(error.message);
    if (!isRubberExportPaymentWorkspace(data, locationId, page)) return rubberExportPaymentError("INVALID_RESPONSE");
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return rubberExportPaymentError("INTERNAL_ERROR");
  }
}
