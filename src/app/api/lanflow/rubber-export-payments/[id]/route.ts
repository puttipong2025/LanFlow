import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/rubber-export-response";
import { rubberExportPaymentError } from "@/lib/server/rubber-export-payment";
import { isRubberExportPaymentDetail, isRubberExportPaymentResult } from "@/lib/rubber-exports/payment-contract";
import { isPostgresInteger } from "@/lib/validation/primitives";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;
  const id = (await context.params).id.toLowerCase();
  if (!isUuid(id)) return NextResponse.json({ error: "รหัส REX ไม่ถูกต้อง" }, { status: 400 });
  try {
    const { data, error } = await auth.supabase.rpc("get_rubber_export_payment_detail", { p_export_id: id });
    if (error) return rubberExportPaymentError(error.message);
    if (!isRubberExportPaymentDetail(data, id)) return rubberExportPaymentError("INVALID_RESPONSE");
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return rubberExportPaymentError("INTERNAL_ERROR");
  }
}
export async function POST(request: Request, context: Context) {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;
  const id = (await context.params).id.toLowerCase();
  const payload: unknown = await request.json().catch(() => null);
  if (!isUuid(id) || payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }
  const { operation, revision } = payload as { operation?: unknown; revision?: unknown };
  if (typeof operation !== "string" || !["pay", "cancel", "approved", "rejected"].includes(operation)
    || ((operation === "pay" || operation === "cancel") && (!isPostgresInteger(revision) || revision < 1))) {
    return NextResponse.json({ error: "คำสั่งหรือรุ่นข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }
  try {
    const decision = operation === "approved" || operation === "rejected";
    const { data, error } = decision
      ? await auth.supabase.rpc("decide_rubber_export_payment_cancel", { p_request_id: id, p_decision: operation })
      : await auth.supabase.rpc(operation === "pay" ? "confirm_rubber_export_payment" : "request_rubber_export_payment_cancel", {
        p_export_id: id, p_expected_revision: revision,
      });
    if (error) return rubberExportPaymentError(error.message);
    if (!isRubberExportPaymentResult(data, id, operation)) return rubberExportPaymentError("INVALID_RESPONSE");
    return NextResponse.json(data);
  } catch {
    return rubberExportPaymentError("INTERNAL_ERROR");
  }
}
