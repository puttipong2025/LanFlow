import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import { rubberExportPaymentError } from "@/lib/server/rubber-export-payment";
import { isRubberExportPaymentDetail, isRubberExportPaymentResult } from "@/lib/rubber-exports/payment-contract";
import { isJsonObject, isPostgresInteger, isUuidV1ToV8 as isUuid } from "@/lib/validation/primitives";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";

export const dynamic = "force-dynamic";
const MAX_PAYMENT_BODY_BYTES = 4 * 1024;
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const { id: exportId } = await context.params;
    if (!isUuid(exportId)) return NextResponse.json({ error: "รหัส REX ไม่ถูกต้อง" }, { status: 400 });
    const id = exportId.toLowerCase();
    const { data, error } = await auth.supabase.rpc("get_rubber_export_payment_detail", { p_export_id: id });
    if (error) return rubberExportPaymentError(error.message);
    if (!isRubberExportPaymentDetail(data, id)) return rubberExportPaymentError("INVALID_RESPONSE");
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return rubberExportPaymentError("INTERNAL_ERROR");
  }
}
export async function POST(request: Request, context: Context) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const { id: resourceId } = await context.params;
    if (!isUuid(resourceId)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    const id = resourceId.toLowerCase();
    const input = await readBoundedUtf8Body(request, MAX_PAYMENT_BODY_BYTES).catch(() => null);
    if (input?.status === "too_large") {
      return NextResponse.json({ error: "คำขอค่าทำงานส่งออกมีขนาดใหญ่เกินไป" }, { status: 413 });
    }
    let payload: unknown;
    try { payload = input?.status === "ok" ? JSON.parse(input.text) : null; }
    catch { payload = null; }
    if (!isJsonObject(payload)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    const { operation, revision } = payload;
    const decision = operation === "approved" || operation === "rejected";
    if (!decision && ((operation !== "pay" && operation !== "cancel") || !isPostgresInteger(revision) || revision < 1)) {
      return NextResponse.json({ error: "คำสั่งหรือรุ่นข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    const { data, error } = decision
      ? await auth.supabase.rpc("decide_rubber_export_payment_cancel", { p_request_id: id, p_decision: operation })
      : await auth.supabase.rpc(operation === "pay" ? "confirm_rubber_export_payment" : "request_rubber_export_payment_cancel", {
        p_export_id: id, p_expected_revision: revision,
      });
    if (error) return rubberExportPaymentError(error.message);
    if (!isRubberExportPaymentResult(data, id, operation, revision)) return rubberExportPaymentError("INVALID_RESPONSE");
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return rubberExportPaymentError("INTERNAL_ERROR");
  }
}
