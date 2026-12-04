import { NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isUuid } from "@/lib/validation/primitives";
import { locationKipSettings, parseKipSettings } from "@/lib/currency/settings";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
type Context = { params: Promise<{ locationId: string }> };
async function handle(request: Request, context: Context, save: boolean) {
  const auth = await requireSystemManager(request);
  if (!auth.ok) return auth.response;
  const { locationId } = await context.params;
  if (!isUuid(locationId)) return NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400, headers });
  try {
    if (!save) {
      const { data, error } = await auth.supabase.from("locations").select("show_kip_ui,kip_exchange_rate,kip_ui_revision").eq("id", locationId).eq("is_active", true).maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ error: "ไม่พบสาขา" }, { status: 404, headers });
      const settings = parseKipSettings(locationKipSettings(data));
      if (!settings) throw new Error("Invalid settings row");
      return NextResponse.json({ settings }, { headers });
    }
    const body = await readBoundedUtf8Body(request, 4096);
    if (body.status !== "ok") return NextResponse.json({ error: "ข้อมูลค่าตั้งไม่ถูกต้อง" }, { status: 400, headers });
    let raw: unknown;
    try { raw = JSON.parse(body.text); } catch { return NextResponse.json({ error: "ข้อมูลค่าตั้งไม่ถูกต้อง" }, { status: 400, headers }); }
    const input = parseKipSettings(raw);
    if (!input || input.rate <= 0) return NextResponse.json({ error: "กรอกอัตรามากกว่า 0" }, { status: 400, headers });
    const { data, error } = await auth.supabase.rpc("save_kip_settings", { p_location_id: locationId, p_visible: input.visible, p_rate: input.rate, p_revision: input.revision });
    if (error) {
      const status = error.code === "40001" ? 409 : error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "22023" ? 400 : 503;
      return NextResponse.json({ error: status === 409 ? "ค่าตั้งเปลี่ยนแล้ว กรุณาอ่านค่าปัจจุบัน" : status === 404 ? "ไม่พบสาขา" : "บันทึกค่าตั้งเงินกีบไม่สำเร็จ" }, { status, headers });
    }
    const settings = parseKipSettings(data);
    if (!settings) throw new Error("Invalid settings receipt");
    return NextResponse.json({ settings }, { headers });
  } catch { return NextResponse.json({ error: "โหลดหรือบันทึกค่าตั้งเงินกีบไม่สำเร็จ" }, { status: 503, headers }); }
}
export const GET = (request: Request, context: Context) => handle(request, context, false);
export const PATCH = (request: Request, context: Context) => handle(request, context, true);
