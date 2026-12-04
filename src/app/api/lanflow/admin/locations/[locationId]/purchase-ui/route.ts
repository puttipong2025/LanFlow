import { NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { locationPurchaseUi, parsePurchaseUi } from "@/lib/lanflow/purchase-ui";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const MAX_SETTINGS_BODY_BYTES = 4 * 1024;
type Context = { params: Promise<{ locationId: string }> };

async function handle(request: Request, context: Context, save: boolean) {
  const auth = await requireSystemManager(request);
  if (!auth.ok) return auth.response;
  const { locationId } = await context.params;
  if (!isUuid(locationId)) return NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400, headers });
  try {
    if (!save) {
      const { data, error } = await auth.supabase.from("locations")
        .select("show_rubber_ui,show_cassava_ui,show_dried_cassava_ui,purchase_ui_revision").eq("id", locationId).eq("is_active", true).maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ error: "ไม่พบสาขา" }, { status: 404, headers });
      return NextResponse.json({ purchaseUi: locationPurchaseUi(data) }, { headers });
    }
    const inputBody = await readBoundedUtf8Body(request, MAX_SETTINGS_BODY_BYTES);
    if (inputBody.status !== "ok") {
      const tooLarge = inputBody.status === "too_large";
      return NextResponse.json({ error: tooLarge ? "ข้อมูลค่าตั้งมีขนาดใหญ่เกินไป" : "ข้อมูลค่าตั้งไม่ใช่ UTF-8 ที่ถูกต้อง" }, { status: tooLarge ? 413 : 400, headers });
    }
    let body: unknown;
    try { body = JSON.parse(inputBody.text); } catch { body = null; }
    const input = parsePurchaseUi(body);
    if (!input || !isJsonObject(body) || Object.keys(body).some(key => !["rubber", "cassava", "dried_cassava", "revision"].includes(key))) {
      return NextResponse.json({ error: "ค่าการแสดงสินค้าไม่ถูกต้อง" }, { status: 400, headers });
    }
    const { data, error } = await auth.supabase.rpc("save_purchase_ui_visibility", {
      ...(input.dried_cassava === undefined ? {} : { p_dried_cassava: input.dried_cassava }),
      p_location_id: locationId, p_rubber: input.rubber, p_cassava: input.cassava, p_expected_revision: input.revision,
    });
    if (error) {
      const status = error.code === "40001" ? 409 : error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "22023" ? 400 : 500;
      const message = status === 409 ? "ค่าตั้งเปลี่ยนแล้ว กรุณาอ่านค่าปัจจุบันก่อนบันทึกอีกครั้ง"
        : status === 403 ? "ไม่มีสิทธิ์จัดการสินค้า" : status === 404 ? "ไม่พบสาขา" : "บันทึกการแสดงสินค้าไม่สำเร็จ";
      return NextResponse.json({ error: message }, { status, headers });
    }
    const purchaseUi = parsePurchaseUi(data);
    if (!purchaseUi) throw new Error("Invalid visibility receipt");
    return NextResponse.json({ purchaseUi }, { headers });
  } catch {
    return NextResponse.json({ error: "โหลดหรือบันทึกการแสดงสินค้าไม่สำเร็จ กรุณาตรวจค่าปัจจุบัน" }, { status: 503, headers });
  }
}

export async function GET(request: Request, context: Context) { return handle(request, context, false); }
export async function PATCH(request: Request, context: Context) { return handle(request, context, true); }
